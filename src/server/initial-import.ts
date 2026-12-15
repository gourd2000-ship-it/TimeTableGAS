import { parseWorkbookPaste } from '../domain/import';
import { buildSampleSeed, sampleRows } from './seed';
import type { TableData } from './source';

export interface InitialImport { year: number; term: number; classes: string; bells: string; targets: string }

export function buildInitialImport(tables: Record<string, TableData>, input: InitialImport) {
  if (!input || !Number.isInteger(input.year) || input.year < 2000 || input.year > 2100 || ![1, 2].includes(input.term) || typeof input.classes !== 'string' || typeof input.bells !== 'string' || typeof input.targets !== 'string') throw new Error('학년도, 학기와 기초자료를 확인하세요.');
  const fixture = parseWorkbookPaste(input);
  const grades = new Set(fixture.classes.map(c => c.grade));
  if (!grades.size || fixture.bells.some(b => !grades.has(b.grade)) || fixture.targets.some(t => !grades.has(t.grade)) || [...grades].some(g => !fixture.bells.some(b => b.grade === g) || !fixture.targets.some(t => t.grade === g))) throw new Error('각 학년의 학급, 시정과 과목 시수를 확인하세요.');
  const rows = sampleRows(fixture);
  rows.Plans = [[`${input.year}-${input.term}`, input.year, input.term, 'draft', 0]];
  // Reuse the empty-workbook and schema guards, then replace only the plan row.
  const requests = buildSampleSeed(tables, fixture);
  if (!requests.length) throw new Error('원본에 이미 자료가 있습니다. 빈 원본에서 시작하세요.');
  const plan = requests.find((request: any) => request.appendCells.sheetId === tables.Plans.sheetId) as { appendCells: { rows: { values: { userEnteredValue: object }[] }[] } };
  plan.appendCells.rows = [{ values: rows.Plans[0].map(value => ({ userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } })) }];
  return { requests, classes: fixture.classes.length, periods: fixture.bells.length, targets: fixture.targets.length };
}
