import { parseWorkbookPaste } from '../domain/import';
import { buildSampleSeed, sampleRows } from './seed';
import type { TableData } from './source';
import { schoolSetupView } from './school-setup';

export interface InitialImport { year: number; term: number; classes: string; bells: string; targets: string }

export function buildInitialImport(tables: Record<string, TableData>, input: InitialImport) {
  if (!input || !Number.isInteger(input.year) || input.year < 2000 || input.year > 2100 || ![1, 2].includes(input.term) || typeof input.classes !== 'string' || typeof input.bells !== 'string' || typeof input.targets !== 'string') throw new Error('학년도, 학기와 기초자료를 확인하세요.');
  const fixture = parseWorkbookPaste(input);
  const grades = new Set(fixture.classes.map(c => c.grade));
  if (!grades.size || fixture.bells.some(b => !grades.has(b.grade)) || fixture.targets.some(t => !grades.has(t.grade)) || [...grades].some(g => !fixture.bells.some(b => b.grade === g) || !fixture.targets.some(t => t.grade === g))) throw new Error('각 학년의 학급, 시정과 과목 시수를 확인하세요.');
  const rows = sampleRows(fixture);
  rows.Plans = [[`${input.year}-${input.term}`, input.year, input.term, 'draft', 0]];
  const setup = schoolSetupView(tables);
  const configured = setup.classes.map(c => [c.grade, c.number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const incoming = rows['학급'].map(row => [Number(row[1]), Number(row[2])]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!setup.complete || JSON.stringify(configured) !== JSON.stringify(incoming)) throw new Error('등록된 학급과 붙여넣은 학급이 다릅니다. 학급 설정을 확인하세요.');
  // The authorized school setup is retained; all other data must still be empty.
  const blank = { ...tables, '학급': { ...tables['학급'], rows: [tables['학급'].rows[0]] }, SchoolHomerooms: { ...tables.SchoolHomerooms, rows: [tables.SchoolHomerooms.rows[0]] } };
  const requests = buildSampleSeed(blank, fixture).filter((request: any) => request.appendCells.sheetId !== tables['학급'].sheetId);
  if (!requests.length) throw new Error('원본에 이미 자료가 있습니다. 빈 원본에서 시작하세요.');
  const plan = requests.find((request: any) => request.appendCells.sheetId === tables.Plans.sheetId) as { appendCells: { rows: { values: { userEnteredValue: object }[] }[] } };
  plan.appendCells.rows = [{ values: rows.Plans[0].map(value => ({ userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } })) }];
  return { requests, classes: fixture.classes.length, periods: fixture.bells.length, targets: fixture.targets.length };
}
