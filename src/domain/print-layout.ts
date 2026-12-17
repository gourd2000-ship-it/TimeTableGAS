export type PrintClass = { id: string; grade: number; number: number };

export function paginatePrintItems<T extends PrintClass>(items: T[], rows: 2 | 3, separateGrades: boolean): T[][] {
  if (rows !== 2 && rows !== 3) throw new Error('출력 행 수를 확인하세요.');
  const sorted = [...items].sort((a, b) => a.grade - b.grade || a.number - b.number);
  const pages: T[][] = [];
  for (const item of sorted) {
    let page = pages[pages.length - 1];
    if (!page || page.length === rows * 2 || (separateGrades && page[0].grade !== item.grade)) {
      page = [];
      pages.push(page);
    }
    page.push(item);
  }
  return pages;
}

export function relatedRoomIds(reservations: { roomId: string; participants: { classId: string }[] }[], classId: string): string[] {
  return [...new Set(reservations.filter(r => r.participants.some(p => p.classId === classId)).map(r => r.roomId))];
}

export function gradeGrid(count: number): [number, number] | undefined {
  if (!Number.isInteger(count) || count < 1 || count > 9) return;
  if (count === 1) return [1, 1];
  return [2, Math.ceil(count / 2)];
}

export function printLiteral(value: string): string {
  return /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
}

export function classPrintRows(slots: { day: string; period: number; subject: string | null; reservation: string | null; locked: boolean }[], subjectNames: Record<string, string>): string[][] {
  const days = ['월', '화', '수', '목', '금'];
  const cells = new Map<string, typeof slots[number]>();
  for (const slot of slots) {
    const key = JSON.stringify([slot.day, slot.period]);
    if (!days.includes(slot.day) || !Number.isInteger(slot.period) || slot.period < 1 || cells.has(key)) throw new Error('시간표 교시를 확인하세요.');
    cells.set(key, slot);
  }
  return Array.from({ length: Math.max(0, ...slots.map(slot => slot.period)) }, (_, i) => [
    `${i + 1}교시`,
    ...days.map(day => {
      const slot = cells.get(JSON.stringify([day, i + 1]));
      if (!slot) return '—';
      return [slot.subject ? subjectNames[slot.subject] ?? slot.subject : '미배정', slot.locked ? '교담' : '', slot.reservation ? `◇ ${slot.reservation}` : ''].filter(Boolean).join('\n');
    })
  ]);
}
