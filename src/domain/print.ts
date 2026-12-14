export interface PrintCell { day: number; period: number; subject?: string; teacher?: string; room?: string }
export function makePrintRows(cells: PrintCell[], periodsPerDay: number[] = [6, 6, 6, 6, 6]): string[][] {
  if (periodsPerDay.length !== 5 || periodsPerDay.some(n => !Number.isInteger(n) || n < 0)) throw new Error('요일별 교시 수를 확인하세요.');
  return Array.from({ length: Math.max(...periodsPerDay) }, (_, i) => [String(i + 1) + '교시', ...Array.from({ length: 5 }, (_, day) => {
    if (i >= periodsPerDay[day]) return '—';
    const cell = cells.find(x => x.day === day && x.period === i + 1);
    const value = [cell?.subject || '미배정', cell?.teacher && `[교담] ${cell.teacher}`, cell?.room && `[예약] ${cell.room}`].filter(Boolean).join('\n');
    return /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
  })]);
}
