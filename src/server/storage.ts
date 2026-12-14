import { previewChanges, type Change } from '../domain/preview';
export interface SaveRequest { id: string; baseVersion: number; changes: Change[]; dependencies?: Record<string, string> }
export interface Snapshot { cells: Record<string, string>; check: string }
export class MemoryRepository {
  cells: Record<string, string>; version = 0; needsRecovery = false; accounts: string[] = [];
  requests: Record<string, { payload: string; version: number }> = {};
  constructor(cells: Record<string, string>) { this.cells = { ...cells }; }
  snapshot(): Snapshot { const cells = { ...this.cells }; return { cells, check: JSON.stringify(cells) }; }
}
// Local prototype only: real Sheets storage must add locking, permission rechecks and atomic batchUpdate.
export function saveChanges(repo: MemoryRepository, request: SaveRequest) {
  if (repo.needsRecovery) throw new Error('복구가 필요합니다.');
  if (!request.id || !Number.isInteger(request.baseVersion) || request.baseVersion < 0 || request.baseVersion > repo.version) throw new Error('요청 정보가 올바르지 않습니다.');
  const payload = JSON.stringify(request); const existing = repo.requests[request.id];
  if (existing) { if (existing.payload !== payload) throw new Error('요청 ID가 다른 내용으로 사용되었습니다.'); return { version: existing.version }; }
  for (const [key, value] of Object.entries(request.dependencies ?? {})) if (repo.cells[key] !== value) throw new Error('변경에 필요한 최신 정보가 바뀌었습니다.');
  const preview = previewChanges(repo.cells, request.changes);
  if (request.changes.some(c => c.before !== c.after)) { repo.cells = preview.after; repo.version++; }
  repo.requests[request.id] = { payload, version: repo.version };
  return { version: repo.version };
}
export function recoverSnapshot(repo: MemoryRepository, snapshot: Snapshot) {
  if (!repo.needsRecovery || JSON.stringify(snapshot.cells) !== snapshot.check) throw new Error('보관본 검증 또는 복구 상태를 확인하세요.');
  const before = { ...repo.cells }; repo.cells = { ...snapshot.cells }; repo.version++; repo.needsRecovery = false; return before;
}
