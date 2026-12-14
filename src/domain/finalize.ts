export function validateVersion(current: number, checked: number, status: 'passed' | 'failed' | 'unexamined') { return current === checked ? status : 'expired' as const; }
interface Plan { version: number; data: Record<string, string>; publishedLink: string; accounts: string[] }
export function finalizePlan(plan: Plan, validation: { version: number; status: 'passed' | 'failed' | 'unexamined' }) {
  if (validateVersion(plan.version, validation.version, validation.status) !== 'passed') throw new Error('최신 검사를 통과해야 확정할 수 있습니다.');
  return { version: plan.version, data: { ...plan.data } };
}
export function restoreDraft(plan: Plan, snapshot: { version: number; data: Record<string, string> }) {
  return { ...plan, data: { ...snapshot.data }, accounts: [...plan.accounts], version: plan.version + 1, validation: 'unexamined' as const };
}
