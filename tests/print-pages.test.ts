import { expect, it } from 'vitest';
import { buildPrintPages } from '../src/domain/print-pages';

const view: any = {
  version: 2, status: 'draft',
  classes: [{ id: 'c1', name: '1학년 1반', grade: 1, subjects: ['s1'], slots: [{ day: '월', period: 1, subject: 's1', locked: true, reservation: '강당' }] }],
  subjects: [{ id: 's1', name: '체육' }], teachers: [{ id: 't1', name: '김교사' }],
  rooms: [{ id: 'r1', name: '강당', capacity: 1 }],
  periods: [{ grade: 1, day: '월', period: 1, start: 540, end: 580 }],
  reservations: [{ id: 'r', roomId: 'r1', participants: [{ classId: 'c1', day: '월', period: 1, length: 1 }] }],
  lessons: [{ id: 'l', subjectId: 's1', teacherIds: ['t1'], participants: [{ classId: 'c1', day: '월', period: 1, length: 1 }] }]
};
it('creates each requested format with class, room and teacher information', () => {
  const pages = buildPrintPages(view, ['school', 'rooms', 'teachers', 'teacher', 'grade', 'class']);
  expect(pages.map(p => p.kind)).toEqual(['school', 'rooms', 'teachers', 'teacher', 'grade', 'class']);
  expect(JSON.stringify(pages)).toContain('강당');
  expect(JSON.stringify(pages)).toContain('김교사');
  expect(JSON.stringify(pages)).toContain('09:00');
  expect(pages[pages.length - 1]?.tables).toHaveLength(2);
});
it('preserves all simultaneous room bookings and filters by class', () => {
  const extra = structuredClone(view);
  extra.classes.push({ ...extra.classes[0], id: 'c2', name: '1학년 2반' });
  extra.reservations[0].participants.push({ classId: 'c2', day: '월', period: 1, length: 1 });
  const room = buildPrintPages(extra, ['rooms'])[0];
  expect(JSON.stringify(room)).toContain('1학년 1반');
  expect(JSON.stringify(room)).toContain('1학년 2반');
});
it('groups class pages without changing class order or losing entries', () => {
  const many = structuredClone(view);
  many.classes = Array.from({ length: 26 }, (_, i) => ({ ...view.classes[0], id: `c${i + 1}`, name: `1학년 ${i + 1}반` })).reverse();
  const pages = buildPrintPages(many, ['school']);
  expect(pages.map(p => p.tables.length)).toEqual([4, 4, 4, 4, 4, 4, 2]);
  expect(pages[0].tables[1].title).toBe('1학년 2반');
});
it('keeps the class timetable and six related rooms on one page', () => {
  const many = structuredClone(view);
  many.rooms = Array.from({ length: 6 }, (_, i) => ({ id: `r${i + 1}`, name: `특별실 ${i + 1}`, capacity: 1 }));
  many.reservations = many.rooms.map((r: any, i: number) => ({
    id: `res${i + 1}`, roomId: r.id, participants: [{ classId: 'c1', day: '월', period: 1, length: 1 }]
  }));
  const pages = buildPrintPages(many, ['class'], 'c1');
  expect(pages.map(page => page.tables.length)).toEqual([7]);
  expect(pages[0].tables[0].title).toBe('1학년 1반');
  expect(pages.flatMap(page => page.tables.slice(1).map(table => table.title))).toEqual(many.rooms.map((room: any) => room.name));
});
