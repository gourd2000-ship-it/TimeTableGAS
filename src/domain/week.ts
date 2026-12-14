export interface WeekCell { operating: boolean; subject?: string; specialist?: boolean; room?: string }
export function summarizeWeek(cells: WeekCell[], targets: Record<string, number>) {
  const active = cells.filter(x => x.operating); const subjects: Record<string, { assigned: number; target: number | null; remaining: number | null; excess: number | null }> = {};
  for (const name of new Set([...Object.keys(targets), ...active.flatMap(x => x.subject ? [x.subject] : [])])) {
    const assigned = active.filter(x => x.subject === name).length; const target = targets[name] ?? null;
    if (target !== null && (!Number.isInteger(target) || target < 0)) throw new Error('목표 시수가 올바르지 않습니다.');
    subjects[name] = { assigned, target, remaining: target === null ? null : Math.max(0, target - assigned), excess: target === null ? null : Math.max(0, assigned - target) };
  }
  return { operating: active.length, empty: active.filter(x => !x.subject).length, subjects };
}
