export interface OutputJob { key: string; version: number; pending: string[]; completed: string[]; conversions: Partial<Record<'pdf' | 'xlsx', 'done' | 'failed' | 'too-large'>> }
export function createJob(plan: string, version: number, targets: string[]): OutputJob {
  if (!plan || !Number.isInteger(version) || new Set(targets).size !== targets.length) throw new Error('출력 작업 설정이 올바르지 않습니다.');
  return { key: JSON.stringify([plan, version]), version, pending: [...targets], completed: [], conversions: {} };
}
export function recordTab(job: OutputJob, target: string, version: number): OutputJob {
  if (job.version !== version) throw new Error('출력 버전이 바뀌었습니다.');
  if (job.completed.includes(target)) return job;
  if (!job.pending.includes(target)) throw new Error('알 수 없는 출력 대상입니다.');
  return { ...job, pending: job.pending.filter(x => x !== target), completed: [...job.completed, target] };
}
export function recordConversion(job: OutputJob, format: 'pdf' | 'xlsx', status: 'done' | 'failed' | 'too-large'): OutputJob {
  return { ...job, conversions: { ...job.conversions, [format]: status } };
}
