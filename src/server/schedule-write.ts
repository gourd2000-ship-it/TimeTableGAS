import { lessonConflicts, resolvePeriods, roomConflicts, type Bell, type Lesson, type Reservation } from '../domain/conflicts';
import { readWorkspace, type TableData, type Value } from './source';
import { schemas } from './setup/schema';
import { validateBells } from '../domain/school';

type Tables = Record<string, TableData>;
type Base = { id: string; baseVersion: number };
type Participation = { classIds: string[]; day: string; period: number; length: number };
export type ScheduleRequest = Base & (
  | { kind: 'room'; name: string; capacity: number }
  | { kind: 'teacher'; name: string }
  | { kind: 'deleteReservation'; targetId: string }
  | { kind: 'deleteLesson'; targetId: string; consulted: boolean }
  | { kind: 'updatePeriods'; grade: number; day: string; weeklyTarget?: number; periods: { start: number; end: number; consecutive: boolean }[] }
  | (Participation & { kind: 'reservation'; roomId: string })
  | (Participation & { kind: 'lesson'; subjectId: string; teacherIds: string[]; reservationId: string })
  | (Participation & { kind: 'updateReservation'; targetId: string; roomId: string })
  | (Participation & { kind: 'updateLesson'; targetId: string; consulted: boolean; subjectId: string; teacherIds: string[]; reservationId: string })
);
const names = ['Rooms', 'Teachers', 'LessonTeachers'];
function rows(tables: Tables, name: string): Value[][] {
  const table = tables[name];
  if (!table || !Number.isInteger(table.sheetId) || JSON.stringify(table.rows[0]) !== JSON.stringify(schemas[name])) throw new Error(`${name} 스키마를 확인하세요.`);
  return table.rows.slice(1).filter(row => row.some(value => value !== '' && value !== null && value !== undefined));
}
function id(value: unknown): string { if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new Error('식별자 또는 이름을 확인하세요.'); return value.trim(); }
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new Error('대상을 선택하세요.');
  const result = value.map(id); if (new Set(result).size !== result.length) throw new Error('중복된 대상이 있습니다.'); return result;
}
function integer(value: unknown, min: number, max: number): number { if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error('숫자를 확인하세요.'); return value; }
function time(value: number) { return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; }
function textCell(value: string | number | boolean) { return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : typeof value === 'boolean' ? { boolValue: value } : { stringValue: value } }; }
function append(tables: Tables, name: string, data: (string | number | boolean)[][]) {
  return { appendCells: { sheetId: tables[name].sheetId, rows: data.map(row => ({ values: row.map(textCell) })), fields: 'userEnteredValue' } };
}
function deleteRows(tables: Tables, name: string, value: string) {
  const table = tables[name], indices = table.rows.flatMap((row, index) => index > 0 && row[0] === value ? [index] : []).reverse();
  return indices.map(index => ({ deleteDimension: { range: { sheetId: table.sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } }));
}
function uniqueRows(items: Value[][], label: string) {
  const result = new Map<string, Value[]>();
  for (const row of items) { const key = id(row[0]); if (result.has(key)) throw new Error(`${label} ID가 중복되었습니다.`); result.set(key, row); }
  return result;
}
export function scheduleView(tables: Tables) {
  const workspace = readWorkspace(tables); for (const name of names) rows(tables, name);
  const rooms = uniqueRows(rows(tables, 'Rooms'), '공간'); const teachers = uniqueRows(rows(tables, 'Teachers'), '교사');
  return {
    version: workspace.version, status: workspace.status,
    classes: Object.entries(workspace.classes).map(([classId, value]) => ({ id: classId, name: value.name!, grade: value.grade!, subjects: value.subjects, slots: value.slots })),
    periods: rows(tables, 'Periods').map(row => ({ grade: Number(row[0]), day: String(row[1]), period: Number(row[2]), start: Number(row[3]), end: Number(row[4]), consecutive: row[5] === true })),
    weeklyTargets: tables.GradeSettings ? rows(tables, 'GradeSettings').map(row => ({ grade: integer(Number(row[0]), 1, 100), target: integer(Number(row[1]), 0, 100) })) : [],
    subjects: rows(tables, 'Subjects').map(row => ({ id: id(row[0]), name: id(row[1]) })),
    rooms: [...rooms].map(([key, row]) => ({ id: key, name: id(row[1]), capacity: integer(Number(row[2]), 1, 1000) })),
    teachers: [...teachers].map(([key, row]) => ({ id: key, name: id(row[1]) })),
    reservations: rows(tables, 'Reservations').map(row => ({ id: id(row[0]), roomId: id(row[1]), participants: rows(tables, 'ReservationClasses').filter(link => link[0] === row[0]).map(link => ({ classId: id(link[1]), day: id(link[2]), period: Number(link[3]), length: Number(link[4]) })) })),
    lessons: rows(tables, 'Lessons').map(row => ({ id: id(row[0]), subjectId: id(row[1]), reservationId: String(row[2] || ''), teacherIds: rows(tables, 'LessonTeachers').filter(link => link[0] === row[0]).map(link => id(link[1])), participants: rows(tables, 'LessonClasses').filter(link => link[0] === row[0]).map(link => ({ classId: id(link[1]), day: id(link[2]), period: Number(link[3]), length: Number(link[4]) })) }))
  };
}
export function buildScheduleWrite(tables: Tables, email: string, input: ScheduleRequest) {
  let workspace = readWorkspace(tables); let view = scheduleView(tables);
  if (!input || typeof input !== 'object') throw new Error('요청을 확인하세요.');
  const requestId = id(input.id); const user = id(email).toLowerCase(); const payload = JSON.stringify(input);
  const previous = workspace.requests.find(entry => entry.id === requestId && entry.user === user);
  if (previous) { if (previous.payload !== payload) throw new Error('이미 다른 내용으로 사용한 요청 ID입니다.'); return { requests: [], version: previous.version }; }
  if (workspace.status !== 'draft' || !Number.isInteger(input.baseVersion) || input.baseVersion !== workspace.version) throw new Error('시간표가 변경되었습니다. 다시 불러와 주세요.');
  const changes: object[] = [];
  let action: ScheduleRequest = input, entityId = requestId;
  if (input.kind === 'updateReservation' || input.kind === 'updateLesson') {
    const target = id(input.targetId); entityId = target;
    const related = input.kind === 'updateReservation' ? ['ReservationClasses', 'Reservations'] : ['LessonClasses', 'LessonTeachers', 'Lessons'];
    if (input.kind === 'updateReservation') {
      if (!view.reservations.some(item => item.id === target)) throw new Error('예약이 없습니다.');
      if (view.lessons.some(item => item.reservationId === target)) throw new Error('교담과 연결된 예약은 먼저 연결을 해제해야 합니다.');
      action = { ...input, kind: 'reservation' };
    } else {
      if (!view.lessons.some(item => item.id === target)) throw new Error('교담 수업이 없습니다.');
      if (input.consulted !== true) throw new Error('교담교사와의 협의를 확인해 주세요.');
      action = { ...input, kind: 'lesson' };
    }
    const filtered: Tables = Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, { ...table, rows: table.rows.filter((row, index) => index === 0 || !related.includes(name) || row[0] !== target) }]));
    for (const name of related) changes.push(...deleteRows(tables, name, target));
    workspace = readWorkspace(filtered); view = scheduleView(filtered);
  }
  if (action.kind === 'room') {
    const name = id(action.name), capacity = integer(action.capacity, 1, 1000);
    if (view.rooms.some(room => room.id === requestId || room.name === name)) throw new Error('이미 등록된 공간입니다.');
    changes.push(append(tables, 'Rooms', [[requestId, name, capacity]]));
  } else if (action.kind === 'teacher') {
    const name = id(action.name); if (view.teachers.some(teacher => teacher.id === requestId)) throw new Error('이미 등록된 교사입니다.');
    changes.push(append(tables, 'Teachers', [[requestId, name]]));
  } else if (action.kind === 'updatePeriods') {
    const grade = integer(action.grade, 1, 100), day = id(action.day);
    if (!['월', '화', '수', '목', '금'].includes(day) || !Array.isArray(action.periods) || action.periods.length > 20) throw new Error('학년과 시정을 확인하세요.');
    const bells = action.periods.map((period, index) => {
      if (!period || typeof period.consecutive !== 'boolean') throw new Error('교시 시간을 확인하세요.');
      return { grade, day, period: index + 1, start: integer(period.start, 0, 1439), end: integer(period.end, 1, 1440), consecutive: period.consecutive };
    });
    if (bells.length) validateBells(bells);
    const previousBells = view.periods.filter(period => period.grade === grade && period.day === day).sort((a, b) => a.period - b.period);
    const target = action.weeklyTarget === undefined ? undefined : integer(action.weeklyTarget, 0, 100);
    const targetRows = tables.GradeSettings ? rows(tables, 'GradeSettings').filter(row => Number(row[0]) === grade) : [];
    if (targetRows.length > 1) throw new Error('학년별 주당 목표가 중복되었습니다.');
    const targetChanged = target !== undefined && (!targetRows.length || Number(targetRows[0][1]) !== target);
    if (targetChanged && !tables.GradeSettings) throw new Error('학년별 설정 탭을 초기화해 주세요.');
    const bellsChanged = JSON.stringify(previousBells) !== JSON.stringify(bells);
    if (!bellsChanged && !targetChanged) return { requests: [], version: workspace.version };
    if (targetChanged) {
      const index = tables.GradeSettings.rows.findIndex((row, i) => i > 0 && Number(row[0]) === grade);
      if (index < 0) changes.push(append(tables, 'GradeSettings', [[grade, target!]]));
      else changes.push({ updateCells: { start: { sheetId: tables.GradeSettings.sheetId, rowIndex: index, columnIndex: 1 }, rows: [{ values: [textCell(target!)] }], fields: 'userEnteredValue' } });
    }
    const affected = new Set(view.classes.filter(c => c.grade === grade).map(c => c.id));
    if (bellsChanged && [...view.reservations, ...view.lessons].some(entry => entry.participants.some(participant => participant.day === day && affected.has(participant.classId)))) throw new Error('이 요일에 예약 또는 교담이 있어 시정을 변경할 수 없습니다. 먼저 관련 편성을 조정하세요.');
    const blankIndices: number[] = [];
    tables.ClassSubjects.rows.forEach((row, index) => {
      if (!index || !affected.has(String(row[0])) || row[1] !== day || Number(row[2]) <= bells.length) return;
      if (String(row[3] ?? '').trim()) throw new Error('삭제할 교시에 배정된 과목이 있습니다. 먼저 과목을 지워 주세요.');
      blankIndices.push(index);
    });
    const remove = (table: TableData, indices: number[]) => indices.sort((a, b) => b - a).map(index => ({ deleteDimension: { range: { sheetId: table.sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } }));
    changes.push(...remove(tables.ClassSubjects, blankIndices));
    if (bellsChanged) {
      const periodIndices = tables.Periods.rows.flatMap((row, index) => index > 0 && Number(row[0]) === grade && row[1] === day ? [index] : []);
      changes.push(...remove(tables.Periods, periodIndices));
      if (bells.length) changes.push(append(tables, 'Periods', bells.map(bell => [grade, day, bell.period, bell.start, bell.end, bell.consecutive])));
    }
  } else if (action.kind === 'deleteReservation') {
    const target = id(action.targetId); if (!view.reservations.some(item => item.id === target)) throw new Error('예약이 없습니다.');
    if (view.lessons.some(item => item.reservationId === target)) throw new Error('연결된 교담 수업이 있어 예약을 삭제할 수 없습니다.');
    changes.push(...deleteRows(tables, 'ReservationClasses', target), ...deleteRows(tables, 'Reservations', target));
  } else if (action.kind === 'deleteLesson') {
    const target = id(action.targetId); if (!view.lessons.some(item => item.id === target)) throw new Error('교담 수업이 없습니다.');
    if (action.consulted !== true) throw new Error('교담교사와의 협의를 확인해 주세요.');
    changes.push(...deleteRows(tables, 'LessonClasses', target), ...deleteRows(tables, 'LessonTeachers', target), ...deleteRows(tables, 'Lessons', target));
  } else if (action.kind === 'reservation' || action.kind === 'lesson') {
    const classIds = ids(action.classIds), day = id(action.day), period = integer(action.period, 1, 100), length = integer(action.length, 1, 100);
    if (!['월', '화', '수', '목', '금'].includes(day)) throw new Error('요일을 확인하세요.');
    const bells: Bell[] = rows(tables, 'Periods').map(row => ({ grade: Number(row[0]), day: String(row[1]), period: Number(row[2]), start: Number(row[3]), end: Number(row[4]), consecutive: row[5] === true }));
    const interval = (classId: string, d: string, p: number, len: number) => { const c = workspace.classes[classId]; if (!c || !c.grade) throw new Error('학급이 없습니다.'); return resolvePeriods(bells, c.grade, d, p, len); };
    const participants = classIds.map(classId => ({ classId, ...interval(classId, day, period, length) }));
    const reservations: Reservation[] = view.reservations.flatMap(reservation => reservation.participants.map(p => ({ id: reservation.id, roomId: reservation.roomId, day: p.day, ...interval(p.classId, p.day, p.period, p.length), classIds: [p.classId] })));
    if (action.kind === 'reservation') {
      const roomId = id(action.roomId); if (!view.rooms.some(room => room.id === roomId) || view.reservations.some(r => r.id === entityId)) throw new Error('공간이나 예약 ID를 확인하세요.');
      const added = participants.map(p => ({ id: entityId, roomId, day, start: p.start, end: p.end, classIds: [p.classId] }));
      const conflicts = roomConflicts([...reservations, ...added], Object.fromEntries(view.rooms.map(room => [room.id, room.capacity])));
      if (conflicts.length) { const conflict = conflicts[0]; const labels = conflict.classIds.map(classId => workspace.classes[classId]?.name ?? classId); throw new Error(`공간 한도 초과: ${labels.join(', ')} ${time(conflict.start)}~${time(conflict.end)}`); }
      changes.push(append(tables, 'Reservations', [[entityId, roomId]]), append(tables, 'ReservationClasses', classIds.map(classId => [entityId, classId, day, period, length])));
    } else {
      const subject = id(action.subjectId), teacherIds = ids(action.teacherIds), reservationId = typeof action.reservationId === 'string' ? action.reservationId.trim() : '';
      if (!view.subjects.some(s => s.id === subject) || teacherIds.some(teacher => !view.teachers.some(t => t.id === teacher)) || view.lessons.some(l => l.id === entityId)) throw new Error('과목 또는 교사를 확인하세요.');
      for (const p of participants) {
        const c = workspace.classes[p.classId]; if (!c.subjects.includes(subject)) throw new Error('학급에 설정된 과목이 아닙니다.');
        for (let n = period; n < period + length; n++) { const slot = c.slots.find(s => s.day === day && s.period === n); if (!slot || slot.locked || slot.subject !== null) throw new Error('이미 배정된 수업이 있습니다.'); }
        if (reservationId && !reservations.some(r => r.id === reservationId && r.classIds.includes(p.classId) && r.day === day && r.start <= p.start && r.end >= p.end)) throw new Error('연결 예약에 모든 학급과 시간이 포함되지 않습니다.');
      }
      const existing: Lesson[] = view.lessons.flatMap(lesson => lesson.participants.map(p => ({ id: lesson.id, day: p.day, ...interval(p.classId, p.day, p.period, p.length), classIds: [p.classId], teacherIds: lesson.teacherIds })));
      const added = participants.map(p => ({ id: entityId, day, start: p.start, end: p.end, classIds: [p.classId], teacherIds }));
      const conflicts = lessonConflicts([...existing, ...added]);
      if (conflicts.length) { const conflict = conflicts[0]; const label = conflict.kind === 'teacher' ? view.teachers.find(t => t.id === conflict.id)?.name : workspace.classes[conflict.id]?.name; throw new Error(`수업 중복: ${label ?? conflict.id} ${conflict.minutes}분`); }
      changes.push(append(tables, 'Lessons', [[entityId, subject, reservationId]]), append(tables, 'LessonClasses', classIds.map(classId => [entityId, classId, day, period, length])), append(tables, 'LessonTeachers', teacherIds.map(teacher => [entityId, teacher])));
    }
  } else throw new Error('지원하지 않는 요청입니다.');
  const nextVersion = workspace.version + 1, planRow = tables.Plans.rows.findIndex((row, index) => index > 0 && row.some(value => value !== '' && value !== null && value !== undefined));
  changes.push({ updateCells: { start: { sheetId: tables.Plans.sheetId, rowIndex: planRow, columnIndex: 4 }, rows: [{ values: [textCell(nextVersion)] }], fields: 'userEnteredValue' } });
  changes.push(append(tables, 'HomeroomRequests', [[user, requestId, payload, nextVersion]]));
  return { requests: changes, version: nextVersion };
}
