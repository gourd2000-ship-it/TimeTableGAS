import type { scheduleView } from '../server/schedule-write';
import { classPrintRows, relatedRoomIds } from './print-layout';

export type PrintKind = 'school' | 'rooms' | 'teachers' | 'teacher' | 'grade' | 'class';
export type PrintTable = { title: string; rows: string[][] };
export type PrintPage = { kind: PrintKind; title: string; tables: PrintTable[] };
type View = ReturnType<typeof scheduleView>;
const days = ['월', '화', '수', '목', '금'];
const time = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const header = ['교시', ...days];

export function buildPrintPages(view: View, kinds: PrintKind[], selection?: string, rowsPerPage: 2 | 3 = 2): PrintPage[] {
  const subjects = Object.fromEntries(view.subjects.map(s => [s.id, s.name]));
  const classes = [...view.classes].sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name, 'ko', { numeric: true }));
  const classNames = Object.fromEntries(classes.map(c => [c.id, c.name]));
  const classTable = (c: View['classes'][number]): PrintTable => ({ title: c.name, rows: [header, ...classPrintRows(c.slots, subjects)] });
  const roomTable = (room: View['rooms'][number]): PrintTable => {
    const entries = view.reservations.filter(r => r.roomId === room.id).flatMap(r => r.participants);
    const max = Math.max(0, ...entries.map(p => p.period + p.length - 1), ...view.periods.map(p => p.period));
    return { title: room.name, rows: [header, ...Array.from({ length: max }, (_, i) => [
      `${i + 1}교시`, ...days.map(day => entries.filter(p => p.day === day && p.period <= i + 1 && p.period + p.length > i + 1).map(p => classNames[p.classId] ?? p.classId).join('\n'))
    ])] };
  };
  const teacherTable = (teacher: View['teachers'][number]): PrintTable => {
    const lessons = view.lessons.filter(l => l.teacherIds.includes(teacher.id));
    const max = Math.max(0, ...view.periods.map(p => p.period), ...lessons.flatMap(l => l.participants.map(p => p.period + p.length - 1)));
    return { title: teacher.name, rows: [header, ...Array.from({ length: max }, (_, i) => [
      `${i + 1}교시`, ...days.map(day => lessons.flatMap(l => l.participants.filter(p => p.day === day && p.period <= i + 1 && p.period + p.length > i + 1).map(p => {
        const c = classes.find(x => x.id === p.classId);
        const bell = view.periods.find(b => b.grade === c?.grade && b.day === day && b.period === i + 1);
        return [classNames[p.classId], subjects[l.subjectId], bell ? `${time(bell.start)}~${time(bell.end)}` : ''].filter(Boolean).join(' ');
      })).join('\n'))
    ])] };
  };
  const pages: PrintPage[] = [];
  const addChunks = (kind: PrintKind, title: string, tables: PrintTable[]) => {
    for (let i = 0; i < tables.length; i += rowsPerPage * 2) pages.push({ kind, title, tables: tables.slice(i, i + rowsPerPage * 2) });
  };
  for (const kind of kinds) {
    if (kind === 'school') addChunks(kind, '전교 학급 시간표', classes.filter(c => !selection || c.id === selection).map(classTable));
    if (kind === 'rooms') addChunks(kind, '특별실 시간표', view.rooms.filter(r => !selection || r.id === selection).map(roomTable));
    if (kind === 'teachers') addChunks(kind, '교담 시간표', view.teachers.filter(t => !selection || t.id === selection).map(teacherTable));
    if (kind === 'teacher') for (const teacher of view.teachers.filter(t => !selection || t.id === selection)) pages.push({ kind, title: '교담 개인 시간표', tables: [teacherTable(teacher)] });
    if (kind === 'grade') for (const grade of [...new Set(classes.map(c => c.grade))].filter(g => !selection || String(g) === selection)) {
      const tables = classes.filter(c => c.grade === grade).map(classTable);
      for (let i = 0; i < tables.length; i += 6) pages.push({ kind, title: `${grade}학년 시간표`, tables: tables.slice(i, i + 6) });
    }
    if (kind === 'class') for (const c of classes.filter(c => !selection || c.id === selection)) {
      const ids = relatedRoomIds(view.reservations, c.id);
      const rooms = view.rooms.filter(r => ids.includes(r.id)).map(roomTable);
      pages.push({ kind, title: '학급 시간표', tables: [classTable(c), ...rooms] });
    }
  }
  return pages;
}
