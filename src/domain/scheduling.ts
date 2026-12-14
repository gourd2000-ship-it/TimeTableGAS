import { lessonConflicts, resolvePeriods, roomConflicts, overlapMinutes, type Bell, type Reservation, type Lesson } from './conflicts';
export interface Participant { classId: string; grade: number; day: string; period: number; length: number }
export function createReservation(existing: Reservation[], input: { id: string; roomId: string; participants: Participant[] }, bells: Bell[], rooms: { id: string; capacity: number }[]): Reservation[] {
  if (!input.id || !input.roomId || !input.participants.length || existing.some(x => x.id === input.id) || new Set(input.participants.map(x => x.classId)).size !== input.participants.length) throw new Error('예약 ID와 학급을 확인하세요.');
  const room = rooms.find(x => x.id === input.roomId); if (!room || !Number.isInteger(room.capacity) || room.capacity < 1) throw new Error('공간과 한도를 확인하세요.');
  const added = input.participants.map(p => ({ id: input.id, roomId: input.roomId, day: p.day, ...resolvePeriods(bells, p.grade, p.day, p.period, p.length), classIds: [p.classId] }));
  const capacities = Object.fromEntries(rooms.map(x => [x.id, x.capacity]));
  if (roomConflicts([...existing, ...added], capacities).length) throw new Error('공간 동시 사용 한도를 초과합니다.');
  return [...existing.map(x => ({ ...x, classIds: [...x.classIds] })), ...added];
}
export function reservationWarnings(reservations: Reservation[]) {
  const warnings: { classId: string; roomIds: string[]; day: string; minutes: number }[] = [];
  for (let i = 0; i < reservations.length; i++) for (let j = i + 1; j < reservations.length; j++) {
    const a = reservations[i], b = reservations[j];
    if (a.roomId === b.roomId || a.day !== b.day) continue;
    const minutes = overlapMinutes(a, b); if (!minutes) continue;
    for (const classId of new Set(a.classIds)) if (b.classIds.includes(classId)) warnings.push({ classId, roomIds: [a.roomId, b.roomId], day: a.day, minutes });
  }
  return warnings;
}
export interface SpecialistLesson extends Lesson { subject: string; reservationId?: string }
export function createSpecialistLesson(existing: SpecialistLesson[], lesson: SpecialistLesson, reservations: Reservation[]): SpecialistLesson[] {
  if (!lesson.id || !lesson.subject || !lesson.classIds.length || !lesson.teacherIds.length || existing.some(x => x.id === lesson.id) || new Set(lesson.classIds).size !== lesson.classIds.length || new Set(lesson.teacherIds).size !== lesson.teacherIds.length) throw new Error('수업의 과목, 학급, 교사를 확인하세요.');
  if (lesson.reservationId) {
    const matches = reservations.filter(r => r.id === lesson.reservationId && r.day === lesson.day && r.start <= lesson.start && r.end >= lesson.end);
    if (!lesson.classIds.every(id => matches.some(r => r.classIds.includes(id)))) throw new Error('연결 예약에 수업의 모든 학급과 시간이 포함되지 않습니다.');
  }
  if (lessonConflicts([...existing, lesson]).length) throw new Error('교사 또는 학급 수업이 겹칩니다.');
  return [...existing, { ...lesson, classIds: [...lesson.classIds], teacherIds: [...lesson.teacherIds] }];
}
export function removeReservation<T extends { id: string }, U extends { id: string; reservationId?: string }, V>(state: { reservations: T[]; lessons: U[]; subjects: V[] }, id: string, unlinkConfirmed: boolean) {
  if (!state.reservations.some(x => x.id === id)) throw new Error('예약이 없습니다.');
  if (state.lessons.some(x => x.reservationId === id) && !unlinkConfirmed) throw new Error('연결 해제를 확인해 주세요.');
  return { reservations: state.reservations.filter(x => x.id !== id), lessons: state.lessons.map(x => x.reservationId === id ? { ...x, reservationId: undefined } : { ...x }), subjects: [...state.subjects] };
}
export function exchangeCells<T extends { subject: string; specialist: boolean }>(cells: T[], first: number, second: number, consulted: boolean): T[] {
  if (first === second || !cells[first] || !cells[second]) throw new Error('교환할 두 수업을 선택하세요.');
  if ((cells[first].specialist || cells[second].specialist) && !consulted) throw new Error('교담교사와 협의가 필요합니다.');
  const result = cells.map(x => ({ ...x })); [result[first], result[second]] = [result[second], result[first]]; return result;
}
