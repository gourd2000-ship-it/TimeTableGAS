import { describe, expect, it } from 'vitest';
import { buildSampleSeed, sampleRows } from '../src/server/seed';
import { createFixture } from '../src/domain/fixtures';
import { schemas } from '../src/server/setup/schema';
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
});
