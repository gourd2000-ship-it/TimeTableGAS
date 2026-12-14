export interface ViewClass { id: string; grade: number; number: number; active: boolean }
export function sortClasses<T extends ViewClass>(classes: T[]): T[] { return [...classes].sort((a, b) => a.grade - b.grade || a.number - b.number); }
export function outputIndex(classes: ViewClass[], teachers: string[], rooms: string[]) {
  const active = sortClasses(classes.filter(x => x.active)); const grades = [...new Set(active.map(x => x.grade))];
  return [{ kind: 'index', name: '00_목차' }, { kind: 'school', name: '01_전교' }, ...grades.map(x => ({ kind: 'grade', name: `학년_${x}` })), ...active.map(x => ({ kind: 'class', name: `학급_${x.grade}-${x.number}` })), ...[...teachers].sort().map(x => ({ kind: 'teacher', name: `교담_${x}` })), ...[...rooms].sort().map(x => ({ kind: 'room', name: `특별실_${x}` }))];
}
