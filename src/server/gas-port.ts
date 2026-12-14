import type { HomeroomState, TransactionPort } from './homeroom';
import type { Principal } from './policy';

// Wiring remains explicit: adapters supply the trusted source ID, row mapping and account reader.
export interface GasPortDependencies {
  tryLock(): boolean;
  release(): void;
  account(email: string): Principal;
  state(): HomeroomState;
  buildRequests(state: HomeroomState): object[];
  batchUpdate(requests: object[]): void;
}
export class GasTransactionPort implements TransactionPort {
  private locked = false;
  constructor(private readonly dependencies: GasPortDependencies) {}
  withLock<T>(operation: () => T): T {
    if (this.locked) throw new Error('중첩 잠금은 허용되지 않습니다.');
    if (!this.dependencies.tryLock()) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
    this.locked = true;
    try { return operation(); } finally { this.locked = false; this.dependencies.release(); }
  }
  readAccount(email: string) { if (!this.locked) throw new Error('잠금이 필요합니다.'); return this.dependencies.account(email); }
  readState() { if (!this.locked) throw new Error('잠금이 필요합니다.'); return this.dependencies.state(); }
  commit(state: HomeroomState) {
    if (!this.locked) throw new Error('잠금이 필요합니다.');
    const requests = this.dependencies.buildRequests(state);
    if (!requests.length) throw new Error('저장할 일괄 변경이 없습니다.');
    this.dependencies.batchUpdate(requests);
  }
}
