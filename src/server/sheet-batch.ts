import type { HomeroomState } from './homeroom';

// Coordinates must come from a validated server-side schema lookup, never from a client request.
export interface BatchLocations { classSheet: number; classRow: number; planSheet: number; planRow: number; requestSheet: number }
function literal(value: string | number) {
  if (typeof value === 'string' && value.length > 45000) throw new Error('시트 셀 크기 제한을 초과합니다.');
  return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } };
}
export function buildHomeroomBatch(before: HomeroomState, after: HomeroomState, classId: string, location: BatchLocations): object[] {
  if (Object.values(location).some(x => !Number.isInteger(x) || x < 0) || new Set([location.classSheet, location.planSheet, location.requestSheet]).size !== 3) throw new Error('시트 위치가 올바르지 않습니다.');
  if (before.status !== 'draft' || after.status !== before.status || !before.classes[classId] || !after.classes[classId]) throw new Error('저장할 초안이나 학급이 없습니다.');
  const keys = Object.keys(before.classes).sort();
  if (JSON.stringify(keys) !== JSON.stringify(Object.keys(after.classes).sort()) || keys.some(key => key !== classId && JSON.stringify(before.classes[key]) !== JSON.stringify(after.classes[key]))) throw new Error('다른 학급 자료가 변경되었습니다.');
  const changed = JSON.stringify(before.classes[classId]) !== JSON.stringify(after.classes[classId]);
  if (after.version !== before.version + Number(changed) || after.requests.length !== before.requests.length + 1 || JSON.stringify(after.requests.slice(0, -1)) !== JSON.stringify(before.requests)) throw new Error('버전 또는 요청 기록이 일치하지 않습니다.');
  const entry = after.requests[after.requests.length - 1];
  if (!entry.user || !entry.id || entry.version !== after.version) throw new Error('요청 기록이 올바르지 않습니다.');
  return [
    { updateCells: { start: { sheetId: location.classSheet, rowIndex: location.classRow, columnIndex: 1 }, rows: [{ values: [literal(JSON.stringify(after.classes[classId]))] }], fields: 'userEnteredValue' } },
    { updateCells: { start: { sheetId: location.planSheet, rowIndex: location.planRow, columnIndex: 0 }, rows: [{ values: [literal(after.version)] }], fields: 'userEnteredValue' } },
    { appendCells: { sheetId: location.requestSheet, rows: [{ values: [literal(entry.user), literal(entry.id), literal(entry.payload), literal(entry.version)] }], fields: 'userEnteredValue' } }
  ];
}
