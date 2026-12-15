import { describe, expect, it } from 'vitest';
import { buildScheduleWrite } from '../src/server/schedule-write';
import { schemas } from '../src/server/setup/schema';
import type { TableData } from '../src/server/source';
import { readWorkspace } from '../src/server/source';

function tables(): Record<string, TableData> {
  const data: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [headers] }]));
  data.Plans.rows.push(['p1', 2027, 1, 'draft', 0]);
  data['학급'].rows.push(['3-1', 3, 1, '3학년 1반'], ['3-2', 3, 2, '3학년 2반']);
  data.Periods.rows.push([3, '월', 1, 540, 580, true], [3, '월', 2, 590, 630, false]);
  data.Subjects.rows.push(['s1', '체육', '체육']); data.Targets.rows.push([3, 's1', 2]);
  data.Rooms.rows.push(['room1', '강당', 1]); data.Teachers.rows.push(['t1', '김교사']);
  return data;
}
function applyBatch(data: Record<string, TableData>, requests: any[]) {
  const byId = new Map(Object.values(data).map(table => [table.sheetId, table]));
  for (const request of requests) {
    if (request.deleteDimension) { const range = request.deleteDimension.range; byId.get(range.sheetId)!.rows.splice(range.startIndex, range.endIndex - range.startIndex); }
    if (request.appendCells) { const target = byId.get(request.appendCells.sheetId)!; for (const row of request.appendCells.rows) target.rows.push(row.values.map((cell: any) => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue)); }
    if (request.updateCells) { const update = request.updateCells, cell = update.rows[0].values[0].userEnteredValue; byId.get(update.start.sheetId)!.rows[update.start.rowIndex][update.start.columnIndex] = cell.stringValue ?? cell.numberValue; }
  }
}
describe('reservation and specialist write boundary', () => {
  it('creates a reservation and rejects capacity conflicts', () => {
    const data = tables();
    const request = { id: 'r1', baseVersion: 0, kind: 'reservation' as const, roomId: 'room1', classIds: ['3-1'], day: '월', period: 1, length: 1 };
    const batch = buildScheduleWrite(data, 'admin@example.test', request);
    expect(batch.requests.length).toBeGreaterThan(2);
    data.Reservations.rows.push(['r1', 'room1']); data.ReservationClasses.rows.push(['r1', '3-1', '월', 1, 1]);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...request, id: 'r2', classIds: ['3-2'] })).toThrow();
  });
  it('compares actual bell times across grades, including the 10 minute overlap', () => {
    const data = tables();
    data['학급'].rows.push(['1-1', 1, 1, '1학년 1반']);
    data.Periods.rows.push([1, '월', 1, 570, 610, false]);
    data.Reservations.rows.push(['old', 'room1']); data.ReservationClasses.rows.push(['old', '3-1', '월', 1, 1]);
    const request = { id: 'r2', baseVersion: 0, kind: 'reservation' as const, roomId: 'room1', classIds: ['1-1'], day: '월', period: 1, length: 1 };
    expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow('09:30~09:40');
    data.Periods.rows[data.Periods.rows.length - 1][3] = 580;
    expect(buildScheduleWrite(data, 'admin@example.test', request).version).toBe(1);
  });
  it('returns the original result on retry and rejects stale or reused requests', () => {
    const data = tables();
    const request = { id: 'r1', baseVersion: 0, kind: 'room' as const, name: '도서관', capacity: 2 };
    const payload = JSON.stringify(request);
    data.Rooms.rows.push(['r1', '도서관', 2]); data.Plans.rows[1][4] = 1;
    data.HomeroomRequests.rows.push(['admin@example.test', 'r1', payload, 1]);
    expect(buildScheduleWrite(data, 'admin@example.test', request)).toEqual({ requests: [], version: 1 });
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...request, name: '다른 공간' })).toThrow('요청 ID');
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...request, id: 'r2' })).toThrow('변경');
  });
  it('supports joint lessons and checks that linked reservations cover every class', () => {
    const data = tables(); data.Rooms.rows[1][2] = 2; data.Teachers.rows.push(['t2', '이교사']);
    data.Reservations.rows.push(['r1', 'room1']); data.ReservationClasses.rows.push(['r1', '3-1', '월', 1, 1]);
    const request = { id: 'l1', baseVersion: 0, kind: 'lesson' as const, subjectId: 's1', classIds: ['3-1', '3-2'], teacherIds: ['t1', 't2'], day: '월', period: 1, length: 1, reservationId: 'r1' };
    expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow('연결 예약');
    data.ReservationClasses.rows.push(['r1', '3-2', '월', 1, 1]);
    expect(buildScheduleWrite(data, 'admin@example.test', request).version).toBe(1);
  });
  it('rejects specialist assignments over existing homeroom and teacher conflicts', () => {
    const data = tables();
    const request = { id: 'l1', baseVersion: 0, kind: 'lesson' as const, subjectId: 's1', classIds: ['3-1'], teacherIds: ['t1'], day: '월', period: 1, length: 1, reservationId: '' };
    expect(buildScheduleWrite(data, 'admin@example.test', request).requests.length).toBeGreaterThan(2);
    data.ClassSubjects.rows.push(['3-1', '월', 1, 's1']);
    expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow();
    data.ClassSubjects.rows.pop(); data.Lessons.rows.push(['old', 's1', '']); data.LessonClasses.rows.push(['old', '3-2', '월', 1, 1]); data.LessonTeachers.rows.push(['old', 't1']);
    expect(() => buildScheduleWrite(data, 'admin@example.test', request)).toThrow();
  });
  it('protects linked reservations and requires consultation before removing a specialist lesson', () => {
    const data = tables();
    data.Reservations.rows.push(['r1', 'room1']); data.ReservationClasses.rows.push(['r1', '3-1', '월', 1, 1]);
    data.Lessons.rows.push(['l1', 's1', 'r1']); data.LessonClasses.rows.push(['l1', '3-1', '월', 1, 1]); data.LessonTeachers.rows.push(['l1', 't1']);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { id: 'd1', baseVersion: 0, kind: 'deleteReservation', targetId: 'r1' })).toThrow('연결');
    expect(() => buildScheduleWrite(data, 'admin@example.test', { id: 'd2', baseVersion: 0, kind: 'deleteLesson', targetId: 'l1', consulted: false })).toThrow('협의');
    const result = buildScheduleWrite(data, 'admin@example.test', { id: 'd3', baseVersion: 0, kind: 'deleteLesson', targetId: 'l1', consulted: true });
    expect(JSON.stringify(result.requests)).toContain('deleteDimension');
  });
  it('validates a lesson move against other lessons while excluding its old position', () => {
    const data = tables();
    data.Lessons.rows.push(['l1', 's1', '']); data.LessonClasses.rows.push(['l1', '3-1', '월', 1, 1]); data.LessonTeachers.rows.push(['l1', 't1']);
    const request = { id: 'u1', baseVersion: 0, kind: 'updateLesson' as const, targetId: 'l1', consulted: true, subjectId: 's1', classIds: ['3-1'], teacherIds: ['t1'], day: '월', period: 2, length: 1, reservationId: '' };
    const batch = buildScheduleWrite(data, 'admin@example.test', request);
    expect(JSON.stringify(batch.requests)).toContain('deleteDimension');
    expect(JSON.stringify(batch.requests)).toContain('"stringValue":"l1"');
    expect(data.LessonClasses.rows[1][3]).toBe(1);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...request, consulted: false })).toThrow('협의');
  });
  it('persists a reservation and a specialist assignment into the shared class view', () => {
    const data = tables();
    const reservation = { id: 'r1', baseVersion: 0, kind: 'reservation' as const, roomId: 'room1', classIds: ['3-1'], day: '월', period: 1, length: 1 };
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', reservation).requests);
    const lesson = { id: 'l1', baseVersion: 1, kind: 'lesson' as const, subjectId: 's1', classIds: ['3-1'], teacherIds: ['t1'], day: '월', period: 1, length: 1, reservationId: 'r1' };
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', lesson).requests);
    expect(readWorkspace(data).classes['3-1'].slots[0]).toMatchObject({ subject: 's1', locked: true, reservation: '강당' });
    expect(readWorkspace(data).version).toBe(2);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { id: 'd1', baseVersion: 2, kind: 'deleteLesson', targetId: 'l1', consulted: true }).requests);
    expect(readWorkspace(data).classes['3-1'].slots[0]).toMatchObject({ subject: null, locked: false, reservation: '강당' });
  });
});
