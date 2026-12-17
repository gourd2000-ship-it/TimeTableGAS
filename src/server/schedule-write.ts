import { lessonConflicts, resolvePeriods, roomConflicts, type Bell, type Lesson, type Reservation } from '../domain/conflicts';
import { readWorkspace, type TableData, type Value } from './source';
import { schemas } from './setup/schema';
import { validateBells } from '../domain/school';
import { gradeTargetExamples } from '../domain/grade-targets';

type Tables = Record<string, TableData>;
type Base = { id: string; baseVersion: number };
type Participation = { classIds: string[]; day: string; period: number; length: number };
export type ScheduleRequest = Base & (
  | { kind: 'room'; name: string; capacity: number }
  | { kind: 'teacher'; name: string }
  | { kind: 'deleteReservation'; targetId: string }
  | { kind: 'deleteLesson'; targetId: string; consulted: boolean }
  | { kind: 'updatePeriods'; grade: number; day: string; weeklyTarget?: number; periods: { start: number; end: number; consecutive: boolean }[] }
  | { kind: 'updateWeekPeriods'; grade: number; weeklyTarget: number; days: { day: string; periods: { start: number; end: number; consecutive: boolean }[]; lunch?: { afterPeriod: number; start: number; end: number } | null }[] }
  | { kind: 'specialistCard'; teacherId: string; grade: number; subjectId: string; targetHours: number; basis?: 'class' | 'total'; classCount?: number }
  | { kind: 'deleteSpecialistCard'; targetId: string }
  | { kind: 'updateSpecialistCard'; targetId: string; targetHours: number; classCount?: number; basis?: 'total' }
  | { kind: 'assignCard'; cardId: string; day: string; period: number; classIds: string[]; reservationId?: string }
  | (Participation & { kind: 'reservation'; roomId: string })
  | { kind: 'reservationBatch'; entries: { id: string; roomId: string; classId: string; day: string; period: number }[] }
  | { kind: 'updateGradeTargets'; grade: number; targets: { subjectId: string; name: string; hours: number }[] }
  | { kind: 'applyGradeTargetExamples' }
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
function deleteIndices(table: TableData, indices: number[]) {
  return indices.sort((a, b) => b - a).map(index => ({ deleteDimension: { range: { sheetId: table.sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } }));
}
function uniqueRows(items: Value[][], label: string) {
  const result = new Map<string, Value[]>();
  for (const row of items) { const key = id(row[0]); if (result.has(key)) throw new Error(`${label} ID가 중복되었습니다.`); result.set(key, row); }
  return result;
}
export function scheduleView(tables: Tables, workspace = readWorkspace(tables)) {
  for (const name of names) rows(tables, name);
  const rooms = uniqueRows(rows(tables, 'Rooms'), '공간'); const teachers = uniqueRows(rows(tables, 'Teachers'), '교사');
  const lessons = rows(tables, 'Lessons').map(row => ({ id: id(row[0]), subjectId: id(row[1]), reservationId: String(row[2] || ''), teacherIds: rows(tables, 'LessonTeachers').filter(link => link[0] === row[0]).map(link => id(link[1])), participants: rows(tables, 'LessonClasses').filter(link => link[0] === row[0]).map(link => ({ classId: id(link[1]), day: id(link[2]), period: Number(link[3]), length: Number(link[4]) })) }));
  const cardRows = tables.SpecialistCards ? rows(tables, 'SpecialistCards') : [];
  if (cardRows.length && !tables.SpecialistAssignments) throw new Error('교담 배정 연결 탭이 없습니다.');
  const cardMap = uniqueRows(cardRows, '교담 카드');
  const assignmentRows = tables.SpecialistAssignments ? rows(tables, 'SpecialistAssignments') : [];
  const assignments = assignmentRows.map(row => ({ lessonId: id(row[0]), cardId: id(row[1]) }));
  if (new Set(assignments.map(a => a.lessonId)).size !== assignments.length || assignments.some(a => !cardMap.has(a.cardId) || !lessons.some(l => l.id === a.lessonId))) throw new Error('교담 카드 연결이 올바르지 않습니다.');
  const rules = tables.SpecialistCardRules ? uniqueRows(rows(tables, 'SpecialistCardRules'), '교담 카드 기준') : new Map<string, Value[]>();
  if ([...rules.keys()].some(key => !cardMap.has(key))) throw new Error('교담 카드 기준 연결이 올바르지 않습니다.');
  const cards = [...cardMap].map(([cardId, row]) => {
    const basis = rules.get(cardId)?.[1] ?? 'total'; if (basis !== 'class' && basis !== 'total') throw new Error('교담 카드 시수 기준을 확인하세요.');
    const grade = integer(Number(row[2]), 1, 100), availableClasses = Object.values(workspace.classes).filter(item => item.grade === grade).length;
    const storedCount = rules.get(cardId)?.[2];
    const classCount = basis === 'class' ? integer(Number(storedCount === '' || storedCount === undefined ? availableClasses : storedCount), 1, Math.max(1, availableClasses)) : 0;
    const linked = assignments.filter(a => a.cardId === cardId).map(a => lessons.find(l => l.id === a.lessonId)!);
    const classHours: Record<string, number> = {};
    for (const lesson of linked) for (const p of lesson.participants) classHours[p.classId] = (classHours[p.classId] ?? 0) + p.length;
    return { id: cardId, teacherId: id(row[1]), grade, subjectId: id(row[3]), targetHours: integer(Number(row[4]), 1, 100), basis, classCount, assignedHours: linked.reduce((sum, lesson) => sum + Math.max(0, ...lesson.participants.map(p => p.length)), 0), classHours };
  });
  for (const assignment of assignments) {
    const card = cards.find(item => item.id === assignment.cardId)!, lesson = lessons.find(item => item.id === assignment.lessonId)!;
    if (lesson.subjectId !== card.subjectId || !lesson.teacherIds.includes(card.teacherId) || !lesson.participants.length || lesson.participants.some(p => workspace.classes[p.classId]?.grade !== card.grade)) throw new Error('교담 카드와 배정된 수업의 연결이 올바르지 않습니다.');
  }
  return {
    version: workspace.version, status: workspace.status,
    classes: Object.entries(workspace.classes).map(([classId, value]) => ({ id: classId, name: value.name!, grade: value.grade!, subjects: value.subjects, slots: value.slots })),
    periods: rows(tables, 'Periods').map(row => ({ grade: Number(row[0]), day: String(row[1]), period: Number(row[2]), start: Number(row[3]), end: Number(row[4]), consecutive: row[5] === true })),
    lunches: tables.LunchPeriods ? rows(tables, 'LunchPeriods').map(row => ({ grade: integer(Number(row[0]), 1, 100), day: id(row[1]), afterPeriod: integer(Number(row[2]), 1, 20), start: integer(Number(row[3]), 0, 1439), end: integer(Number(row[4]), 1, 1440) })) : [],
    weeklyTargets: tables.GradeSettings ? rows(tables, 'GradeSettings').map(row => ({ grade: integer(Number(row[0]), 1, 100), target: integer(Number(row[1]), 0, 100) })) : [],
    subjects: rows(tables, 'Subjects').map(row => ({ id: id(row[0]), name: id(row[1]) })),
    targets: rows(tables, 'Targets').map(row => ({ grade: Number(row[0]), subjectId: id(row[1]), hours: Number(row[2]) })),
    rooms: [...rooms].map(([key, row]) => ({ id: key, name: id(row[1]), capacity: integer(Number(row[2]), 1, 1000) })),
    teachers: [...teachers].map(([key, row]) => ({ id: key, name: id(row[1]) })),
    reservations: rows(tables, 'Reservations').map(row => ({ id: id(row[0]), roomId: id(row[1]), participants: rows(tables, 'ReservationClasses').filter(link => link[0] === row[0]).map(link => ({ classId: id(link[1]), day: id(link[2]), period: Number(link[3]), length: Number(link[4]) })) })),
    lessons, cards, assignments
  };
}
export function buildScheduleWrite(tables: Tables, email: string, input: ScheduleRequest) {
  let workspace = readWorkspace(tables); let view = scheduleView(tables, workspace);
  if (!input || typeof input !== 'object') throw new Error('요청을 확인하세요.');
  const requestId = id(input.id); const user = id(email).toLowerCase(); const payload = JSON.stringify(input);
  const previous = workspace.requests.find(entry => entry.id === requestId && entry.user === user);
  if (previous) { if (previous.payload !== payload) throw new Error('이미 다른 내용으로 사용한 요청 ID입니다.'); return { requests: [], version: previous.version }; }
  if (workspace.status !== 'draft' || !Number.isInteger(input.baseVersion) || input.baseVersion !== workspace.version) throw new Error('시간표가 변경되었습니다. 다시 불러와 주세요.');
  const changes: object[] = [];
  let action: ScheduleRequest = input, entityId = requestId;
  if (input.kind === 'assignCard') {
    const card = view.cards.find(item => item.id === id(input.cardId));
    if (!card || !tables.SpecialistAssignments) throw new Error('교담 카드를 확인하세요.');
    const classIds = ids(input.classIds);
    if (classIds.some(classId => workspace.classes[classId]?.grade !== card.grade)) throw new Error('카드 학년과 선택한 학급이 다릅니다.');
    if (card.basis === 'total' && card.assignedHours >= card.targetHours) throw new Error('카드의 목표 시수가 모두 배정되었습니다.');
    if (card.basis === 'class' && classIds.some(classId => (card.classHours[classId] ?? 0) >= card.targetHours)) throw new Error('선택한 학급의 목표 시수가 모두 배정되었습니다.');
    if (card.basis === 'class' && new Set([...Object.keys(card.classHours), ...classIds]).size > card.classCount) throw new Error('카드에 설정한 담당 학급 수를 초과합니다.');
    action = { kind: 'lesson', id: input.id, baseVersion: input.baseVersion, subjectId: card.subjectId, classIds, teacherIds: [card.teacherId], day: input.day, period: input.period, length: 1, reservationId: input.reservationId ?? '' };
    changes.push(append(tables, 'SpecialistAssignments', [[requestId, card.id]]));
  }
  if (input.kind === 'updateReservation' || input.kind === 'updateLesson') {
    const target = id(input.targetId); entityId = target;
    const related = input.kind === 'updateReservation' ? ['ReservationClasses', 'Reservations'] : ['LessonClasses', 'LessonTeachers', 'Lessons'];
    if (input.kind === 'updateReservation') {
      if (!view.reservations.some(item => item.id === target)) throw new Error('예약이 없습니다.');
      if (view.lessons.some(item => item.reservationId === target)) throw new Error('교담과 연결된 예약은 먼저 연결을 해제해야 합니다.');
      action = { ...input, kind: 'reservation' };
    } else {
      if (!view.lessons.some(item => item.id === target)) throw new Error('교담 수업이 없습니다.');
      if (view.assignments.some(item => item.lessonId === target)) throw new Error('카드로 배정된 수업은 삭제 후 다시 배정해 주세요.');
      if (input.consulted !== true) throw new Error('교담교사와의 협의를 확인해 주세요.');
      action = { ...input, kind: 'lesson' };
    }
    const filtered: Tables = Object.fromEntries(Object.entries(tables).map(([name, table]) => [name, { ...table, rows: table.rows.filter((row, index) => index === 0 || !related.includes(name) || row[0] !== target) }]));
    for (const name of related) changes.push(...deleteRows(tables, name, target));
    workspace = readWorkspace(filtered); view = scheduleView(filtered, workspace);
  }
  if (action.kind === 'applyGradeTargetExamples') {
    const grades = [...new Set(view.classes.map(c => c.grade))].filter(grade => gradeTargetExamples[grade]);
    if (!grades.length) throw new Error('설정된 학급이 없습니다.');
    const subjectByName = new Map(view.subjects.map(subject => [subject.name, subject.id]));
    const newSubjects: [string, string, string][] = [];
    const targets: (string | number)[][] = [];
    for (const grade of grades) for (const [name, hours] of gradeTargetExamples[grade]) {
      let subjectId = subjectByName.get(name);
      if (!subjectId) { subjectId = `${requestId}-${newSubjects.length + 1}`; if (subjectId.length > 100 || view.subjects.some(s => s.id === subjectId)) throw new Error('과목 식별자를 확인하세요.'); subjectByName.set(name, subjectId); newSubjects.push([subjectId, name, name]); }
      targets.push([grade, subjectId, hours]);
    }
    const removed = new Set(view.targets.filter(t => grades.includes(t.grade) && !targets.some(row => row[0] === t.grade && row[1] === t.subjectId)).map(t => `${t.grade}:${t.subjectId}`));
    if (rows(tables, 'ClassSubjects').some(row => { const grade = workspace.classes[String(row[0])]?.grade; return removed.has(`${grade}:${row[3]}`); }) || view.lessons.some(lesson => lesson.participants.some(p => removed.has(`${workspace.classes[p.classId]?.grade}:${lesson.subjectId}`))) || view.cards.some(card => removed.has(`${card.grade}:${card.subjectId}`))) throw new Error('사용 중인 과목이 기준 목록에 없습니다. 해당 과목의 배정이나 교담 카드를 확인해 주세요.');
    const indices = tables.Targets.rows.flatMap((row, index) => index > 0 && grades.includes(Number(row[0])) ? [index] : []);
    changes.push(...deleteIndices(tables.Targets, indices));
    if (newSubjects.length) changes.push(append(tables, 'Subjects', newSubjects));
    changes.push(append(tables, 'Targets', targets));
  } else if (action.kind === 'updateGradeTargets') {
    const grade = integer(action.grade, 1, 100);
    if (!Array.isArray(action.targets) || !action.targets.length || action.targets.length > 100 || !view.classes.some(c => c.grade === grade)) throw new Error('학년과 과목을 확인하세요.');
    const targetList = action.targets.map(target => ({ subjectId: id(target.subjectId), name: id(target.name), hours: integer(target.hours, 0, 100) }));
    if (new Set(targetList.map(t => t.subjectId)).size !== targetList.length || new Set(targetList.map(t => t.name)).size !== targetList.length) throw new Error('과목이 중복되었습니다.');
    for (const target of targetList) {
      const existing = view.subjects.find(s => s.id === target.subjectId), sameName = view.subjects.find(s => s.name === target.name);
      if ((existing && existing.name !== target.name) || (sameName && sameName.id !== target.subjectId)) throw new Error('등록된 과목의 이름 또는 식별자가 일치하지 않습니다.');
    }
    const retained = new Set(targetList.map(t => t.subjectId)), removed = new Set(view.targets.filter(t => t.grade === grade && !retained.has(t.subjectId)).map(t => t.subjectId));
    const classIds = new Set(view.classes.filter(c => c.grade === grade).map(c => c.id));
    if (rows(tables, 'ClassSubjects').some(row => classIds.has(String(row[0])) && removed.has(String(row[3]))) || view.lessons.some(lesson => removed.has(lesson.subjectId) && lesson.participants.some(p => classIds.has(p.classId))) || view.cards.some(card => card.grade === grade && removed.has(card.subjectId))) throw new Error('이미 사용 중인 과목은 삭제할 수 없습니다. 먼저 해당 배정이나 교담 카드를 정리해 주세요.');
    const indices = tables.Targets.rows.flatMap((row, index) => index > 0 && Number(row[0]) === grade ? [index] : []);
    changes.push(...deleteIndices(tables.Targets, indices));
    const newSubjects = targetList.filter(t => !view.subjects.some(s => s.id === t.subjectId));
    if (newSubjects.length) changes.push(append(tables, 'Subjects', newSubjects.map(t => [t.subjectId, t.name, t.name])));
    changes.push(append(tables, 'Targets', targetList.map(t => [grade, t.subjectId, t.hours])));
  } else if (action.kind === 'room') {
    const name = id(action.name), capacity = integer(action.capacity, 1, 1000);
    if (view.rooms.some(room => room.id === requestId || room.name === name)) throw new Error('이미 등록된 공간입니다.');
    changes.push(append(tables, 'Rooms', [[requestId, name, capacity]]));
  } else if (action.kind === 'teacher') {
    const name = id(action.name); if (view.teachers.some(teacher => teacher.id === requestId)) throw new Error('이미 등록된 교사입니다.');
    changes.push(append(tables, 'Teachers', [[requestId, name]]));
  } else if (action.kind === 'specialistCard') {
    const teacherId = id(action.teacherId), subjectId = id(action.subjectId), grade = integer(action.grade, 1, 100), targetHours = integer(action.targetHours, 1, 100);
    const basis = action.basis ?? 'total'; if (basis !== 'class' && basis !== 'total') throw new Error('시수 기준을 확인하세요.');
    if (!tables.SpecialistCards || !tables.SpecialistAssignments || !tables.SpecialistCardRules) throw new Error('교담 카드 탭을 초기화해 주세요.');
    if (!view.teachers.some(teacher => teacher.id === teacherId) || !view.subjects.some(subject => subject.id === subjectId) || !view.classes.some(c => c.grade === grade && c.subjects.includes(subjectId))) throw new Error('교사와 학년에 등록된 과목을 확인하세요.');
    if (view.cards.some(card => card.teacherId === teacherId && card.grade === grade && card.subjectId === subjectId)) throw new Error('같은 교사의 해당 학년·과목 카드가 이미 있습니다.');
    const availableClasses = view.classes.filter(c => c.grade === grade).length;
    const classCount = basis === 'class' ? integer(action.classCount ?? availableClasses, 1, availableClasses) : 0;
    changes.push(append(tables, 'SpecialistCards', [[requestId, teacherId, grade, subjectId, targetHours]]), append(tables, 'SpecialistCardRules', [[requestId, basis, classCount]]));
  } else if (action.kind === 'deleteSpecialistCard') {
    const target = id(action.targetId); const card = view.cards.find(item => item.id === target);
    if (!card) throw new Error('교담 카드가 없습니다.');
    if (card.assignedHours) throw new Error('배정된 수업을 먼저 삭제해 주세요.');
    if (tables.SpecialistCardRules) changes.push(...deleteRows(tables, 'SpecialistCardRules', target));
    changes.push(...deleteRows(tables, 'SpecialistCards', target));
  } else if (action.kind === 'updateSpecialistCard') {
    const target = id(action.targetId), hours = integer(action.targetHours, 1, 100), card = view.cards.find(item => item.id === target);
    if (!card) throw new Error('교담 카드가 없습니다.');
    if (action.basis !== undefined && action.basis !== 'total') throw new Error('시수 기준을 확인하세요.');
    const convert = card.basis === 'class' && action.basis === 'total';
    const minimum = card.basis === 'class' && !convert ? Math.max(0, ...Object.values(card.classHours)) : card.assignedHours;
    if (hours < minimum) throw new Error('이미 배정된 시수보다 작게 설정할 수 없습니다.');
    const classCount = card.basis === 'class' && !convert ? integer(action.classCount ?? card.classCount, 1, view.classes.filter(c => c.grade === card.grade).length) : 0;
    if (card.basis === 'class' && !convert && classCount < Object.keys(card.classHours).length) throw new Error('이미 배정된 학급 수보다 작게 설정할 수 없습니다.');
    if (!convert && hours === card.targetHours && classCount === card.classCount) return { requests: [], version: workspace.version };
    if (hours !== card.targetHours) { const index = tables.SpecialistCards.rows.findIndex((row, i) => i > 0 && row[0] === target); changes.push({ updateCells: { start: { sheetId: tables.SpecialistCards.sheetId, rowIndex: index, columnIndex: 4 }, rows: [{ values: [textCell(hours)] }], fields: 'userEnteredValue' } }); }
    if (convert || classCount !== card.classCount) {
      const index = tables.SpecialistCardRules.rows.findIndex((row, i) => i > 0 && row[0] === target); if (index < 1) throw new Error('교담 카드 기준이 없습니다.');
      changes.push({ updateCells: { start: { sheetId: tables.SpecialistCardRules.sheetId, rowIndex: index, columnIndex: convert ? 1 : 2 }, rows: [{ values: convert ? [textCell('total'), textCell(0)] : [textCell(classCount)] }], fields: 'userEnteredValue' } });
    }
  } else if (action.kind === 'updateWeekPeriods') {
    const grade = integer(action.grade, 1, 100), target = integer(action.weeklyTarget, 0, 100), weekdays = ['월', '화', '수', '목', '금'];
    if (!Array.isArray(action.days) || action.days.length !== weekdays.length || new Set(action.days.map(item => item?.day)).size !== weekdays.length || action.days.some(item => !item || !weekdays.includes(item.day))) throw new Error('월요일부터 금요일까지 시정을 확인하세요.');
    const targetRows = rows(tables, 'GradeSettings').filter(row => Number(row[0]) === grade);
    if (targetRows.length > 1) throw new Error('학년별 주당 목표가 중복되었습니다.');
    const targetChanged = !targetRows.length || Number(targetRows[0][1]) !== target;
    const updated = action.days.map(entry => {
      if (!Array.isArray(entry.periods) || entry.periods.length > 20) throw new Error('교시 수를 확인하세요.');
      const bells = entry.periods.map((period, index) => {
        if (!period || typeof period.consecutive !== 'boolean') throw new Error('교시 시간을 확인하세요.');
        return { grade, day: entry.day, period: index + 1, start: integer(period.start, 0, 1439), end: integer(period.end, 1, 1440), consecutive: period.consecutive };
      });
      if (bells.length) validateBells(bells);
      const before = view.periods.filter(period => period.grade === grade && period.day === entry.day).sort((a, b) => a.period - b.period);
      const oldLunch = view.lunches.find(lunch => lunch.grade === grade && lunch.day === entry.day);
      if (view.lunches.filter(lunch => lunch.grade === grade && lunch.day === entry.day).length > 1) throw new Error('점심시간이 중복되었습니다.');
      const value = entry.lunch === undefined ? oldLunch : entry.lunch;
      const lunch = value ? { afterPeriod: integer(value.afterPeriod, 1, 20), start: integer(value.start, 0, 1439), end: integer(value.end, 1, 1440) } : null;
      if (lunch && (lunch.start >= lunch.end || !bells[lunch.afterPeriod - 1] || lunch.start < bells[lunch.afterPeriod - 1].end || (bells[lunch.afterPeriod] && lunch.end > bells[lunch.afterPeriod].start))) throw new Error(`${entry.day}요일 점심시간이 수업 시간과 겹칩니다. 점심시간이나 교시 시간을 조정해 주세요.`);
      return { day: entry.day, bells, changed: JSON.stringify(before) !== JSON.stringify(bells), lunch, lunchChanged: entry.lunch !== undefined && JSON.stringify(lunch) !== JSON.stringify(oldLunch ? { afterPeriod: oldLunch.afterPeriod, start: oldLunch.start, end: oldLunch.end } : null) };
    });
    const modified = updated.filter(entry => entry.changed);
    const lunchChanges = updated.filter(entry => entry.lunchChanged);
    if (!modified.length && !targetChanged && !lunchChanges.length) return { requests: [], version: workspace.version };
    const affected = new Set(view.classes.filter(c => c.grade === grade).map(c => c.id));
    if ([...view.reservations, ...view.lessons].some(entry => entry.participants.some(p => modified.some(day => day.day === p.day) && affected.has(p.classId)))) throw new Error('변경할 요일에 예약 또는 교담이 있습니다. 먼저 관련 편성을 조정하세요.');
    const emptyAssignments: number[] = [];
    tables.ClassSubjects.rows.forEach((row, index) => {
      const day = modified.find(item => item.day === row[1]);
      if (!index || !day || !affected.has(String(row[0])) || Number(row[2]) <= day.bells.length) return;
      if (String(row[3] ?? '').trim()) throw new Error('삭제할 교시에 배정된 과목이 있습니다. 먼저 과목을 지워 주세요.');
      emptyAssignments.push(index);
    });
    changes.push(...deleteIndices(tables.ClassSubjects, emptyAssignments));
    const indices = tables.Periods.rows.flatMap((row, index) => index > 0 && Number(row[0]) === grade && modified.some(item => item.day === row[1]) ? [index] : []);
    changes.push(...deleteIndices(tables.Periods, indices));
    const replacement = modified.flatMap(entry => entry.bells.map(bell => [grade, entry.day, bell.period, bell.start, bell.end, bell.consecutive]));
    if (replacement.length) changes.push(append(tables, 'Periods', replacement));
    if (lunchChanges.length) {
      if (!tables.LunchPeriods) throw new Error('점심시간 탭을 초기화해 주세요.');
      const lunchIndices = tables.LunchPeriods.rows.flatMap((row, index) => index > 0 && Number(row[0]) === grade && lunchChanges.some(item => item.day === row[1]) ? [index] : []);
      changes.push(...deleteIndices(tables.LunchPeriods, lunchIndices));
      const lunchRows = lunchChanges.flatMap(item => item.lunch ? [[grade, item.day, item.lunch.afterPeriod, item.lunch.start, item.lunch.end]] : []);
      if (lunchRows.length) changes.push(append(tables, 'LunchPeriods', lunchRows));
    }
    if (targetChanged) {
      const index = tables.GradeSettings.rows.findIndex((row, i) => i > 0 && Number(row[0]) === grade);
      if (index < 0) changes.push(append(tables, 'GradeSettings', [[grade, target]]));
      else changes.push({ updateCells: { start: { sheetId: tables.GradeSettings.sheetId, rowIndex: index, columnIndex: 1 }, rows: [{ values: [textCell(target)] }], fields: 'userEnteredValue' } });
    }
  } else if (action.kind === 'updatePeriods') {
    const grade = integer(action.grade, 1, 100), day = id(action.day);
    if (!['월', '화', '수', '목', '금'].includes(day) || !Array.isArray(action.periods) || action.periods.length > 20) throw new Error('학년과 시정을 확인하세요.');
    const bells = action.periods.map((period, index) => {
      if (!period || typeof period.consecutive !== 'boolean') throw new Error('교시 시간을 확인하세요.');
      return { grade, day, period: index + 1, start: integer(period.start, 0, 1439), end: integer(period.end, 1, 1440), consecutive: period.consecutive };
    });
    if (bells.length) validateBells(bells);
    const lunch = view.lunches.find(item => item.grade === grade && item.day === day);
    if (lunch && (!bells[lunch.afterPeriod - 1] || lunch.start < bells[lunch.afterPeriod - 1].end || (bells[lunch.afterPeriod] && lunch.end > bells[lunch.afterPeriod].start))) throw new Error('점심시간이 수업 시간과 겹칩니다. 점심시간을 먼저 조정해 주세요.');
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
    if (tables.SpecialistAssignments) changes.push(...deleteRows(tables, 'SpecialistAssignments', target));
    changes.push(...deleteRows(tables, 'LessonClasses', target), ...deleteRows(tables, 'LessonTeachers', target), ...deleteRows(tables, 'Lessons', target));
  } else if (action.kind === 'reservationBatch') {
    if (!Array.isArray(action.entries) || !action.entries.length || action.entries.length > 200) throw new Error('한 번에 200건 이하로 배정해 주세요.');
    const bells: Bell[] = rows(tables, 'Periods').map(row => ({ grade: Number(row[0]), day: String(row[1]), period: Number(row[2]), start: Number(row[3]), end: Number(row[4]), consecutive: row[5] === true }));
    const interval = (classId: string, day: string, period: number, length: number) => { const c = workspace.classes[classId]; if (!c?.grade) throw new Error('학급이 없습니다.'); return resolvePeriods(bells, c.grade, day, period, length); };
    const existing: Reservation[] = view.reservations.flatMap(reservation => reservation.participants.map(p => ({ id: reservation.id, roomId: reservation.roomId, day: p.day, ...interval(p.classId, p.day, p.period, p.length), classIds: [p.classId] })));
    const entryIds = new Set(view.reservations.map(item => item.id));
    const additions = action.entries.map(entry => {
      const entryId = id(entry.id), roomId = id(entry.roomId), classId = id(entry.classId), day = id(entry.day), period = integer(entry.period, 1, 100);
      if (entryIds.has(entryId) || !view.rooms.some(room => room.id === roomId) || !['월', '화', '수', '목', '금'].includes(day)) throw new Error('특별실 배정 정보를 확인하세요.');
      entryIds.add(entryId);
      return { id: entryId, roomId, classId, day, period, ...interval(classId, day, period, 1) };
    });
    const conflicts = roomConflicts([...existing, ...additions.map(entry => ({ ...entry, classIds: [entry.classId] }))], Object.fromEntries(view.rooms.map(room => [room.id, room.capacity])));
    if (conflicts.length) { const conflict = conflicts[0]; const labels = conflict.classIds.map(classId => workspace.classes[classId]?.name ?? classId); throw new Error(`공간 한도 초과: ${labels.join(', ')} ${time(conflict.start)}~${time(conflict.end)}`); }
    changes.push(append(tables, 'Reservations', additions.map(entry => [entry.id, entry.roomId])), append(tables, 'ReservationClasses', additions.map(entry => [entry.id, entry.classId, entry.day, entry.period, 1])));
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
