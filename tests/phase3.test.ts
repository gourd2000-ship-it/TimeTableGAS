import { describe, it, expect } from 'vitest';
import { createClasses, renameClass, deleteClass, copyBells, resolveSubject, validateTargets } from '../src/domain/school';
import { createReservation, createSpecialistLesson, removeReservation, exchangeCells, reservationWarnings } from '../src/domain/scheduling';
import { createFixture } from '../src/domain/fixtures';
import { planImport, parseWorkbookPaste } from '../src/domain/import';
import { validateVersion, finalizePlan, restoreDraft } from '../src/domain/finalize';
import { outputIndex, sortClasses } from '../src/domain/views';
import { inspectClass } from '../src/domain/inspection';
import { pasteSubjects } from '../src/domain/edit';

describe('Phase 3 virtual school workflow', () => {
  it('creates stable class IDs, preserves them on rename, and blocks deletion while referenced', () => {
    const classes = createClasses('plan', [{ grade: 1, count: 3 }]);
    expect(classes.map(x => x.id)).toEqual(['plan:1:1', 'plan:1:2', 'plan:1:3']);
    expect(renameClass(classes, classes[2].id, '햇살반')[2]).toMatchObject({ id: 'plan:1:3', name: '햇살반' });
    expect(() => deleteClass(classes, classes[2].id, ['plan:1:3'])).toThrow();
    expect(classes).toHaveLength(3);
  });
  it('copies valid bells only to selected grades and days and rejects missing or overlapping periods', () => {
    const bells = [{ grade: 1, day: '월', period: 1, start: 540, end: 580, consecutive: true }, { grade: 1, day: '월', period: 2, start: 590, end: 630, consecutive: false }, { grade: 3, day: '화', period: 1, start: 600, end: 640, consecutive: false }];
    const copied = copyBells(bells, 1, '월', [{ grade: 3, day: '월' }]);
    expect(copied.filter(x => x.grade === 3 && x.day === '월')).toHaveLength(2);
    expect(copied.find(x => x.grade === 3 && x.day === '화')).toEqual(bells[2]);
    expect(() => copyBells([{ ...bells[1], period: 2 }], 1, '월', [{ grade: 3, day: '월' }])).toThrow();
    expect(() => copyBells([bells[0], { ...bells[1], start: 570 }], 1, '월', [{ grade: 3, day: '월' }])).toThrow();
  });
  it('returns ambiguous abbreviation candidates and distinguishes draft from finalized target mismatch', () => {
    const subjects = [{ id: 'a', name: '사회', shortName: '사' }, { id: 'b', name: '사랑', shortName: '사' }];
    expect(resolveSubject(subjects, ' 사 ').map(x => x.id)).toEqual(['a', 'b']);
    expect(resolveSubject(subjects, '없는과목')).toEqual([]);
    expect(validateTargets([5, 4], 10, 'draft')).toBe(false);
    expect(() => validateTargets([5, 4], 10, 'final')).toThrow();
  });
  it('plans the sample import without mutation and rejects a bundle containing invalid records', () => {
    const fixture = createFixture();
    const plan = planImport({ classes: [], bells: [], targets: [] }, fixture);
    expect(plan.counts.added).toBe(66);
    expect(planImport(fixture, fixture).counts.changed).toBe(0);
    expect(planImport(fixture, fixture).counts.same).toBe(66);
    expect(() => planImport(fixture, { ...fixture, bells: [...fixture.bells, { ...fixture.bells[0], end: 1 }] })).toThrow();
    expect(fixture.classes).toHaveLength(4);
  });
  it('parses the workbook clipboard ranges into four classes and 92 operating cells', () => {
    const sample = createFixture();
    const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const text = {
      classes: '학년\t학급수\n1\t2\n3\t2',
      bells: ['학년\t요일\t교시\t시작\t종료\t다음교시연속가능', ...sample.bells.map(b => [b.grade, b.day, b.period, clock(b.start), clock(b.end), b.consecutive ? 'Y' : 'N'].join('\t'))].join('\n'),
      targets: ['학년\t과목\t주당시수', ...sample.targets.map(t => [t.grade, t.subject, t.hours].join('\t'))].join('\n')
    };
    const parsed = parseWorkbookPaste(text);
    expect(parsed.classes).toHaveLength(4); expect(parsed.bells).toHaveLength(46); expect(parsed.targets).toHaveLength(16);
    expect(parsed.classes.reduce((sum, c) => sum + parsed.bells.filter(b => b.grade === c.grade).length, 0)).toBe(92);
    expect(planImport(parsed, parsed).counts.changed).toBe(0);
    expect(() => parseWorkbookPaste({ ...text, bells: text.bells.replace('09:00', '25:00') })).toThrow();
  });
  it('reserves based on bells and blocks capacity violations in actual time', () => {
    const bells = createFixture().bells;
    const rooms = [{ id: 'gym', capacity: 1 }];
    const first = createReservation([], { id: 'r1', roomId: 'gym', participants: [{ classId: '3-1', grade: 3, day: '화', period: 5, length: 1 }] }, bells, rooms);
    expect(first[0].start).toBe(750);
    expect(() => createReservation(first, { id: 'r2', roomId: 'gym', participants: [{ classId: '1-1', grade: 1, day: '화', period: 5, length: 1 }] }, bells, rooms)).toThrow();
  });
  it('allows the same class to have simultaneous reservations in different rooms as a warning, not a blocking conflict', () => {
    const bells = createFixture().bells;
    const rooms = [{ id: 'gym', capacity: 1 }, { id: 'library', capacity: 1 }];
    const participants = [{ classId: '3-1', grade: 3, day: '화', period: 5, length: 1 }];
    const first = createReservation([], { id: 'r1', roomId: 'gym', participants }, bells, rooms);
    const combined = createReservation(first, { id: 'r2', roomId: 'library', participants }, bells, rooms);
    expect(combined).toHaveLength(2); expect(reservationWarnings(combined)).toHaveLength(1);
  });
  it('requires a linked reservation to cover each class and keeps independent specialist lessons valid', () => {
    const reservations = [{ id: 'r1', roomId: 'gym', day: '월', start: 540, end: 580, classIds: ['3-1'] }];
    const lesson = { id: 'l1', day: '월', start: 540, end: 580, classIds: ['3-1', '3-2'], teacherIds: ['t1'], subject: '체육' };
    expect(() => createSpecialistLesson([], { ...lesson, reservationId: 'r1' }, reservations)).toThrow();
    expect(createSpecialistLesson([], lesson, reservations)).toHaveLength(1);
  });
  it('preserves a room reservation when a homeroom subject is added and rejects locked paste as a whole', () => {
    const cells = [{ subject: undefined, room: '컴퓨터실', locked: false, operating: true }, { subject: '체육', locked: true, operating: true }];
    expect(pasteSubjects(cells, ['국어', ''], ['국어'])[0]).toMatchObject({ subject: '국어', room: '컴퓨터실' });
    expect(() => pasteSubjects(cells, ['국어', '국어'], ['국어'])).toThrow();
    expect(cells[0].subject).toBeUndefined();
  });
  it('removes a reservation without deleting a linked lesson or homeroom subject', () => {
    const input = { reservations: [{ id: 'r1' }], lessons: [{ id: 'l1', reservationId: 'r1' }], subjects: [{ id: 's1' }] };
    expect(() => removeReservation(input, 'r1', false)).toThrow();
    const result = removeReservation(input, 'r1', true);
    expect(result.reservations).toHaveLength(0); expect(result.lessons).toEqual([{ id: 'l1', reservationId: undefined }]);
    expect(result.subjects).toEqual([{ id: 's1' }]); expect(input.lessons[0].reservationId).toBe('r1');
  });
  it('exchanges two occupied cells only after specialist consultation', () => {
    const cells = [{ subject: '체육', specialist: true }, { subject: '국어', specialist: false }];
    expect(() => exchangeCells(cells, 0, 1, false)).toThrow();
    expect(exchangeCells(cells, 0, 1, true)).toEqual([{ subject: '국어', specialist: false }, { subject: '체육', specialist: true }]);
    expect(cells[0].subject).toBe('체육');
  });
  it('finalizes only a current passing validation and restores a new draft without changing the publication', () => {
    const state = { version: 2, data: { '3-1': '국어' }, publishedLink: 'published-v1', accounts: ['admin'] };
    expect(() => finalizePlan(state, { version: 1, status: 'passed' })).toThrow();
    expect(validateVersion(2, 1, 'passed')).toBe('expired');
    const finalized = finalizePlan(state, { version: 2, status: 'passed' });
    const restored = restoreDraft(state, finalized);
    expect(restored.publishedLink).toBe('published-v1'); expect(restored.accounts).toEqual(['admin']);
    expect(restored.version).toBe(3); expect(restored.validation).toBe('unexamined');
  });
  it('distinguishes an unexamined conflict state from a verified clean class', () => {
    const missing = inspectClass(7, [{ operating: true }], { 국어: 1 }, false, []);
    expect(missing.status).toBe('unexamined'); expect(missing.conflicts).toBeNull(); expect(missing.empty).toBe(1);
    const checked = inspectClass(7, [{ operating: true, subject: '국어' }], { 국어: 1 }, true, []);
    expect(checked.status).toBe('passed'); expect(checked.conflicts).toEqual([]);
  });
  it('builds an output index for all active targets without account fields and sorts classes numerically', () => {
    const classes = [{ id: '10', grade: 3, number: 10, active: true }, { id: '2', grade: 3, number: 2, active: true }];
    expect(sortClasses(classes).map(x => x.number)).toEqual([2, 10]);
    const tabs = outputIndex([{ id: '1-1', grade: 1, number: 1, active: true }, { id: '1-2', grade: 1, number: 2, active: true }, { id: '3-1', grade: 3, number: 1, active: true }, { id: '3-2', grade: 3, number: 2, active: true }], ['교사1', '교사2'], ['강당', '도서관', '컴퓨터실']);
    expect(tabs).toHaveLength(13); expect(JSON.stringify(tabs)).not.toContain('email');
  });
});
