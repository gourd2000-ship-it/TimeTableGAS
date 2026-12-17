// Run against dist/Code.js before and after rebuilding. No network or real spreadsheet writes.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { createHash } = require('node:crypto');
const code = fs.readFileSync('dist/Code.js', 'utf8');
const schema = buildSync({ entryPoints: ['src/server/setup/schema.ts'], write: false, format: 'cjs' });
const mod = {};
new Function('module', schema.outputFiles[0].text)(mod);
const { schemas } = mod.exports;
const names = Object.keys(schemas);
const props = { TEST_SOURCE_ID: 'test', PROD_SOURCE_ID: 'prod', TEST_FOLDER_ID: 'a', PROD_FOLDER_ID: 'b',
  ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
const app = new Function(code + '\nreturn Server;')();
global.Session = { getActiveUser: () => ({ getEmail: () => 'admin@example.test' }) };
global.PropertiesService = { getScriptProperties: () => ({ getProperty: key => props[key] }) };
let locked = false;
global.LockService = { getScriptLock: () => ({
  tryLock() { assert.equal(locked, false); return locked = true; },
  releaseLock() { locked = false; }
}) };

function run(size) {
  const rows = Object.fromEntries(names.map(name => [name, [schemas[name]]]));
  rows.Plans.push(['p', 2027, 1, 'draft', 0]);
  rows.Teachers.push(['t', '교담1']);
  rows.Subjects.push(['s', '즐거운 생활', '즐생']);
  rows.Targets.push([1, 's', 5]);
  for (let i = 1; i <= size; i++) {
    rows['학급'].push(['c' + i, 1, i, '1학년 ' + i + '반']);
    rows.SchoolHomerooms.push(['c' + i, '담임' + i, '']);
  }
  for (const day of ['월', '화', '수', '목', '금']) for (let i = 0; i < 5; i++) {
    rows.Periods.push([1, day, i + 1, 540 + i * 50, 580 + i * 50, i < 3]);
  }
  let counts;
  global.SpreadsheetApp = { openById: () => ({ getSheetByName: name => ({
    getSheetId: () => names.indexOf(name), getLastRow: () => rows[name].length,
    getDataRange: () => ({ getValues() { counts.single++; return structuredClone(rows[name]); } })
  }) }) };
  global.Sheets = { Spreadsheets: {
    Values: { batchGet(source, { ranges }) {
      assert(locked);
      counts.batches.push(ranges.length);
      return { valueRanges: ranges.map(range => ({ values: structuredClone(rows[range.slice(1, -1)]) })) };
    } },
    batchUpdate({ requests }) {
      assert(locked);
      counts.writes++;
      for (const { appendCells, updateCells } of requests) {
        const values = row => row.values.map(cell => Object.values(cell.userEnteredValue)[0]);
        if (appendCells) rows[names[appendCells.sheetId]].push(...appendCells.rows.map(values));
        else {
          const { sheetId, rowIndex, columnIndex } = updateCells.start;
          rows[names[sheetId]][rowIndex][columnIndex] = values(updateCells.rows[0])[0];
        }
      }
    }
  } };
  return [
    { kind: 'specialistCard', id: 'card', baseVersion: 0, grade: 1, teacherId: 't', subjectId: 's', targetHours: 2 },
    { kind: 'assignCard', id: 'lesson', baseVersion: 1, cardId: 'card', classIds: ['c1'], day: '화', period: 1 }
  ].map(input => {
    counts = { rpc: 1, single: 0, batches: [], writes: 0 };
    const result = app.saveScheduleEntry(input);
    if (!result.view) counts.rpc++;
    const view = result.view ?? app.getScheduleData().data;
    assert.equal(view.version, input.baseVersion + 1);
    assert.equal(view.cards[0].assignedHours, input.baseVersion);
    assert.equal(locked, false);
    assert.equal(counts.writes, 1);
    return { size, action: input.kind, ...counts };
  });
}
console.log(JSON.stringify({ build: createHash('sha256').update(code).digest('hex'), simulated: true,
  results: [12, 26].flatMap(run) }, null, 2));
