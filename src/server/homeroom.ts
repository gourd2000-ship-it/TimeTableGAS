import { assertAction, type Principal } from './policy';

export interface Slot { day: string; period: number; subject: string | null; locked: boolean; reservation: string | null }
export interface ClassState { subjects: string[]; slots: Slot[]; rulesRevision?: string; name?: string; grade?: number; subjectNames?: Record<string, string>; targetHours?: Record<string, number> }
export interface HomeroomState {
  version: number; status: 'draft' | 'final' | 'recovery'; classes: Record<string, ClassState>;
  requests: { user: string; id: string; payload: string; version: number }[];
}
export interface SaveHomeroomRequest {
  id: string; classId: string; baseVersion: number; classRevision: string;
  changes: { day: string; period: number; before: string | null; after: string | null }[];
}
// The port must hold the same cross-execution lock for read, validation and atomic commit.
export interface TransactionPort {
  withLock<T>(operation: () => T): T;
  readAccount(email: string): Principal;
  readState(): HomeroomState;
  commit(state: HomeroomState): void;
}
function revision(value: ClassState): string {
  return JSON.stringify({ subjects: [...value.subjects].sort(), slots: [...value.slots].sort((a, b) => a.day.localeCompare(b.day) || a.period - b.period).map(x => [x.day, x.period, x.subject, x.locked, x.reservation]), rulesRevision: value.rulesRevision ?? null });
}
export function classView(state: HomeroomState, classId: string) {
  const target = state.classes[classId]; if (!target) throw new Error('학급이 없습니다.');
  return { version: state.version, status: state.status, classRevision: revision(target), slots: target.slots.map(slot => ({ ...slot })), subjects: [...target.subjects], name: target.name, grade: target.grade, subjectNames: { ...target.subjectNames }, targetHours: { ...target.targetHours } };
}
export class HomeroomService {
  constructor(private readonly port: TransactionPort) {}
  read(email: string, classId: string) {
    return this.port.withLock(() => {
      if (!email.trim()) throw new Error('계정을 확인할 수 없습니다.');
      const user = this.port.readAccount(email); if (!user.active) throw new Error('접근 권한이 없습니다.');
      return classView(this.port.readState(), classId);
    });
  }
  save(email: string, request: SaveHomeroomRequest) {
    return this.port.withLock(() => {
      if (!email.trim()) throw new Error('계정을 확인할 수 없습니다.');
      const user = this.port.readAccount(email);
      const mode = user.roles.includes('admin') ? 'management' : 'homeroom';
      assertAction(user, mode, request.classId, false);
      const state = this.port.readState();
      if (state.status !== 'draft') throw new Error('초안 상태를 확인하세요.');
      if (!request.id || request.id.length > 100 || !Number.isInteger(request.baseVersion) || request.baseVersion < 0 || request.baseVersion > state.version || !Array.isArray(request.changes) || !request.changes.length) throw new Error('저장 요청을 확인하세요.');
      const payload = JSON.stringify(request); const normalized = email.trim().toLowerCase();
      const previous = state.requests.find(x => x.user === normalized && x.id === request.id);
      if (previous) { if (previous.payload !== payload) throw new Error('이미 다른 내용으로 사용한 요청 ID입니다.'); return { version: previous.version }; }
      const target = state.classes[request.classId]; if (!target) throw new Error('학급이 없습니다.');
      if (request.classRevision !== revision(target)) throw new Error('학급 자료가 변경되었습니다. 다시 확인하세요.');
      const seen = new Set<string>();
      const nextSlots = target.slots.map(x => ({ ...x }));
      for (const change of request.changes) {
        const key = JSON.stringify([change.day, change.period]);
        const matches = nextSlots.filter(x => x.day === change.day && x.period === change.period);
        if (seen.has(key) || matches.length !== 1) throw new Error('대상 교시가 중복되었거나 없습니다.');
        seen.add(key); const slot = matches[0];
        assertAction(user, mode, request.classId, slot.locked);
        if (slot.locked) throw new Error('교담 수업은 직접 편집할 수 없습니다.');
        if (slot.subject !== change.before || (change.after !== null && (typeof change.after !== 'string' || !target.subjects.includes(change.after)))) throw new Error('이전 값 또는 과목을 확인하세요.');
        slot.subject = change.after;
      }
      const changed = request.changes.some(x => x.before !== x.after);
      const version = state.version + (changed ? 1 : 0);
      const next: HomeroomState = { ...state, version, classes: { ...state.classes, [request.classId]: { ...target, slots: nextSlots } }, requests: [...state.requests, { user: normalized, id: request.id, payload, version }] };
      this.port.commit(next);
      return { version };
    });
  }
}
