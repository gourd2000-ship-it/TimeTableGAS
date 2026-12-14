import type { createFixture } from '../domain/fixtures';
import { schemas } from './setup/schema';
import type { TableData, Value } from './source';

type Fixture = ReturnType<typeof createFixture>;
export function sampleRows(fixture: Fixture): Record<string, Value[][]> {
  const names = [...new Set(fixture.targets.map(x => x.subject))].sort();
  const ids = new Map(names.map((name, index) => [name, `sample-subject-${index + 1}`]));
  return {
    Plans: [['sample-2027-1', 2027, 1, 'draft', 0]],
    '학급': fixture.classes.map(c => { const match = /^\d+-(\d+)$/.exec(c.id); if (!match) throw new Error('가상 학급 ID가 올바르지 않습니다.'); return [c.id, c.grade, Number(match[1]), c.name]; }),
    Periods: fixture.bells.map(b => [b.grade, b.day, b.period, b.start, b.end, b.consecutive]),
    Subjects: names.map(name => [ids.get(name)!, name, name]),
    Targets: fixture.targets.map(t => [t.grade, ids.get(t.subject)!, t.hours])
  };
}
function hasValues(row: Value[]) { return row.some(value => value !== '' && value !== undefined && value !== null); }
function cell(value: Value) {
  return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : typeof value === 'boolean' ? { boolValue: value } : { stringValue: value } };
}
export function buildSampleSeed(tables: Record<string, TableData>, fixture: Fixture): object[] {
  for (const [name, headers] of Object.entries(schemas)) if (!tables[name] || JSON.stringify(tables[name].rows[0]) !== JSON.stringify(headers)) throw new Error(`${name} 탭의 스키마를 확인하세요.`);
  const data = sampleRows(fixture); const entries = Object.entries(data);
  if (entries.every(([name, expected]) => JSON.stringify(tables[name].rows.slice(1).filter(hasValues)) === JSON.stringify(expected))) return [];
  if (Object.values(tables).some(table => table.rows.slice(1).some(hasValues))) throw new Error('기존 자료가 있어 가상 자료를 추가하지 않았습니다.');
  return entries.map(([name, records]) => ({ appendCells: { sheetId: tables[name].sheetId, rows: records.map(record => ({ values: record.map(cell) })), fields: 'userEnteredValue' } }));
}
