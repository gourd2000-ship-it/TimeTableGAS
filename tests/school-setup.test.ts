import { describe, expect, it } from 'vitest';
import { buildSchoolSetup, schoolSetupView, teacherForEmail } from '../src/server/school-setup';
import { schemas } from '../src/server/setup/schema';
import type { TableData } from '../src/server/source';

function data(): Record<string, TableData> {
  const result: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [[...headers]] }]));
  result.Plans.rows.push(['p1', 2027, 1, 'draft', 0]);
  result['학급'].rows.push(['1-1', 1, 1, '1학년 1반'], ['1-2', 1, 2, '1학년 2반']);
  return result;
}
function apply(tables: Record<string, TableData>, requests: any[]) {
  const byId = new Map(Object.values(tables).map(table => [table.sheetId, table]));
  for (const request of requests) {
    if (request.deleteDimension) { const range = request.deleteDimension.range; byId.get(range.sheetId)!.rows.splice(range.startIndex, range.endIndex - range.startIndex); }
    if (request.appendCells) for (const row of request.appendCells.rows) byId.get(request.appendCells.sheetId)!.rows.push(row.values.map((item: any) => item.userEnteredValue.stringValue ?? item.userEnteredValue.numberValue));
    if (request.updateCells) { const update = request.updateCells, value = update.rows[0].values[0].userEnteredValue; byId.get(update.start.sheetId)!.rows[update.start.rowIndex][update.start.columnIndex] = value.stringValue ?? value.numberValue; }
  }
}
const classes = [{ id: '1-1', grade: 1, number: 1, name: '1학년 1반', teacherName: '김교사', email: 'a@example.test' }, { id: '1-2', grade: 1, number: 2, name: '1학년 2반', teacherName: '이교사', email: 'b@example.test' }];
describe('school and homeroom setup', () => {
  it('requires a registered teacher for every class and maps only assigned accounts', () => {
    const tables = data(); expect(schoolSetupView(tables).complete).toBe(false);
    tables.SchoolHomerooms.rows.push(['1-1', '김교사', 'a@example.test'], ['1-2', '이교사', 'b@example.test']);
    expect(schoolSetupView(tables).complete).toBe(true);
    expect(teacherForEmail(tables, 'A@example.test')?.classIds).toEqual(['1-1']);
    expect(teacherForEmail(tables, 'unknown@example.test')).toBeUndefined();
    tables.SchoolHomerooms.rows.pop(); expect(teacherForEmail(tables, 'a@example.test')).toBeUndefined();
  });
  it('saves classes and all homerooms atomically and blocks removal of a referenced class', () => {
    const tables = data();
    const batch = buildSchoolSetup(tables, { id: 'r1', baseVersion: 0, classes }, 'admin@example.test');
    expect(batch.version).toBe(1); expect(batch.requests.length).toBeGreaterThan(2);
    tables.ClassSubjects.rows.push(['1-2', '월', 1, 's1']);
    expect(() => buildSchoolSetup(tables, { id: 'r2', baseVersion: 0, classes: classes.slice(0, 1) }, 'admin@example.test')).toThrow('사용 중');
    expect(tables['학급'].rows).toHaveLength(3);
  });
  it('allows missing accounts without granting access and rejects invalid email', () => {
    const tables = data();
    apply(tables, buildSchoolSetup(tables, { id: 'r', baseVersion: 0, classes: [{ ...classes[0], email: '' }] }, 'admin@example.test').requests);
    expect(schoolSetupView(tables).complete).toBe(true);
    expect(teacherForEmail(tables, '')).toBeUndefined();
    expect(teacherForEmail(tables, 'a@example.test')).toBeUndefined();
    expect(() => buildSchoolSetup(tables, { id: 'bad', baseVersion: 1, classes: [{ ...classes[0], email: 'not-an-email' }] }, 'admin@example.test')).toThrow('이메일');
  });
  it('prevents reducing a grade below a specialist card’s assigned class count', () => {
    const tables = data();
    tables.SchoolHomerooms.rows.push(['1-1', '김교사', 'a@example.test'], ['1-2', '이교사', 'b@example.test']);
    tables.SpecialistCards.rows.push(['card', 'teacher', 1, 'subject', 2]);
    tables.SpecialistCardRules.rows.push(['card', 'class', 2]);
    expect(() => buildSchoolSetup(tables, { id: 'reduce', baseVersion: 0, classes: classes.slice(0, 1) }, 'admin@example.test')).toThrow('담당 학급 수');
  });
  it('changes the authoritative homeroom account without leaving the previous account access', () => {
    const tables = data();
    apply(tables, buildSchoolSetup(tables, { id: 'setup', baseVersion: 0, classes }, 'admin@example.test').requests);
    expect(teacherForEmail(tables, 'a@example.test')?.classIds).toEqual(['1-1']);
    const updated = [{ ...classes[0], teacherName: '새 담임', email: 'new@example.test' }, classes[1]];
    apply(tables, buildSchoolSetup(tables, { id: 'change', baseVersion: 1, classes: updated }, 'admin@example.test').requests);
    expect(schoolSetupView(tables).classes[0]).toMatchObject({ teacherName: '새 담임', email: 'new@example.test' });
    expect(teacherForEmail(tables, 'a@example.test')).toBeUndefined();
    expect(teacherForEmail(tables, 'new@example.test')?.classIds).toEqual(['1-1']);
  });
});
