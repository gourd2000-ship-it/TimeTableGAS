import { schemas } from './setup/schema';
import type { HomeroomState, Slot } from './homeroom';

export type Value = string | number | boolean;
export interface TableData { sheetId: number; rows: Value[][] }
type Tables = Record<string, TableData>;
const required = ['Plans', '학급', 'Periods', 'Subjects', 'Targets', 'ClassSubjects', 'Lessons', 'LessonClasses', 'Reservations', 'ReservationClasses', 'HomeroomRequests'];
function rows(tables: Tables, name: string): Value[][] {
  const table = tables[name];
  if (!table || !Number.isInteger(table.sheetId) || table.sheetId < 0 || JSON.stringify(table.rows[0]) !== JSON.stringify(schemas[name])) throw new Error(`${name} 스키마를 확인하세요.`);
  return table.rows.slice(1).filter(row => row.some(x => x !== '' && x !== null && x !== undefined));
}
function text(value: Value): string { if (typeof value !== 'string' || !value.trim()) throw new Error('식별자가 비어 있습니다.'); return value; }
function number(value: Value, minimum: number): number { const n = typeof value === 'number' ? value : Number(value); if (!Number.isInteger(n) || n < minimum) throw new Error('숫자 자료를 확인하세요.'); return n; }
const key = (day: string, period: number) => JSON.stringify([day, period]);
export function readWorkspace(tables: Tables): HomeroomState {
  for (const name of required) rows(tables, name);
  const plans = rows(tables, 'Plans'); if (plans.length !== 1) throw new Error('기본표가 하나여야 합니다.');
  const status = plans[0][3]; if (status !== 'draft' && status !== 'final' && status !== 'recovery') throw new Error('기본표 상태를 확인하세요.');
  const classes: HomeroomState['classes'] = {}; const classGrades = new Map<string, number>();
  for (const row of rows(tables, '학급')) { const id = text(row[0]), grade = number(row[1], 1); if (classGrades.has(id)) throw new Error('학급 ID가 중복되었습니다.'); classGrades.set(id, grade); classes[id] = { subjects: [], slots: [], grade, name: text(row[3]), subjectNames: {}, targetHours: {} }; }
  const subjects = new Map<string, string>();
  for (const row of rows(tables, 'Subjects')) { const id = text(row[0]); if (subjects.has(id)) throw new Error('과목 ID가 중복되었습니다.'); subjects.set(id, text(row[1])); }
  const periods = rows(tables, 'Periods'); const targets = rows(tables, 'Targets');
  for (const [id, grade] of classGrades) {
    const target = classes[id]; const seen = new Set<string>();
    for (const row of periods.filter(x => number(x[0], 1) === grade)) {
      const day = text(row[1]), period = number(row[2], 1), start = number(row[3], 0), end = number(row[4], 1), slotKey = key(day, period);
      if (!['월', '화', '수', '목', '금'].includes(day) || start >= end || end > 1440 || seen.has(slotKey)) throw new Error('시정이 중복되었거나 잘못되었습니다.');
      seen.add(slotKey); target.slots.push({ day, period, subject: null, locked: false, reservation: null });
    }
    for (const row of targets.filter(x => number(x[0], 1) === grade)) { const subject = text(row[1]), hours = number(row[2], 0); if (!subjects.has(subject) || target.subjects.includes(subject)) throw new Error('과목 목표가 중복되었거나 존재하지 않습니다.'); target.subjects.push(subject); target.subjectNames![subject] = subjects.get(subject)!; target.targetHours![subject] = hours; }
    target.rulesRevision = JSON.stringify({ periods: periods.filter(x => number(x[0], 1) === grade), targets: targets.filter(x => number(x[0], 1) === grade), names: target.subjectNames });
  }
  const getSlot = (classId: string, day: string, period: number): Slot => { const slot = classes[classId]?.slots.find(x => x.day === day && x.period === period); if (!slot) throw new Error('학급 또는 시정 참조가 없습니다.'); return slot; };
  const seenAssignments = new Set<string>();
  for (const row of rows(tables, 'ClassSubjects')) {
    const classId = text(row[0]), day = text(row[1]), period = number(row[2], 1), id = String(row[3] ?? ''), slot = getSlot(classId, day, period), assignment = JSON.stringify([classId, day, period]);
    if (seenAssignments.has(assignment)) throw new Error('담임 과목이 중복되었습니다.'); seenAssignments.add(assignment);
    if (id && (!subjects.has(id) || !classes[classId].subjects.includes(id))) throw new Error('담임 과목 참조가 없습니다.'); slot.subject = id || null;
  }
  const lessons = new Map<string, string>();
  for (const row of rows(tables, 'Lessons')) { const id = text(row[0]), subject = text(row[1]); if (lessons.has(id) || !subjects.has(subject)) throw new Error('교담 수업 참조가 올바르지 않습니다.'); lessons.set(id, subject); }
  for (const row of rows(tables, 'LessonClasses')) {
    const lesson = text(row[0]), classId = text(row[1]), day = text(row[2]), period = number(row[3], 1), length = number(row[4], 1), subject = lessons.get(lesson);
    if (!subject) throw new Error('교담 수업이 없습니다.');
    for (let i = 0; i < length; i++) { const slot = getSlot(classId, day, period + i); if (slot.locked || slot.subject !== null) throw new Error('중복된 수업이 있습니다.'); slot.subject = subject; slot.locked = true; }
  }
  const roomNames = new Map<string, string>();
  if (tables.Rooms) for (const row of rows(tables, 'Rooms')) { const roomId = text(row[0]); if (roomNames.has(roomId)) throw new Error('공간 ID가 중복되었습니다.'); roomNames.set(roomId, text(row[1])); }
  const reservations = new Map<string, string>();
  for (const row of rows(tables, 'Reservations')) { const id = text(row[0]), roomId = text(row[1]); if (reservations.has(id)) throw new Error('예약 ID가 중복되었습니다.'); if (tables.Rooms && !roomNames.has(roomId)) throw new Error('예약 공간이 없습니다.'); reservations.set(id, roomNames.get(roomId) ?? roomId); }
  for (const row of rows(tables, 'ReservationClasses')) {
    const id = text(row[0]), classId = text(row[1]), day = text(row[2]), period = number(row[3], 1), length = number(row[4], 1), room = reservations.get(id);
    if (!room) throw new Error('예약 참조가 없습니다.');
    for (let i = 0; i < length; i++) { const slot = getSlot(classId, day, period + i); slot.reservation = [...(slot.reservation ? slot.reservation.split('\n') : []), room].sort().join('\n'); }
  }
  const requests = rows(tables, 'HomeroomRequests').map(row => ({ user: text(row[0]), id: text(row[1]), payload: text(row[2]), version: number(row[3], 0) }));
  if (new Set(requests.map(x => JSON.stringify([x.user, x.id]))).size !== requests.length) throw new Error('요청 기록이 중복되었습니다.');
  return { version: number(plans[0][4], 0), status, classes, requests };
}
function literal(value: string | number) { if (typeof value === 'string' && value.length > 45000) throw new Error('시트 셀 크기를 초과합니다.'); return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
export function buildSubjectBatch(tables: Tables, before: HomeroomState, after: HomeroomState, classId: string): object[] {
  const original = readWorkspace(tables);
  if (JSON.stringify(original) !== JSON.stringify(before) || before.status !== 'draft' || after.status !== before.status || !before.classes[classId] || !after.classes[classId]) throw new Error('기준 자료를 확인하세요.');
  if (JSON.stringify(Object.keys(before.classes).sort()) !== JSON.stringify(Object.keys(after.classes).sort()) || Object.keys(before.classes).some(id => id !== classId && JSON.stringify(before.classes[id]) !== JSON.stringify(after.classes[id]))) throw new Error('다른 학급 자료가 변경되었습니다.');
  const oldClass = before.classes[classId], newClass = after.classes[classId];
  if (JSON.stringify(oldClass.subjects) !== JSON.stringify(newClass.subjects) || oldClass.rulesRevision !== newClass.rulesRevision || oldClass.slots.length !== newClass.slots.length) throw new Error('학급 설정이 변경되었습니다.');
  const changed: { old: Slot; next: Slot }[] = [];
  for (let i = 0; i < oldClass.slots.length; i++) {
    const old = oldClass.slots[i], next = newClass.slots[i];
    if (!next || old.day !== next.day || old.period !== next.period || old.locked !== next.locked || old.reservation !== next.reservation) throw new Error('교시 설정이 변경되었습니다.');
    if (old.subject !== next.subject) { if (old.locked || (next.subject !== null && !oldClass.subjects.includes(next.subject))) throw new Error('교담 또는 미등록 과목은 수정할 수 없습니다.'); changed.push({ old, next }); }
  }
  if (after.version !== before.version + Number(changed.length > 0) || after.requests.length !== before.requests.length + 1 || JSON.stringify(after.requests.slice(0, -1)) !== JSON.stringify(before.requests)) throw new Error('버전 또는 요청 기록을 확인하세요.');
  const entry = after.requests[after.requests.length - 1]; if (!entry.user || !entry.id || !entry.payload || entry.version !== after.version) throw new Error('저장 기록을 확인하세요.');
  const changes: object[] = [], added: object[] = [];
  for (const { next } of changed) {
    const index = tables.ClassSubjects.rows.findIndex((row, i) => i > 0 && row[0] === classId && row[1] === next.day && Number(row[2]) === next.period);
    if (index >= 0) changes.push({ updateCells: { start: { sheetId: tables.ClassSubjects.sheetId, rowIndex: index, columnIndex: 3 }, rows: [{ values: [literal(next.subject ?? '')] }], fields: 'userEnteredValue' } });
    else if (next.subject !== null) added.push({ values: [literal(classId), literal(next.day), literal(next.period), literal(next.subject)] });
  }
  if (added.length) changes.push({ appendCells: { sheetId: tables.ClassSubjects.sheetId, rows: added, fields: 'userEnteredValue' } });
  const planRow = tables.Plans.rows.findIndex((row, index) => index > 0 && row.some(x => x !== '' && x !== null && x !== undefined));
  if (planRow < 1) throw new Error('기본표 행이 없습니다.');
  changes.push({ updateCells: { start: { sheetId: tables.Plans.sheetId, rowIndex: planRow, columnIndex: 4 }, rows: [{ values: [literal(after.version)] }], fields: 'userEnteredValue' } });
  changes.push({ appendCells: { sheetId: tables.HomeroomRequests.sheetId, rows: [{ values: [literal(entry.user), literal(entry.id), literal(entry.payload), literal(entry.version)] }], fields: 'userEnteredValue' } });
  return changes;
}
