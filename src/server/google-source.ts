import { GasTransactionPort } from './gas-port';
import { buildSubjectBatch, readWorkspace, type TableData, type Value } from './source';
import type { Principal } from './policy';
import type { HomeroomState } from './homeroom';

export const sourceSheets = ['Plans', '학급', 'Periods', 'Subjects', 'Targets', 'ClassSubjects', 'Lessons', 'LessonClasses', 'Reservations', 'ReservationClasses', 'HomeroomRequests', 'Rooms'];
// `spreadsheetId` is resolved from private server settings. No caller-supplied IDs are accepted here.
export function createGoogleSheetPort(spreadsheetId: string, account: (email: string) => Principal) {
  if (!spreadsheetId.trim()) throw new Error('원본 파일 설정이 필요합니다.');
  const lock = LockService.getScriptLock(); let tables: Record<string, TableData> | undefined; let before: HomeroomState | undefined;
  return new GasTransactionPort({
    tryLock: () => lock.tryLock(10000), release: () => lock.releaseLock(), account,
    state: () => {
      const book = SpreadsheetApp.openById(spreadsheetId); const loaded: Record<string, TableData> = {};
      for (const name of sourceSheets) { const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`); loaded[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] }; }
      tables = loaded; before = readWorkspace(loaded); return before;
    },
    buildRequests: state => {
      if (!tables || !before) throw new Error('저장 전 원본을 읽어야 합니다.');
      const entry = state.requests[state.requests.length - 1];
      const request = JSON.parse(entry.payload) as { classId?: unknown };
      if (typeof request.classId !== 'string') throw new Error('학급을 확인할 수 없습니다.');
      return buildSubjectBatch(tables, before, state, request.classId);
    },
    batchUpdate: requests => {
      if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.');
      Sheets.Spreadsheets.batchUpdate({ requests: requests as GoogleAppsScript.Sheets.Schema.Request[] }, spreadsheetId);
    }
  });
}
