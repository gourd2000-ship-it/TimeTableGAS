import { describe, expect, it } from 'vitest';
import { buildSampleSeed, sampleRows } from '../src/server/seed';
import { createFixture } from '../src/domain/fixtures';
import { schemas } from '../src/server/setup/schema';
import { buildInitialImport } from '../src/server/initial-import';
import type { TableData } from '../src/server/source';

function emptyTables(): Record<string, TableData> {
  return Object.fromEntries(Object.entries(schemas).map(([name, headers], index) => [name, { sheetId: index + 1, rows: [headers] }]));
}
describe('test source seeding', () => {
  it('generates one batch from the sample and treats an identical second initialization as a no-op', () => {
    const fixture = createFixture(), tables = emptyTables();
    expect(buildSampleSeed(tables, fixture)).toHaveLength(5);
    const rows = sampleRows(fixture);
    for (const [name, records] of Object.entries(rows)) tables[name].rows.push(...records);
    expect(buildSampleSeed(tables, fixture)).toEqual([]);
  });
  it('refuses to seed when any table contains unrelated data', () => {
    const tables = emptyTables(); tables.ClassSubjects.rows.push(['3-1', '월', 1, 's1']);
    expect(() => buildSampleSeed(tables, createFixture())).toThrow();
    expect(tables.Plans.rows).toHaveLength(1);
  });
  it('builds a dated initial import and refuses to overwrite existing data', () => {
    const tables = emptyTables();
    tables['학급'].rows.push(['3-1', 3, 1, '3학년 1반']); tables.SchoolHomerooms.rows.push(['3-1', '김교사', 'teacher@example.test']);
    const input = { year: 2028, term: 2, classes: '학년\t학급수\n3\t1', bells: '학년\t요일\t교시\t시작\t종료\t다음교시연속가능\n3\t월\t1\t09:00\t09:40\tY', targets: '학년\t과목\t주당시수\n3\t국어\t1' };
    const result = buildInitialImport(tables, input);
    expect(result).toMatchObject({ classes: 1, periods: 1, targets: 1 });
    expect(JSON.stringify(result.requests)).toContain('2028-2');
    tables.ClassSubjects.rows.push(['3-1', '월', 1, 's1']);
    expect(() => buildInitialImport(tables, input)).toThrow('기존 자료');
    expect(() => buildInitialImport(emptyTables(), { ...input, targets: '학년\t과목\t주당시수\n2\t국어\t1' })).toThrow();
  });
  it('imports schedules after classes and homerooms are registered without replacing them', () => {
    const tables = emptyTables();
    tables['학급'].rows.push(['stable-id', 3, 1, '새 학급 이름']); tables.SchoolHomerooms.rows.push(['stable-id', '김교사', 'teacher@example.test']);
    const input = { year: 2028, term: 1, classes: '학년\t학급수\n3\t1', bells: '학년\t요일\t교시\t시작\t종료\t다음교시연속가능\n3\t월\t1\t09:00\t09:40\tY', targets: '학년\t과목\t주당시수\n3\t국어\t1' };
    const result = buildInitialImport(tables, input);
    expect(result.requests).toHaveLength(4);
    expect(JSON.stringify(result.requests)).not.toContain(`"sheetId":${tables['학급'].sheetId}`);
    expect(() => buildInitialImport(tables, { ...input, classes: '학년\t학급수\n3\t2' })).toThrow('학급');
  });
});
