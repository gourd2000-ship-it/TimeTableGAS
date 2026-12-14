import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWorkspace, buildSubjectBatch, type TableData } from '../src/server/source';
import { createGoogleSheetPort } from '../src/server/google-source';
import { HomeroomService } from '../src/server/homeroom';
import { getBootstrap, getTimetable, getSheetHomeroom, saveSheetHomeroom } from '../src/server/index';

const tables: Record<string, TableData> = {
  Plans: { sheetId: 1, rows: [['planId', 'year', 'term', 'status', 'version'], ['p1', 2027, 1, 'draft', 3]] },
  '학급': { sheetId: 2, rows: [['classId', 'grade', 'number', 'name'], ['c1', 3, 1, '3학년 1반']] },
  Periods: { sheetId: 3, rows: [['grade', 'day', 'period', 'start', 'end', 'consecutive'], [3, '월', 1, 540, 580, true], [3, '월', 2, 590, 630, false]] },
  Subjects: { sheetId: 4, rows: [['subjectId', 'name', 'shortName'], ['s1', '국어', '국'], ['s2', '체육', '체']] },
  Targets: { sheetId: 5, rows: [['grade', 'subjectId', 'hours'], [3, 's1', 2], [3, 's2', 1]] },
  ClassSubjects: { sheetId: 6, rows: [['classId', 'day', 'period', 'subjectId'], ['c1', '월', 1, 's1']] },
  Lessons: { sheetId: 7, rows: [['lessonId', 'subjectId', 'reservationId'], ['l1', 's2', '']] },
  LessonClasses: { sheetId: 8, rows: [['lessonId', 'classId', 'day', 'period', 'length'], ['l1', 'c1', '월', 2, 1]] },
  HomeroomRequests: { sheetId: 9, rows: [['email', 'requestId', 'payload', 'version']] },
  Reservations: { sheetId: 10, rows: [['reservationId', 'roomId']] },
  ReservationClasses: { sheetId: 11, rows: [['reservationId', 'classId', 'day', 'period', 'length']] }
};

describe('Google Sheets source mapping', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('assembles class data from IDs and detects specialist cells', () => {
    const workspace = readWorkspace(tables);
    expect(workspace.version).toBe(3);
    expect(workspace.classes.c1).toMatchObject({ name: '3학년 1반', grade: 3, subjectNames: { s1: '국어', s2: '체육' }, targetHours: { s1: 2, s2: 1 } });
    expect(workspace.classes.c1.slots).toEqual([{ day: '월', period: 1, subject: 's1', locked: false, reservation: null }, { day: '월', period: 2, subject: 's2', locked: true, reservation: null }]);
    expect(workspace.classes.c1.subjects).toEqual(['s1', 's2']);
  });
  it('fails closed when a row has an unknown subject or duplicate slot', () => {
    const broken = structuredClone(tables); broken.ClassSubjects.rows.push(['c1', '월', 1, 's2']);
    expect(() => readWorkspace(broken)).toThrow();
    const unknown = structuredClone(tables); unknown.ClassSubjects.rows[1][3] = 'unknown';
    expect(() => readWorkspace(unknown)).toThrow();
  });
  it('writes a cell, version and request record in one batch and prevents locked changes', () => {
    const before = readWorkspace(tables); const after = structuredClone(before);
    after.classes.c1.slots[0].subject = 's2'; after.version = 4;
    after.requests.push({ user: 'teacher@example.test', id: 'r1', payload: '{}', version: 4 });
    const batch = buildSubjectBatch(tables, before, after, 'c1');
    expect(batch.length).toBe(3); expect(JSON.stringify(batch)).toContain('appendCells');
    expect(JSON.stringify(batch)).toContain('"sheetId":6'); expect(JSON.stringify(batch)).toContain('"sheetId":9');
    after.classes.c1.slots[1].subject = 's1'; expect(() => buildSubjectBatch(tables, before, after, 'c1')).toThrow();
  });
  it('updates the actual plan row even if earlier rows are empty', () => {
    const sparse = structuredClone(tables); sparse.Plans.rows.splice(1, 0, ['', '', '', '', '']);
    const before = readWorkspace(sparse), after = structuredClone(before);
    after.classes.c1.slots[0].subject = 's2'; after.version++;
    after.requests.push({ user: 'teacher@example.test', id: 'r1', payload: '{}', version: after.version });
    const batch = buildSubjectBatch(sparse, before, after, 'c1');
    expect(JSON.stringify(batch)).toContain('"sheetId":1,"rowIndex":2');
  });
  it('loads the trusted spreadsheet under a script lock and sends one atomic batch', () => {
    const release = vi.fn(), batchUpdate = vi.fn();
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: release }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => ({ getSheetByName: (name: string) => ({ getSheetId: () => tables[name].sheetId, getDataRange: () => ({ getValues: () => structuredClone(tables[name].rows) }) }) }) });
    vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    const service = new HomeroomService(createGoogleSheetPort('test-file', () => ({ active: true, roles: ['teacher'], classIds: ['c1'] })));
    const view = service.read('t@example.test', 'c1');
    service.save('t@example.test', { id: 'req', classId: 'c1', baseVersion: view.version, classRevision: view.classRevision, changes: [{ day: '월', period: 1, before: 's1', after: 's2' }] });
    expect(batchUpdate).toHaveBeenCalledTimes(1); expect(batchUpdate.mock.calls[0][1]).toBe('test-file');
    expect(batchUpdate.mock.calls[0][0].requests).toHaveLength(3); expect(release).toHaveBeenCalledTimes(2);
  });
  it('exposes the test write path only to the authenticated class teacher', () => {
    const batchUpdate = vi.fn();
    const settings: Record<string, string> = { DATA_MODE: 'sheet', TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: ['c1'], active: true }]) };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => ({ getSheetByName: (name: string) => ({ getSheetId: () => tables[name].sheetId, getDataRange: () => ({ getValues: () => structuredClone(tables[name].rows) }) }) }) });
    vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    const bootstrap = getBootstrap(); expect(bootstrap.ok).toBe(true);
    if (!bootstrap.ok) throw new Error('expected bootstrap');
    expect(bootstrap.data.classes[0]).toMatchObject({ id: 'c1', name: '3학년 1반' });
    const timetable = getTimetable('c1'); expect(timetable.ok).toBe(true);
    if (!timetable.ok) throw new Error('expected timetable');
    expect(timetable.data).toMatchObject({ editable: true, version: 3 });
    const view = getSheetHomeroom('c1'); expect(view.ok).toBe(true);
    if (!view.ok) throw new Error('expected successful read');
    const request = { id: 'r1', classId: 'c1', baseVersion: view.data.version, classRevision: view.data.classRevision, changes: [{ day: '월', period: 1, before: 's1', after: 's2' }] };
    expect(saveSheetHomeroom(request).ok).toBe(true); expect(batchUpdate).toHaveBeenCalledTimes(1);
    settings.ACCOUNTS_JSON = JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: [], active: true }]);
    expect(saveSheetHomeroom({ ...request, id: 'r2' }).ok).toBe(false); expect(batchUpdate).toHaveBeenCalledTimes(1);
  });
});
