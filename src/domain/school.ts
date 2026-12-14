import type { Bell } from './conflicts';
export interface SchoolClass { id: string; grade: number; number: number; name: string }
export function createClasses(planId: string, grades: { grade: number; count: number }[]): SchoolClass[] {
  if (!planId.trim() || new Set(grades.map(x => x.grade)).size !== grades.length || grades.some(x => !Number.isInteger(x.grade) || x.grade < 1 || !Number.isInteger(x.count) || x.count < 0)) throw new Error('학급 생성 정보를 확인하세요.');
  return grades.flatMap(({ grade, count }) => Array.from({ length: count }, (_, i) => ({ id: `${planId}:${grade}:${i + 1}`, grade, number: i + 1, name: `${grade}학년 ${i + 1}반` })));
}
export function renameClass(classes: SchoolClass[], id: string, name: string): SchoolClass[] {
  const trimmed = name.trim(); if (!trimmed || !classes.some(x => x.id === id)) throw new Error('학급과 표시명을 확인하세요.');
  return classes.map(x => x.id === id ? { ...x, name: trimmed } : { ...x });
}
export function deleteClass(classes: SchoolClass[], id: string, referenced: string[]): SchoolClass[] {
  if (!classes.some(x => x.id === id) || referenced.includes(id)) throw new Error('참조 중이거나 존재하지 않는 학급입니다.');
  return classes.filter(x => x.id !== id).map(x => ({ ...x }));
}
export function validateBells(bells: Bell[]) {
  if (!bells.length) throw new Error('시정이 없습니다.');
  const sorted = [...bells].sort((a, b) => a.period - b.period);
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    if (b.period !== i + 1 || !Number.isInteger(b.start) || !Number.isInteger(b.end) || b.start < 0 || b.end > 1440 || b.start >= b.end || (i && sorted[i - 1].end > b.start)) throw new Error('시정의 교시 또는 시간이 올바르지 않습니다.');
  }
}
export function copyBells(bells: Bell[], sourceGrade: number, sourceDay: string, targets: { grade: number; day: string }[]): Bell[] {
  const source = bells.filter(x => x.grade === sourceGrade && x.day === sourceDay); validateBells(source);
  const keys = targets.map(x => JSON.stringify([x.grade, x.day]));
  if (new Set(keys).size !== keys.length || targets.some(x => !Number.isInteger(x.grade) || x.grade < 1 || !x.day.trim())) throw new Error('복사 대상을 확인하세요.');
  return [...bells.filter(x => !keys.includes(JSON.stringify([x.grade, x.day]))).map(x => ({ ...x })), ...targets.flatMap(t => source.map(x => ({ ...x, ...t })))];
}
export interface Subject { id: string; name: string; shortName: string }
export function resolveSubject(subjects: Subject[], text: string): Subject[] {
  const value = text.trim(); if (!value) return [];
  return subjects.filter(s => s.name === value || s.shortName === value).map(s => ({ ...s }));
}
export function validateTargets(hours: number[], operating: number, status: 'draft' | 'final'): boolean {
  if (!Number.isInteger(operating) || operating < 0 || hours.some(x => !Number.isInteger(x) || x < 0)) throw new Error('시수가 올바르지 않습니다.');
  const equal = hours.reduce((a, b) => a + b, 0) === operating;
  if (!equal && status === 'final') throw new Error('목표 시수와 운영 칸이 다릅니다.');
  return equal;
}
