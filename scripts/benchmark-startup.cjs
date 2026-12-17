// Run after npm run build. Only google.script.run latency is simulated in Chromium.
const { chromium } = require('@playwright/test');
const { buildSync } = require('esbuild');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const dir = process.argv[2] || 'dist';
const code = readFileSync(dir + '/Code.js', 'utf8');
const app = new Function(code + '\nreturn Server;')();
const moduleData = {};
const schema = buildSync({ entryPoints: ['src/server/setup/schema.ts'], write: false, format: 'cjs' });
new Function('module', schema.outputFiles[0].text)(moduleData);
const { schemas } = moduleData.exports;
const names = Object.keys(schemas);
const rows = Object.fromEntries(names.map(name => [name, [schemas[name]]]));
rows.Plans.push(['p', 2027, 1, 'draft', 3]);
for (let i = 1; i <= 26; i++) {
  const grade = Math.ceil(i / 5), number = (i - 1) % 5 + 1;
  rows['학급'].push(['c' + i, grade, number, grade + '-' + number]);
  rows.SchoolHomerooms.push(['c' + i, '담임' + i, i === 12 ? 'teacher@example.test' : '']);
}
for (const subject of ['국어', '수학', '음악', '체육', '미술']) rows.Subjects.push([subject, subject, subject]);
for (let grade = 1; grade <= 6; grade++) {
  for (const [id] of rows.Subjects.slice(1)) rows.Targets.push([grade, id, 5]);
  for (const day of ['월', '화', '수', '목', '금']) for (let i = 0; i < 5; i++) {
    rows.Periods.push([grade, day, i + 1, 540 + i * 50, 580 + i * 50, i < 3]);
  }
}
const props = { TEST_SOURCE_ID: 'test', PROD_SOURCE_ID: 'prod', TEST_FOLDER_ID: 'a', PROD_FOLDER_ID: 'b',
  ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
let role, counts, locked = false;
global.Session = { getActiveUser: () => ({ getEmail: () => role + '@example.test' }) };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: key => props[key] }) };
global.LockService = { getScriptLock: () => ({
  tryLock() { assert(!locked); return locked = true; }, releaseLock() { locked = false; }
}) };
global.SpreadsheetApp = { openById() {
  counts.opens++;
  return { getSheetByName: name => ({
    getSheetId: () => names.indexOf(name),
    getDataRange: () => ({ getValues() { counts.single++; return structuredClone(rows[name]); } })
  }) };
} };
global.Sheets = { Spreadsheets: { Values: { batchGet(source, { ranges }) {
  assert(locked);
  counts.batches.push(ranges.length);
  return { valueRanges: ranges.map(range => ({ values: structuredClone(rows[range.slice(1, -1)]) })) };
} } } };

async function run(browser) {
  const page = await browser.newPage();
  const rpcDelayMs = 150, results = [];
  await page.exposeFunction('rpc', async (method, ...args) => {
    counts.rpc.push(method);
    const response = app[method](...args);
    assert(response.ok && !locked);
    await delay(rpcDelayMs);
    return response;
  });
  await page.addInitScript(() => {
    window.google = { script: { run: { withSuccessHandler: done => ({ withFailureHandler: fail => ({
      getBootstrap: () => window.rpc('getBootstrap').then(done, fail),
      getTimetable: id => window.rpc('getTimetable', id).then(done, fail)
    }) }) } } };
    window.ready = new Promise(resolve => {
      function frame() {
        if (document.querySelector('#timetable table')?.offsetWidth) resolve(performance.now());
        else if (performance.now() > 5000) resolve(null);
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  });
  for (role of ['admin', 'teacher']) {
    const samplesMs = [];
    let calls;
    for (let i = 0; i <= 20; i++) {
      counts = { rpc: [], opens: 0, single: 0, batches: [] };
      await page.goto(pathToFileURL(dir + '/Index.html').href);
      const elapsed = await page.evaluate(() => window.ready);
      assert(elapsed, 'Startup failed or timed out');
      assert.equal(await page.locator('#classes').inputValue(), role === 'admin' ? 'c1' : 'c12');
      assert.equal(await page.locator('#timetable select').count(), 25);
      if (i === 0) calls = counts;
      else { assert.deepEqual(counts, calls); samplesMs.push(Math.round(elapsed)); }
    }
    const sorted = [...samplesMs].sort((a, b) => a - b);
    results.push({ role, calls, medianMs: (sorted[9] + sorted[10]) / 2, p95Ms: sorted[18], samplesMs });
  }
  const hash = data => createHash('sha256').update(data).digest('hex');
  console.log(JSON.stringify({ date: new Date().toISOString(), chromium: browser.version(), simulated: true,
    classes: 26, rpcDelayMs, server: hash(code), client: hash(readFileSync(dir + '/Index.html')), results }, null, 2));
}
chromium.launch().then(browser => run(browser).finally(() => browser.close()));
