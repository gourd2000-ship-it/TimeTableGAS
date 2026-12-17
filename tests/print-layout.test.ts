import { describe, expect, it } from 'vitest';
import { paginatePrintItems, relatedRoomIds, gradeGrid, printLiteral, classPrintRows } from '../src/domain/print-layout';

describe('print layout', () => {
  it('keeps school classes in numerical order and places four on each page', () => {
    const classes = Array.from({ length: 26 }, (_, i) => ({ id: String(i + 1), grade: 1, number: i + 1 })).reverse();
    const pages = paginatePrintItems(classes, 2, false);
    expect(pages.map(page => page.length)).toEqual([4, 4, 4, 4, 4, 4, 2]);
    expect(pages.flat().map(item => item.number)).toEqual(Array.from({ length: 26 }, (_, i) => i + 1));
  });
  it('starts a new page when the grade changes if selected', () => {
    const items = [{ id: 'a', grade: 1, number: 1 }, { id: 'b', grade: 2, number: 1 }];
    expect(paginatePrintItems(items, 2, true)).toHaveLength(2);
  });
  it('deduplicates rooms used by the selected class', () => {
    const reservations = [
      { roomId: 'r1', participants: [{ classId: 'c1' }] },
      { roomId: 'r1', participants: [{ classId: 'c1' }] },
      { roomId: 'r2', participants: [{ classId: 'c2' }] }
    ];
    expect(relatedRoomIds(reservations, 'c1')).toEqual(['r1']);
  });
  it('chooses at most two columns for grade layouts', () => {
    expect(Array.from({ length: 9 }, (_, i) => gradeGrid(i + 1))).toEqual([
      [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5]
    ]);
    expect(gradeGrid(10)).toBeUndefined();
  });
  it('prevents spreadsheet formulas while retaining ordinary names', () => {
    expect(printLiteral('=IMPORTXML("x")')).toBe("'=IMPORTXML(\"x\")");
    expect(printLiteral('  +1')).toBe("'  +1");
    expect(printLiteral('3학년 1반')).toBe('3학년 1반');
  });
  it('distinguishes a room reservation without a subject from a non-operating period', () => {
    const rows = classPrintRows([
      { day: '월', period: 1, subject: null, reservation: '과학실', locked: false },
      { day: '화', period: 1, subject: 's1', reservation: null, locked: true }
    ], { s1: '영어' });
    expect(rows).toEqual([['1교시', '미배정\n◇ 과학실', '영어\n교담', '—', '—', '—']]);
  });
  it('rejects duplicate slots rather than silently omitting data', () => {
    const slot = { day: '월', period: 1, subject: null, reservation: null, locked: false };
    expect(() => classPrintRows([slot, slot], {})).toThrow();
  });
});
