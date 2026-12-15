import { expect, it } from 'vitest';
import { buildScheduleWrite } from '../src/server/schedule-write';
import { schemas } from '../src/server/setup/schema';
import type { TableData } from '../src/server/source';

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
