import { summarizeWeek, type WeekCell } from './week';
export function inspectClass(version: number, cells: WeekCell[], targets: Record<string, number>, timingValid: boolean, conflictDetails: string[]) {
  const summary = summarizeWeek(cells, targets);
  const mismatch = Object.values(summary.subjects).filter(x => x.target === null || x.remaining !== 0 || x.excess !== 0).length;
  const status = !timingValid ? 'unexamined' : (summary.empty || mismatch || conflictDetails.length ? 'failed' : 'passed');
  return { version, status, empty: summary.empty, mismatch, conflicts: timingValid ? [...conflictDetails] : null };
}
