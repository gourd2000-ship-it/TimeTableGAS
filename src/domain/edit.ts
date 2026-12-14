export interface EditableCell { subject?: string; locked: boolean; operating: boolean }
export function pasteSubjects(cells: EditableCell[], input: string[], allowed: string[]): EditableCell[] {
  if (input.length > cells.length) throw new Error('붙여넣기 범위를 벗어났습니다.');
  const result = cells.map(c => ({ ...c }));
  input.forEach((value, index) => {
    const subject = value.trim(); if (!subject) return;
    if (!result[index].operating || result[index].locked) throw new Error(`${index + 1}번째 칸은 편집할 수 없습니다.`);
    if (!allowed.includes(subject)) throw new Error(`${index + 1}번째 칸의 과목을 확인하세요.`);
    result[index].subject = subject;
  });
  return result;
}
export class EditSession {
  private baseline: EditableCell[];
  private history: EditableCell[][] = [];
  cells: EditableCell[];
  constructor(cells: EditableCell[]) { this.cells = cells.map(x => ({ ...x })); this.baseline = cells.map(x => ({ ...x })); }
  get dirty() { return JSON.stringify(this.cells) !== JSON.stringify(this.baseline); }
  paste(input: string[], allowed: string[]) { const next = pasteSubjects(this.cells, input, allowed); this.history.push(this.cells.map(x => ({ ...x }))); this.cells = next; }
  undo() { const previous = this.history.pop(); if (previous) this.cells = previous; }
  saveFailed() { /* Keep the current input and undo history. */ }
  saveSucceeded() { this.baseline = this.cells.map(x => ({ ...x })); this.history = []; }
}
