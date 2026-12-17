// Compare server-side sheet read counts using the same simulated workbook.
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const path = require('node:path');

const baselineRef = 'fe6701f';
const baseline = execFileSync('git', ['show', `${baselineRef}:src/server/index.ts`], { encoding: 'utf8' });
const current = require('node:fs').readFileSync('src/server/index.ts', 'utf8');
function bundle(source) {
  const extra = "\nexport { schemas } from './setup/schema'; export { sampleRows } from './seed'; export { createFixture } from '../domain/fixtures';";
  const output = buildSync({ stdin: { contents: source + extra, resolveDir: path.resolve('src/server'), loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false });
  const mod = { exports: {} };
  new Function('module', 'exports', output.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
}
function measure(app, size, role, method) {
  const sample = app.sampleRows(app.createFixture());
  const original = sample['학급'];
  sample['학급'] = Array.from({ length: size }, (_, i) => {
    const grade = original[i % original.length][1];
    return [`class-${i + 1}`, grade, i + 1, `Class ${i + 1}`];
  });
  sample.SchoolHomerooms = sample['학급'].map(row => [row[0], 'Test teacher', 'teacher@example.test']);
  const names = Object.keys(app.schemas), reads = [];
  let opens = 0;
  const props = { TEST_SOURCE_ID: 'test', PROD_SOURCE_ID: 'prod', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', DATA_MODE: 'sheet', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
  global.Session = { getActiveUser: () => ({ getEmail: () => `${role}@example.test` }) };
  global.PropertiesService = { getScriptProperties: () => ({ getProperty: key => props[key] }) };
  global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  global.SpreadsheetApp = { openById: () => { opens++; return { getSheetByName: name => names.includes(name) ? { getSheetId: () => names.indexOf(name) + 1, getDataRange: () => ({ getValues: () => { reads.push(name); return [app.schemas[name], ...(sample[name] || [])]; } }) } : null }; } };
  const result = app[method]('class-1');
  if (!result.ok) throw new Error(`${role} ${method} failed`);
  return { reads: reads.length, opens };
}
const versions = { before: bundle(baseline), after: bundle(current) };
const results = [];
for (const size of [4, 26]) for (const role of ['admin', 'teacher']) for (const method of ['getBootstrap', 'getTimetable', 'getScheduleData']) {
  results.push({ size, role, method, before: measure(versions.before, size, role, method), after: measure(versions.after, size, role, method) });
}
console.log(JSON.stringify({ date: new Date().toISOString(), baseline: baselineRef, dataset: 'synthetic, empty request history', note: 'Simulated calls only. Not actual Apps Script latency.', results }, null, 2));
