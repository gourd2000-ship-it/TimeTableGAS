import { describe, it, expect } from 'vitest';
import { overlapMinutes, resolvePeriods, roomConflicts, lessonConflicts } from '../src/domain/conflicts';
import { summarizeWeek } from '../src/domain/week';
import { pasteSubjects, EditSession } from '../src/domain/edit';
import { assertAction, requireAdministrator } from '../src/server/policy';
import { MemoryRepository, saveChanges, recoverSnapshot } from '../src/server/storage';
import { previewChanges } from '../src/domain/preview';
import { createJob, recordConversion, recordTab } from '../src/domain/output';
import { assembleLessons } from '../src/server/relationships';
import { publish } from '../src/server/publication';
import { createFixture } from '../src/domain/fixtures';
import { authorize } from '../src/server/auth';
import { makePrintRows } from '../src/domain/print';

describe('Phase 2 common rules', () => {
  it('uses half-open time ranges and rejects missing or disconnected periods', () => {
    expect(overlapMinutes({ start: 740, end: 780 }, { start: 780, end: 820 })).toBe(0);
    expect(overlapMinutes({ start: 750, end: 790 }, { start: 780, end: 820 })).toBe(10);
    const bells = [{ grade: 3, day: '화', period: 1, start: 540, end: 580, consecutive: false }];
    expect(() => resolvePeriods(bells, 3, '화', 1, 2)).toThrow();
    expect(() => resolvePeriods(bells, 3, '화', 2, 1)).toThrow();
  });
  it('reproduces the sample Tuesday fifth-period overlap', () => {
    const bells = createFixture().bells;
    expect(overlapMinutes(resolvePeriods(bells, 3, '화', 5, 1), resolvePeriods(bells, 1, '화', 5, 1))).toBe(10);
  });
  it('supports multiple roles while rejecting inactive accounts', () => {
    const accounts = [{ email: 'co@example.test', role: 'teacher' as const, roles: ['teacher', 'admin'] as ('teacher' | 'admin')[], classIds: ['A', 'B'], active: true }];
    expect(authorize('co@example.test', accounts).roles).toEqual(['teacher', 'admin']);
    expect(() => authorize('co@example.test', [{ ...accounts[0], active: false }])).toThrow();
  });
  it('assembles lessons by stable IDs and diagnoses duplicates or missing references', () => {
    const data = { lessons: [{ id: 'l1', subjectId: 's1' }], subjects: [{ id: 's1', name: '국어' }], classes: [{ id: 'c1', name: '새 이름' }], teachers: [{ id: 't1', name: '김' }], lessonClasses: [{ lessonId: 'l1', classId: 'c1' }], lessonTeachers: [{ lessonId: 'l1', teacherId: 't1' }] };
    expect(assembleLessons(data)[0].classes[0].name).toBe('새 이름');
    expect(() => assembleLessons({ ...data, classes: [] })).toThrow();
    expect(() => assembleLessons({ ...data, lessonClasses: [...data.lessonClasses, ...data.lessonClasses] })).toThrow();
  });
  it('counts distinct class occupancy only during simultaneous room use', () => {
    const reservations = [
      { id: 'a', roomId: 'gym', day: '화', start: 0, end: 20, classIds: ['A', 'B'] },
      { id: 'b', roomId: 'gym', day: '화', start: 10, end: 30, classIds: ['C'] },
      { id: 'c', roomId: 'gym', day: '화', start: 20, end: 30, classIds: ['A'] }
    ];
    expect(roomConflicts(reservations, { gym: 2 })).toEqual([{ roomId: 'gym', day: '화', start: 10, end: 20, classIds: ['A', 'B', 'C'] }]);
  });
  it('reports overlapping co-teachers and classes without a joint lesson conflicting with itself', () => {
    const lessons = [
      { id: 'L1', day: '월', start: 10, end: 50, classIds: ['A', 'B'], teacherIds: ['T1', 'T2'] },
      { id: 'L2', day: '월', start: 40, end: 80, classIds: ['C'], teacherIds: ['T2'] }
    ];
    expect(lessonConflicts(lessons)).toEqual([{ kind: 'teacher', id: 'T2', lessonIds: ['L1', 'L2'], minutes: 10 }]);
  });
  it('distinguishes unset targets from zero and counts a specialist lesson once', () => {
    const week = summarizeWeek([{ operating: true, subject: '국어' }, { operating: true, subject: '체육', specialist: true, room: '강당' }, { operating: true }, { operating: false }], { 국어: 0, 체육: 2 });
    expect(week.empty).toBe(1);
    expect(week.subjects['국어']).toEqual({ assigned: 1, target: 0, remaining: 0, excess: 1 });
    expect(week.subjects['체육']).toEqual({ assigned: 1, target: 2, remaining: 1, excess: 0 });
    expect(summarizeWeek([{ operating: true, subject: '음악' }], {}).subjects['음악'].remaining).toBeNull();
  });
  it('prints days with different last periods and treats formula-like names as text', () => {
    const rows = makePrintRows([{ day: 0, period: 1, subject: '=IMPORT("x")', room: '긴 이름의 특별실' }], [2, 1, 0, 0, 0]);
    expect(rows).toHaveLength(2);
    expect(rows[0][1]).toContain("'=IMPORT");
    expect(rows[0][1]).toContain('[예약] 긴 이름의 특별실');
    expect(rows[1][2]).toBe('—');
  });
  it('rejects the entire pasted range when a cell is locked or a subject is unknown', () => {
    const cells = [{ subject: '국어', locked: false, operating: true }, { subject: '체육', locked: true, operating: true }];
    expect(() => pasteSubjects(cells, ['수학', '국어'], ['국어', '수학'])).toThrow();
    expect(cells[0].subject).toBe('국어');
    expect(() => pasteSubjects(cells, ['없는과목', ''], ['국어', '수학'])).toThrow();
    expect(pasteSubjects(cells, ['수학', ''], ['국어', '수학'])[0].subject).toBe('수학');
  });
  it('keeps unsaved edits on save failure, permits undo, and clears dirty state only after success', () => {
    const session = new EditSession([{ subject: '국어', locked: false, operating: true }]);
    session.paste(['수학'], ['수학']);
    expect(session.dirty).toBe(true);
    session.saveFailed(); expect(session.cells[0].subject).toBe('수학');
    session.undo(); expect(session.cells[0].subject).toBe('국어'); expect(session.dirty).toBe(false);
    session.paste(['수학'], ['수학']); session.saveSucceeded(); expect(session.dirty).toBe(false);
  });
  it('separates a teacher role from admin mode and blocks the last admin removal', () => {
    const user = { active: true, roles: ['admin', 'teacher'] as ('admin' | 'teacher')[], classIds: ['A'] };
    expect(() => assertAction(user, 'homeroom', 'B', false)).toThrow();
    expect(() => assertAction(user, 'homeroom', 'A', true)).toThrow();
    expect(() => assertAction(user, 'management', 'B', false)).not.toThrow();
    expect(() => requireAdministrator([{ ...user, active: false }])).toThrow();
  });
  it('saves idempotently, detects conflicts, and permits an unrelated stale edit', () => {
    const repo = new MemoryRepository({ A: '국어', B: '수학' });
    const a = { id: 'r1', baseVersion: 0, changes: [{ key: 'A', before: '국어', after: '음악' }] };
    expect(saveChanges(repo, a).version).toBe(1);
    expect(saveChanges(repo, a).version).toBe(1);
    expect(() => saveChanges(repo, { ...a, changes: [{ key: 'A', before: '국어', after: '과학' }] })).toThrow();
    expect(() => saveChanges(repo, { id: 'r2', baseVersion: 0, changes: [{ key: 'A', before: '국어', after: '과학' }] })).toThrow();
    expect(saveChanges(repo, { id: 'r3', baseVersion: 0, changes: [{ key: 'B', before: '수학', after: '체육' }] }).version).toBe(2);
  });
  it('rejects stale edits when any declared dependency has changed', () => {
    const repo = new MemoryRepository({ A: '국어', bell: '09:00' });
    saveChanges(repo, { id: 'one', baseVersion: 0, changes: [{ key: 'bell', before: '09:00', after: '09:10' }] });
    expect(() => saveChanges(repo, { id: 'two', baseVersion: 0, changes: [{ key: 'A', before: '국어', after: '수학' }], dependencies: { bell: '09:00' } })).toThrow();
    expect(repo.cells.A).toBe('국어');
  });
  it('detects uncertain partial writes, preserves current state before recovery, and does not restore permissions', () => {
    const repo = new MemoryRepository({ A: 'a', B: 'b' }); const snapshot = repo.snapshot();
    repo.cells.A = 'partial'; repo.needsRecovery = true; repo.accounts = ['new admin'];
    const before = recoverSnapshot(repo, snapshot);
    expect(before).toEqual({ A: 'partial', B: 'b' });
    expect(repo.cells).toEqual({ A: 'a', B: 'b' });
    expect(repo.accounts).toEqual(['new admin']);
  });
  it('rejects a modified snapshot before recovery', () => {
    const repo = new MemoryRepository({ A: 'a' }); const snapshot = repo.snapshot(); snapshot.cells.A = 'tampered'; repo.needsRecovery = true;
    expect(() => recoverSnapshot(repo, snapshot)).toThrow(); expect(repo.cells.A).toBe('a');
  });
  it('previews a change without mutating the source', () => {
    const source = { A: '국어' }; const result = previewChanges(source, [{ key: 'A', before: '국어', after: '수학' }]);
    expect(result.after.A).toBe('수학'); expect(source.A).toBe('국어');
  });
  it('resumes output for the same version and records conversion failures separately', () => {
    let job = createJob('plan', 7, ['3-1', '3-2']); job = recordTab(job, '3-1', 7);
    expect(() => recordTab(job, '3-2', 8)).toThrow();
    job = recordConversion(job, 'pdf', 'too-large');
    expect(job.completed).toEqual(['3-1']); expect(job.conversions.pdf).toBe('too-large');
    expect(job.pending).toEqual(['3-2']);
  });
  it('does not switch publication when permissions or the parent folder are unsafe', async () => {
    const store = { link: 'old', published: new Map<string, string>(), parentPrivate: false, allowlisted: true, revokeOk: true };
    await expect(publish(store, 'key', 'new')).rejects.toThrow(); expect(store.link).toBe('old');
    store.parentPrivate = true; store.allowlisted = false;
    await expect(publish(store, 'key', 'new')).rejects.toThrow(); expect(store.link).toBe('old');
    store.allowlisted = true; store.revokeOk = false;
    expect((await publish(store, 'key', 'new')).status).toBe('revoke-required');
    expect((await publish(store, 'key', 'new')).file).toBe('new');
    expect(store.published.size).toBe(1);
  });
});
