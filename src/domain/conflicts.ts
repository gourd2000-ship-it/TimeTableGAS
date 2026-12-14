export interface Interval { start: number; end: number }
export interface Bell extends Interval { grade: number; day: string; period: number; consecutive: boolean }
export function overlapMinutes(a: Interval, b: Interval): number { return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)); }
function validate(i: Interval) { if (!Number.isInteger(i.start) || !Number.isInteger(i.end) || i.start < 0 || i.end > 1440 || i.start >= i.end) throw new Error('잘못된 시간 구간입니다.'); }
export function resolvePeriods(bells: Bell[], grade: number, day: string, start: number, length: number): Interval {
  if (!Number.isInteger(length) || length < 1 || !Number.isInteger(start) || start < 1) throw new Error('교시가 올바르지 않습니다.');
  const selected: Bell[] = [];
  for (let period = start; period < start + length; period++) {
    const matches = bells.filter(x => x.grade === grade && x.day === day && x.period === period);
    if (matches.length !== 1) throw new Error('시정이 없거나 중복되었습니다.');
    validate(matches[0]);
    const prev = selected[selected.length - 1];
    if (prev && (!prev.consecutive || prev.end > matches[0].start)) throw new Error('연속할 수 없는 교시입니다.');
    selected.push(matches[0]);
  }
  return { start: selected[0].start, end: selected[selected.length - 1].end };
}
export interface Reservation extends Interval { id: string; roomId: string; day: string; classIds: string[] }
export function roomConflicts(reservations: Reservation[], capacities: Record<string, number>) {
  const groups = new Map<string, Reservation[]>();
  for (const reservation of reservations) {
    validate(reservation);
    if (!Number.isInteger(capacities[reservation.roomId]) || capacities[reservation.roomId] < 1) throw new Error('공간 한도가 필요합니다.');
    const key = JSON.stringify([reservation.roomId, reservation.day]); groups.set(key, [...(groups.get(key) ?? []), reservation]);
  }
  const result: { roomId: string; day: string; start: number; end: number; classIds: string[] }[] = [];
  for (const group of groups.values()) {
    const points = [...new Set(group.flatMap(x => [x.start, x.end]))].sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i], end = points[i + 1];
      const classIds = [...new Set(group.filter(x => x.start < end && x.end > start).flatMap(x => x.classIds))].sort();
      if (classIds.length > capacities[group[0].roomId]) result.push({ roomId: group[0].roomId, day: group[0].day, start, end, classIds });
    }
  }
  return result;
}
export interface Lesson extends Interval { id: string; day: string; classIds: string[]; teacherIds: string[] }
export function lessonConflicts(lessons: Lesson[]) {
  const result: { kind: 'teacher' | 'class'; id: string; lessonIds: string[]; minutes: number }[] = [];
  for (let i = 0; i < lessons.length; i++) {
    validate(lessons[i]);
    for (let j = i + 1; j < lessons.length; j++) {
      const a = lessons[i], b = lessons[j]; if (a.id === b.id || a.day !== b.day) continue;
      const minutes = overlapMinutes(a, b); if (!minutes) continue;
      for (const [kind, first, second] of [['teacher', a.teacherIds, b.teacherIds], ['class', a.classIds, b.classIds]] as const) {
        for (const id of new Set(first)) if (second.includes(id)) result.push({ kind, id, lessonIds: [a.id, b.id], minutes });
      }
    }
  }
  return result;
}
