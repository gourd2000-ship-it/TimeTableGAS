import { schemas } from './setup/schema';
import type { TableData, Value } from './source';
import { scheduleView } from './schedule-write';

type Tables = Record<string, TableData>;
type Request = GoogleAppsScript.Sheets.Schema.Request;
const required = ['Plans', '학급', 'Periods', 'Subjects', 'Targets', 'ClassSubjects', 'Lessons', 'LessonClasses',
  'LessonTeachers', 'Rooms', 'Teachers', 'Reservations', 'ReservationClasses', 'HomeroomRequests'];
const optional = ['SchoolHomerooms', 'GradeSettings', 'SpecialistCards', 'SpecialistAssignments', 'SpecialistCardRules', 'LunchPeriods'];

function readRanges(source: string, names: string[]) {
  if (typeof Sheets === 'undefined' || !Sheets?.Spreadsheets.Values?.batchGet) return;
  const ranges = Sheets.Spreadsheets.Values.batchGet(source, {
    ranges: names.map(name => `'${name}'`), majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE'
  }).valueRanges;
  if (!ranges || ranges.length !== names.length) throw new Error('시트 조회 결과가 누락되었습니다.');
  return ranges.map(({ values = [] }, i) => {
    // Values.batchGet omits trailing blanks. Keep physical row indexes for updates and deletes.
    const width = schemas[names[i]].length;
    return values.map(row => {
      if (row.length > width) throw new Error('시트 열 구성을 확인하세요.');
      return Array.from({ length: width }, (_, column) => row[column] ?? '') as Value[];
    });
  });
}

export function readScheduleTables(source: string, book: GoogleAppsScript.Spreadsheet.Spreadsheet) {
  return readTables(source, book, required, optional);
}

export function readTables(source: string, book: GoogleAppsScript.Spreadsheet.Spreadsheet, required: string[], optional: string[]) {
  const sheets = [...required, ...optional].flatMap(name => {
    const sheet = book.getSheetByName(name);
    if (!sheet && required.includes(name)) throw new Error(`${name} 탭이 없습니다.`);
    return sheet ? [{ name, sheet }] : [];
  });
  let ranges: Value[][][] | undefined;
  try {
    ranges = readRanges(source, sheets.map(s => s.name));
  } catch {
    // Keep the original read path available on a failed batch read. Never retry a write here.
    console.warn('시간표 일괄 조회 실패. 개별 시트로 다시 조회합니다.');
  }
  const tables: Tables = {};
  sheets.forEach(({ name, sheet }, i) => {
    tables[name] = { sheetId: sheet.getSheetId(), rows: ranges?.[i] ?? sheet.getDataRange().getValues() as Value[][] };
  });
  return tables;
}

// Called only after a successful commit, under the same script lock. Nothing survives this request.
export function savedSchedule(source: string, tables: Tables, requests: Request[], version: number) {
  try {
    if (requests.length) {
      const byId = new Map(Object.entries(tables).map(([name, table]) => [table.sheetId, name]));
      const changed = new Set(['Plans']);
      for (const request of requests) {
        const id = request.appendCells?.sheetId ?? request.updateCells?.start?.sheetId ?? request.deleteDimension?.range?.sheetId;
        const name = id == null ? undefined : byId.get(id);
        if (!name) return;
        // Request history is only used for deduplication on the next write.
        if (name !== 'HomeroomRequests') changed.add(name);
      }
      const names = [...changed];
      const rows = readRanges(source, names);
      if (!rows) return;
      names.forEach((name, i) => { tables[name] = { ...tables[name], rows: rows[i] }; });
    }
    const view = scheduleView(tables);
    if (view.version === version && view.status === 'draft') return { ...view, editable: true };
  } catch {
    console.warn('저장 후 확인 실패. 화면에서 최신 자료를 다시 조회합니다.');
  }
}
