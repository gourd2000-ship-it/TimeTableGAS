import { expect, it, vi } from 'vitest';
import { GasTransactionPort } from '../src/server/gas-port';
import type { HomeroomState } from '../src/server/homeroom';
import { buildHomeroomBatch } from '../src/server/sheet-batch';
const state: HomeroomState = { version: 0, status: 'draft', classes: {}, requests: [] };
it('releases the script lock even if the operation fails', () => {
  const release = vi.fn();
  const port = new GasTransactionPort({ tryLock: () => true, release, account: () => ({ active: true, roles: [], classIds: [] }), state: () => state, buildRequests: () => [], batchUpdate: () => {} });
  expect(() => port.withLock(() => { throw new Error('failure'); })).toThrow();
  expect(release).toHaveBeenCalledOnce();
});
it('constructs a single batch for class data, version and the request ledger using literal strings', () => {
  const before: HomeroomState = { version: 2, status: 'draft', classes: { A: { subjects: ['=국어'], slots: [{ day: '월', period: 1, subject: null, locked: false, reservation: null }] } }, requests: [] };
  const after: HomeroomState = { ...before, version: 3, classes: { A: { ...before.classes.A, slots: [{ ...before.classes.A.slots[0], subject: '=국어' }] } }, requests: [{ user: 't@example.test', id: 'r1', payload: '{}', version: 3 }] };
  const requests = buildHomeroomBatch(before, after, 'A', { classSheet: 10, classRow: 5, planSheet: 11, planRow: 1, requestSheet: 12 });
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests)).toContain('stringValue');
  expect(JSON.stringify(requests)).not.toContain('formulaValue');
  expect(() => buildHomeroomBatch(before, { ...after, version: 4 }, 'A', { classSheet: 10, classRow: 5, planSheet: 11, planRow: 1, requestSheet: 12 })).toThrow();
});
it('does not execute the operation when the lock cannot be acquired', () => {
  const release = vi.fn(); const work = vi.fn();
  const port = new GasTransactionPort({ tryLock: () => false, release, account: () => ({ active: true, roles: [], classIds: [] }), state: () => state, buildRequests: () => [], batchUpdate: () => {} });
  expect(() => port.withLock(work)).toThrow(); expect(work).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
});
it('sends all prepared mutations as one batch and never commits outside the lock', () => {
  const batchUpdate = vi.fn(); const mutations = [{ updateCells: { rows: [] } }, { appendCells: { rows: [] } }];
  const port = new GasTransactionPort({ tryLock: () => true, release: () => {}, account: () => ({ active: true, roles: [], classIds: [] }), state: () => state, buildRequests: () => mutations, batchUpdate });
  expect(() => port.commit(state)).toThrow();
  port.withLock(() => port.commit(state));
  expect(batchUpdate).toHaveBeenCalledTimes(1); expect(batchUpdate).toHaveBeenCalledWith(mutations);
});
