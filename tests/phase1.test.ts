import { describe, it, expect } from 'vitest';
import { validateEnvironment } from '../src/server/config';
import { authorize } from '../src/server/auth';
import { initializeSchema, schemas } from '../src/server/setup/schema';
import { createFixture } from '../src/domain/fixtures';
import { latestOnly } from '../src/client/request';
import { makePrintRows } from '../src/domain/print';

describe('Phase 1 foundation', () => {
  it('rejects missing and overlapping environment resources', () => {
    expect(() => validateEnvironment({})).toThrow();
    expect(() => validateEnvironment({ testSource: 'same', prodSource: 'same', testFolder: 't', prodFolder: 'p' })).toThrow();
    expect(() => validateEnvironment({ testSource: 'a', prodSource: 'b', testFolder: 'same', prodFolder: 'same' })).toThrow();
    expect(() => validateEnvironment({ testSource: 'same', prodSource: ' same ', testFolder: 'c', prodFolder: 'd' })).toThrow();
    expect(() => validateEnvironment({ testSource: 'a', prodSource: 'b', testFolder: 'c', prodFolder: 'd' })).not.toThrow();
  });
  it('denies unidentified and unregistered users before data access', () => {
    const users = [{ email: 'teacher@example.test', role: 'teacher' as const, classIds: ['3-1'], active: true }];
    expect(() => authorize('', users)).toThrow();
    expect(() => authorize('unknown@example.test', users)).toThrow();
    expect(authorize('TEACHER@example.test', users).classIds).toEqual(['3-1']);
  });
  it('initializes missing sheets idempotently and rejects altered headers without losing data', () => {
    const original = { '학급': [schemas['학급'], ['c1', '3', '1', '3-1']] };
    const once = initializeSchema(original);
    expect(once['학급'][1]).toEqual(['c1', '3', '1', '3-1']);
    expect(initializeSchema(once)).toEqual(once);
    expect(Object.keys(once)[0]).toBe('00_운영현황');
    expect(() => initializeSchema({ '학급': [['unexpected']] })).toThrow();
  });
  it('reproduces the workbook sample and isolates fixtures', () => {
    const a = createFixture(); const b = createFixture();
    expect(a.classes).toHaveLength(4);
    expect(a.bells).toHaveLength(46);
    expect(a.targets).toHaveLength(16);
    expect(a.classes.reduce((sum, c) => sum + a.bells.filter(x => x.grade === c.grade).length, 0)).toBe(92);
    a.classes.pop(); expect(b.classes).toHaveLength(4);
  });
  it('ignores responses from an earlier class selection', async () => {
    const gate = latestOnly<string>(); let resolveFirst!: (value: string) => void;
    const first = gate(() => new Promise<string>(r => { resolveFirst = r; }));
    const second = gate(async () => '3-2');
    expect(await second).toBe('3-2'); resolveFirst('3-1');
    expect(await first).toBeUndefined();
  });
  it('prints specialist, reservation and unassigned states without exposing internal identifiers', () => {
    const rows = makePrintRows([{ day: 0, period: 1, subject: '체육', teacher: '김교사', room: '강당' }, { day: 1, period: 1, room: '도서관' }]);
    expect(rows[0][1]).toContain('[교담] 김교사');
    expect(rows[0][1]).toContain('[예약] 강당');
    expect(rows[0][2]).toContain('미배정\n[예약] 도서관');
    expect(rows).toHaveLength(6);
  });
});
