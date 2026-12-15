import { expect, it } from 'vitest';
import { buildScheduleWrite } from '../src/server/schedule-write';
import { schemas } from '../src/server/setup/schema';
import type { TableData } from '../src/server/source';
import { readWorkspace } from '../src/server/source';

function source(): Record<string, TableData> {
  const data: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [headers] }]));
  data.Plans.rows.push(['p1', 2027, 1, 'draft', 0]); data['학급'].rows.push(['3-1', 3, 1, '3학년 1반']);
  data.Periods.rows.push([3, '월', 1, 540, 580, true], [3, '월', 2, 590, 630, false], [3, '화', 1, 540, 580, true]);
  data.Subjects.rows.push(['s1', '국어', '국어']); data.Targets.rows.push([3, 's1', 3]);
  return data;
}
it('changes only the selected grade and day and rejects removing an assigned class period', () => {
  const data = source();
  const request = { kind: 'updatePeriods' as const, id: 'req1', baseVersion: 0, grade: 3, day: '월', periods: [{ start: 540, end: 580, consecutive: true }] };
  const batch = buildScheduleWrite(data, 'admin@example.test', request);
  expect(batch.requests.length).toBeGreaterThan(2);
  expect(data.Periods.rows).toHaveLength(4);
  data.ClassSubjects.rows.push(['3-1', '월', 2, 's1']);
  expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow('배정');
});
it('blocks bell changes affecting an existing reservation and permits unchanged data', () => {
  const data = source(); data.Rooms.rows.push(['room', '강당', 1]); data.Reservations.rows.push(['r1', 'room']); data.ReservationClasses.rows.push(['r1', '3-1', '월', 1, 1]);
  const base = { kind: 'updatePeriods' as const, id: 'req2', baseVersion: 0, grade: 3, day: '월', periods: [{ start: 540, end: 580, consecutive: true }, { start: 590, end: 630, consecutive: false }] };
  expect(buildScheduleWrite(data, 'admin@example.test', base).requests).toEqual([]);
  expect(() => buildScheduleWrite(data, 'admin@example.test', { ...base, periods: [{ start: 550, end: 590, consecutive: false }] })).toThrow('예약');
});
it('stores an independent weekly target without requiring a particular daily pattern', () => {
  const data = source();
  const request = { kind: 'updatePeriods' as const, id: 'req3', baseVersion: 0, grade: 3, day: '월', weeklyTarget: 27, periods: [{ start: 540, end: 580, consecutive: true }, { start: 590, end: 630, consecutive: false }] };
  const batch = buildScheduleWrite(data, 'admin@example.test', request);
  expect(JSON.stringify(batch.requests)).toContain('"numberValue":27');
  expect(batch.version).toBe(1);
  expect(data.GradeSettings.rows).toHaveLength(1);
});
it('allows setting a grade before its classes are registered', () => {
  const data = source();
  const request = { kind: 'updatePeriods' as const, id: 'req4', baseVersion: 0, grade: 2, day: '금', weeklyTarget: 23, periods: [{ start: 540, end: 580, consecutive: false }] };
  expect(buildScheduleWrite(data, 'admin@example.test', request).version).toBe(1);
});
it('updates multiple weekdays in a single batch while preserving other grades', () => {
  const data = source(); data['학급'].rows.push(['1-1', 1, 1, '1학년 1반']); data.Periods.rows.push([1, '월', 1, 530, 570, false]);
  const request = { kind: 'updateWeekPeriods' as const, id: 'week-1', baseVersion: 0, grade: 3, weeklyTarget: 3, days: [
    { day: '월', periods: [{ start: 540, end: 580, consecutive: true }] },
    { day: '화', periods: [{ start: 540, end: 580, consecutive: true }, { start: 590, end: 630, consecutive: false }] },
    { day: '수', periods: [] }, { day: '목', periods: [] }, { day: '금', periods: [] }
  ] };
  const batch = buildScheduleWrite(data, 'admin@example.test', request);
  expect(batch.version).toBe(1);
  expect(JSON.stringify(batch.requests)).toContain('"numberValue":3');
  expect(data.Periods.rows).toContainEqual([1, '월', 1, 530, 570, false]);
  data.ClassSubjects.rows.push(['3-1', '월', 2, 's1']);
  expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow('배정');
});
it('rejects a week update atomically when any changed day has a reservation', () => {
  const data = source(); data.Rooms.rows.push(['room', '강당', 1]); data.Reservations.rows.push(['r1', 'room']); data.ReservationClasses.rows.push(['r1', '3-1', '화', 1, 1]);
  const request = { kind: 'updateWeekPeriods' as const, id: 'week-2', baseVersion: 0, grade: 3, weeklyTarget: 2, days: [
    { day: '월', periods: [{ start: 540, end: 580, consecutive: true }] }, { day: '화', periods: [{ start: 550, end: 590, consecutive: true }] },
    { day: '수', periods: [] }, { day: '목', periods: [] }, { day: '금', periods: [] }
  ] };
  const before = structuredClone(data);
  expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow('예약');
  expect(data).toEqual(before);
});
it('applies all changed days, the weekly target and version as a single batch', () => {
  const data = source(), before = data.Periods.rows.find(row => row[0] === 3 && row[1] === '화');
  const request = { kind: 'updateWeekPeriods' as const, id: 'week-3', baseVersion: 0, grade: 3, weeklyTarget: 3, days: [
    { day: '월', periods: [{ start: 540, end: 580, consecutive: true }] }, { day: '화', periods: [{ start: 540, end: 580, consecutive: true }] },
    { day: '수', periods: [{ start: 540, end: 580, consecutive: false }] }, { day: '목', periods: [{ start: 540, end: 580, consecutive: false }] }, { day: '금', periods: [] }
  ] };
  const batch = buildScheduleWrite(data, 'admin@example.test', request), byId = new Map(Object.values(data).map(table => [table.sheetId, table]));
  for (const raw of batch.requests) {
    const item = raw as any;
    if (item.deleteDimension) { const range = item.deleteDimension.range; byId.get(range.sheetId)!.rows.splice(range.startIndex, range.endIndex - range.startIndex); }
    if (item.appendCells) for (const row of item.appendCells.rows) byId.get(item.appendCells.sheetId)!.rows.push(row.values.map((cell: any) => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue ?? cell.userEnteredValue.boolValue));
    if (item.updateCells) { const update = item.updateCells, value = update.rows[0].values[0].userEnteredValue; byId.get(update.start.sheetId)!.rows[update.start.rowIndex][update.start.columnIndex] = value.stringValue ?? value.numberValue ?? value.boolValue; }
  }
  expect(data.Periods.rows).toContainEqual(before);
  expect(data.GradeSettings.rows).toContainEqual([3, 3]);
  expect(readWorkspace(data).version).toBe(1);
  expect(readWorkspace(data).classes['3-1'].slots).toHaveLength(4);
});
it('stores lunch after a selected lesson and rejects overlap without mutating the source', () => {
  const data = source();
  const request = { kind: 'updateWeekPeriods' as const, id: 'lunch', baseVersion: 0, grade: 3, weeklyTarget: 3, days: [
    { day: '월', periods: [{ start: 540, end: 580, consecutive: true }, { start: 630, end: 670, consecutive: false }], lunch: { afterPeriod: 1, start: 580, end: 620 } },
    { day: '화', periods: [{ start: 540, end: 580, consecutive: true }], lunch: { afterPeriod: 1, start: 580, end: 620 } },
    { day: '수', periods: [], lunch: null }, { day: '목', periods: [], lunch: null }, { day: '금', periods: [], lunch: null }
  ] };
  const invalid = structuredClone(request); invalid.days[0].lunch!.end = 640;
  const original = structuredClone(data);
  expect(() => buildScheduleWrite(data, 'admin@example.test', invalid)).toThrow('점심시간이 수업 시간과 겹칩니다');
  expect(data).toEqual(original);
  const batch = buildScheduleWrite(data, 'admin@example.test', request);
  const lunchAppend = batch.requests.find((item: any) => item.appendCells?.sheetId === data.LunchPeriods.sheetId) as any;
  expect(lunchAppend.appendCells.rows).toHaveLength(2);
  expect(batch.version).toBe(1);
});
