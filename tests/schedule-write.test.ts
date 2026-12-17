import { describe, expect, it, vi } from 'vitest';
import { savedSchedule } from '../src/server/schedule-sheets';
import { buildScheduleWrite, scheduleView, type ScheduleRequest } from '../src/server/schedule-write';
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
    if (request.updateCells) { const update = request.updateCells; update.rows[0].values.forEach((value: any, offset: number) => { const cell = value.userEnteredValue; byId.get(update.start.sheetId)!.rows[update.start.rowIndex][update.start.columnIndex + offset] = cell.stringValue ?? cell.numberValue; }); }
  }
}
describe('reservation and specialist write boundary', () => {
  it('returns the same schedule as a fresh read and rejects unverified or stale snapshots', () => {
    const data = tables();
    const batchGet = vi.fn((_source: string, { ranges }: { ranges: string[] }) => ({
      valueRanges: ranges.map(range => ({ values: structuredClone(data[range.slice(1, -1)].rows) }))
    }));
    vi.stubGlobal('Sheets', { Spreadsheets: { Values: { batchGet } } });
    try {
      const inputs: ScheduleRequest[] = [
        { kind: 'specialistCard', id: 'card', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 2 },
        { kind: 'assignCard', id: 'lesson', baseVersion: 1, cardId: 'card', classIds: ['3-1'], day: '월', period: 1 },
        { kind: 'deleteLesson', id: 'undo', baseVersion: 2, targetId: 'lesson', consulted: true },
        { kind: 'reservationBatch', id: 'rooms', baseVersion: 3, entries: [{ id: 'r', roomId: 'room1', classId: '3-2', day: '월', period: 1 }] }
      ];
      for (const input of inputs) {
        const before = structuredClone(data);
        const batch = buildScheduleWrite(data, 'admin@example.test', input);
        applyBatch(data, batch.requests);
        expect(savedSchedule('test', before, batch.requests, batch.version)).toEqual({ ...scheduleView(data), editable: true });
        expect(batchGet.mock.lastCall![1].ranges).not.toContain("'HomeroomRequests'");
        expect(savedSchedule('test', before, [], input.baseVersion)).toBeUndefined();
      }
      batchGet.mockReturnValueOnce({ valueRanges: [] });
      expect(savedSchedule('test', data, [{ appendCells: { sheetId: data.Lessons.sheetId } }], 4)).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });
  it('applies reference targets to all registered grades without losing referenced subjects', () => {
    const data = tables(); data['학급'].rows.push(['5-1', 5, 1, '5학년 1반']);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { id: 'standards', baseVersion: 0, kind: 'applyGradeTargetExamples' }).requests);
    const view = scheduleView(data);
    expect(view.targets.filter(t => t.grade === 3).reduce((n, t) => n + t.hours, 0)).toBe(26);
    expect(view.targets.filter(t => t.grade === 5).reduce((n, t) => n + t.hours, 0)).toBe(29);
    expect(view.targets.find(t => t.grade === 3 && view.subjects.find(s => s.id === t.subjectId)?.name === '수학')?.hours).toBe(3);
    expect(view.targets.find(t => t.grade === 5 && view.subjects.find(s => s.id === t.subjectId)?.name === '창의적 체험활동')?.hours).toBe(2);
    expect(view.targets.find(t => t.grade === 3 && t.subjectId === 's1')?.hours).toBe(3);
  });
  it('updates grade targets while preserving used subjects and protecting removed ones', () => {
    const data = tables();
    const request = { id: 'targets', baseVersion: 0, kind: 'updateGradeTargets' as const, grade: 3, targets: [{ subjectId: 's1', name: '체육', hours: 3 }, { subjectId: 'new', name: '국어', hours: 5 }] };
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', request).requests);
    expect(scheduleView(data).targets.filter(t => t.grade === 3)).toEqual([{ grade: 3, subjectId: 's1', hours: 3 }, { grade: 3, subjectId: 'new', hours: 5 }]);
    expect(readWorkspace(data).classes['3-1'].targetHours).toMatchObject({ s1: 3, new: 5 });
    data.ClassSubjects.rows.push(['3-1', '월', 1, 's1']);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...request, id: 'remove', baseVersion: 1, targets: [request.targets[1]] })).toThrow('사용 중인 과목');
  });
  it('validates and saves multiple room assignments atomically with retry protection', () => {
    const data = tables();
    const request = { id: 'batch', baseVersion: 0, kind: 'reservationBatch' as const, entries: [
      { id: 'a', roomId: 'room1', classId: '3-1', day: '월', period: 1 },
      { id: 'b', roomId: 'room1', classId: '3-2', day: '월', period: 2 }
    ] };
    const conflicting = { ...request, entries: [request.entries[0], { ...request.entries[1], period: 1 }] };
    expect(() => buildScheduleWrite(data, 'admin@example.test', conflicting)).toThrow('한도 초과');
    expect(data.Reservations.rows).toHaveLength(1);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', request).requests);
    expect(scheduleView(data).reservations).toHaveLength(2);
    expect(readWorkspace(data).version).toBe(1);
    expect(buildScheduleWrite(data, 'admin@example.test', request)).toEqual({ requests: [], version: 1 });
  });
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
  it('stores a teaching card and assigns one period without exceeding its target', () => {
    const data = tables();
    const card = { kind: 'specialistCard' as const, id: 'card1', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 1 };
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', card).requests);
    const assign = { kind: 'assignCard' as const, id: 'lesson1', baseVersion: 1, cardId: 'card1', day: '월', period: 1, classIds: ['3-1'] };
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', assign).requests);
    expect(readWorkspace(data).classes['3-1'].slots[0]).toMatchObject({ subject: 's1', locked: true });
    expect(data.SpecialistAssignments.rows).toContainEqual(['lesson1', 'card1']);
    expect(buildScheduleWrite(data, 'admin@example.test', assign)).toEqual({ requests: [], version: 2 });
    expect(() => buildScheduleWrite(data, 'admin@example.test', { kind: 'updateSpecialistCard', id: 'change1', baseVersion: 2, targetId: 'card1', targetHours: 0 })).toThrow();
    expect(buildScheduleWrite(data, 'admin@example.test', { kind: 'updateSpecialistCard', id: 'change2', baseVersion: 2, targetId: 'card1', targetHours: 2 }).version).toBe(3);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { ...assign, id: 'lesson2', baseVersion: 2, period: 2 })).toThrow('시수');
    expect(() => buildScheduleWrite(data, 'admin@example.test', { kind: 'deleteSpecialistCard', id: 'delete1', baseVersion: 2, targetId: 'card1' })).toThrow('배정');
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'deleteLesson', id: 'delete2', baseVersion: 2, targetId: 'lesson1', consulted: true }).requests);
    expect(data.SpecialistAssignments.rows).toHaveLength(1);
  });
  it('enforces class-based targets per class while counting a joint lesson once for the teacher', () => {
    const data = tables();
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'specialistCard', id: 'card2', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 1, basis: 'class' }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'joint', baseVersion: 1, cardId: 'card2', day: '월', period: 1, classIds: ['3-1', '3-2'] }).requests);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'again', baseVersion: 2, cardId: 'card2', day: '월', period: 2, classIds: ['3-1'] })).toThrow('학급의 목표 시수');
    const view = scheduleView(data), card = view.cards.find(item => item.id === 'card2')!;
    expect(card.assignedHours).toBe(1); expect(card.classHours).toEqual({ '3-1': 1, '3-2': 1 });
  });
  it('honors a specialist card covering only some classes in a grade', () => {
    const data = tables();
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'specialistCard', id: 'card3', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 2, basis: 'class', classCount: 1 }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'lesson1', baseVersion: 1, cardId: 'card3', day: '월', period: 1, classIds: ['3-1'] }).requests);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'lesson2', baseVersion: 2, cardId: 'card3', day: '월', period: 2, classIds: ['3-2'] })).toThrow('담당 학급 수');
    expect(scheduleView(data).cards[0].classCount).toBe(1);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'updateSpecialistCard', id: 'expand', baseVersion: 2, targetId: 'card3', targetHours: 2, classCount: 2 }).requests);
    expect(scheduleView(data).cards[0].classCount).toBe(2);
    expect(buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'lesson2', baseVersion: 3, cardId: 'card3', day: '월', period: 2, classIds: ['3-2'] }).version).toBe(4);
  });
  it('treats a card as total teacher hours and leaves an unassigned class for homeroom', () => {
    const data = tables(); data['학급'].rows.push(['3-3', 3, 3, '3학년 3반']);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'specialistCard', id: 'card4', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 2 }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'one', baseVersion: 1, cardId: 'card4', day: '월', period: 1, classIds: ['3-1'] }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'two', baseVersion: 2, cardId: 'card4', day: '월', period: 2, classIds: ['3-2'] }).requests);
    const card = scheduleView(data).cards.find(item => item.id === 'card4')!;
    expect(card).toMatchObject({ basis: 'total', targetHours: 2, assignedHours: 2 });
    expect(readWorkspace(data).classes['3-3'].slots.every(slot => slot.subject === null && !slot.locked)).toBe(true);
    expect(() => buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'three', baseVersion: 3, cardId: 'card4', day: '월', period: 1, classIds: ['3-3'] })).toThrow('목표 시수');
  });
  it('converts a legacy per-class card to total teacher hours without changing lessons', () => {
    const data = tables();
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'specialistCard', id: 'legacy', baseVersion: 0, teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 1, basis: 'class' }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'assignCard', id: 'lesson', baseVersion: 1, cardId: 'legacy', day: '월', period: 1, classIds: ['3-1'] }).requests);
    applyBatch(data, buildScheduleWrite(data, 'admin@example.test', { kind: 'updateSpecialistCard', id: 'convert', baseVersion: 2, targetId: 'legacy', targetHours: 2, basis: 'total' }).requests);
    expect(scheduleView(data).cards.find(item => item.id === 'legacy')).toMatchObject({ basis: 'total', targetHours: 2, assignedHours: 1 });
    expect(readWorkspace(data).classes['3-1'].slots[0]).toMatchObject({ subject: 's1', locked: true });
  });
});
