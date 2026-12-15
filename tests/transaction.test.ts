import { describe, it, expect } from 'vitest';
import { HomeroomService, type HomeroomState, type TransactionPort } from '../src/server/homeroom';
import type { Principal } from '../src/server/policy';

function setup() {
  let state: HomeroomState = { version: 0, status: 'draft', classes: {
    A: { subjects: ['국어', '수학'], slots: [{ day: '월', period: 1, subject: '국어', locked: false, reservation: '도서관' }, { day: '월', period: 2, subject: null, locked: true, reservation: null }] },
    B: { subjects: ['국어', '수학'], slots: [{ day: '월', period: 1, subject: '국어', locked: false, reservation: null }] }
  }, requests: [] };
  let account: Principal = { active: true, roles: ['teacher'], classIds: ['A'] };
  let loseResponse = false;
  const port: TransactionPort = {
    withLock: fn => fn(), readAccount: () => structuredClone(account), readState: () => structuredClone(state),
    commit: next => { state = structuredClone(next); if (loseResponse) { loseResponse = false; throw new Error('network lost'); } }
  };
  const service = new HomeroomService(port);
  return { service, state: () => state, setAccount: (x: Principal) => { account = x; }, loseNextResponse: () => { loseResponse = true; } };
}
describe('homeroom transaction boundary', () => {
  it('allows an administrator to edit another class while protecting locked lessons', () => {
    const { service, state, setAccount } = setup();
    setAccount({ active: true, roles: ['admin'], classIds: [] });
    const b = service.read('admin@example.test', 'B');
    const saved = service.save('admin@example.test', { id: 'admin-1', classId: 'B', baseVersion: b.version, classRevision: b.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }] });
    expect(saved.version).toBe(1);
    expect(service.read('admin@example.test', 'B').slots[0].subject).toBe('수학');
    const a = service.read('admin@example.test', 'A');
    expect(() => service.save('admin@example.test', { id: 'admin-2', classId: 'A', baseVersion: a.version, classRevision: a.classRevision, changes: [{ day: '월', period: 2, before: null, after: '국어' }] })).toThrow();
    expect(state().requests).toHaveLength(1);
  });
  it('saves allowed changes atomically, retaining reservations and recording a request', () => {
    const { service, state } = setup(); const view = service.read('teacher@example.test', 'A');
    const result = service.save('teacher@example.test', { id: 'r1', classId: 'A', baseVersion: view.version, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }] });
    expect(result.version).toBe(1); expect(state().classes.A.slots[0]).toMatchObject({ subject: '수학', reservation: '도서관' }); expect(state().requests).toHaveLength(1);
  });
  it('rejects edits of other classes, locked cells, unknown subjects and revoked accounts without modifying anything', () => {
    const { service, state, setAccount } = setup(); const view = service.read('teacher@example.test', 'A');
    const request = { id: 'r1', classId: 'A', baseVersion: 0, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }] };
    expect(() => service.save('teacher@example.test', { ...request, classId: 'B' })).toThrow();
    expect(() => service.save('teacher@example.test', { ...request, changes: [{ day: '월', period: 2, before: null, after: '수학' }] })).toThrow();
    expect(() => service.save('teacher@example.test', { ...request, changes: [{ ...request.changes[0], after: '없는과목' }] })).toThrow();
    setAccount({ active: false, roles: ['teacher'], classIds: ['A'] }); expect(() => service.save('teacher@example.test', request)).toThrow();
    expect(state().version).toBe(0); expect(state().requests).toHaveLength(0);
  });
  it('survives a lost success response and refuses request ID reuse for a different payload', () => {
    const { service, loseNextResponse, state } = setup(); const view = service.read('teacher@example.test', 'A');
    const request = { id: 'r1', classId: 'A', baseVersion: view.version, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }] };
    loseNextResponse(); expect(() => service.save('teacher@example.test', request)).toThrow();
    expect(service.save('teacher@example.test', request).version).toBe(1);
    expect(() => service.save('teacher@example.test', { ...request, changes: [{ ...request.changes[0], after: null }] })).toThrow();
    expect(state().version).toBe(1);
  });
  it('allows an unrelated class change but rejects any change to the target class dependencies', () => {
    const { service, state } = setup(); const before = service.read('teacher@example.test', 'A');
    state().version++; state().classes.B.slots[0].subject = '수학';
    const result = service.save('teacher@example.test', { id: 'r1', classId: 'A', baseVersion: before.version, classRevision: before.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }] });
    expect(result.version).toBe(2);
    const latest = service.read('teacher@example.test', 'A'); state().classes.A.slots[0].locked = true; state().version++;
    expect(() => service.save('teacher@example.test', { id: 'r2', classId: 'A', baseVersion: latest.version, classRevision: latest.classRevision, changes: [{ day: '월', period: 1, before: '수학', after: null }] })).toThrow();
  });
  it('rejects a mixed batch without applying its valid cells', () => {
    const { service, state } = setup(); const view = service.read('teacher@example.test', 'A');
    expect(() => service.save('teacher@example.test', { id: 'r1', classId: 'A', baseVersion: 0, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '수학' }, { day: '월', period: 2, before: null, after: '국어' }] })).toThrow();
    expect(state().classes.A.slots[0].subject).toBe('국어'); expect(state().requests).toHaveLength(0);
  });
  it('records an unchanged request without increasing the version', () => {
    const { service, state } = setup(); const view = service.read('teacher@example.test', 'A');
    const request = { id: 'r1', classId: 'A', baseVersion: 0, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: '국어', after: '국어' }] };
    expect(service.save('teacher@example.test', request).version).toBe(0); expect(state().requests).toHaveLength(1);
    expect(service.save('teacher@example.test', request).version).toBe(0);
  });
  it('rejects an unidentified user even when the account provider is misconfigured', () => {
    const { service } = setup(); expect(() => service.read(' ', 'A')).toThrow();
  });
});
