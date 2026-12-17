import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWorkspace, buildSubjectBatch, type TableData } from '../src/server/source';
import { createGoogleSheetPort } from '../src/server/google-source';
import { HomeroomService } from '../src/server/homeroom';
import { getBootstrap, getTimetable, getSheetHomeroom, saveSheetHomeroom, importInitialData, saveScheduleEntry, getScheduleData } from '../src/server/index';
import { schemas } from '../src/server/setup/schema';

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
  ,Rooms: { sheetId: 12, rows: [['roomId', 'name', 'capacity']] }
};

describe('Google Sheets source mapping', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('requires an administrator inside the lock before importing and releases the lock', () => {
    const release = vi.fn(), batchUpdate = vi.fn();
    const settings: Record<string, string> = { TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 't@example.test', role: 'teacher', classIds: ['3-1'], active: true }]) };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 't@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: release }) });
    vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    const allTables: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [headers] }]));
    allTables['학급'].rows.push(['3-1', 3, 1, '3학년 1반']); allTables.SchoolHomerooms.rows.push(['3-1', '김교사', 't@example.test']);
    vi.stubGlobal('SpreadsheetApp', { openById: () => ({ getSheetByName: (name: string) => ({ getLastRow: () => allTables[name].rows.length, getSheetId: () => allTables[name].sheetId, getDataRange: () => ({ getValues: () => allTables[name].rows }) }) }) });
    const input = { year: 2028, term: 1, classes: '학년\t학급수\n3\t1', bells: '학년\t요일\t교시\t시작\t종료\t다음교시연속가능\n3\t월\t1\t09:00\t09:40\tY', targets: '학년\t과목\t주당시수\n3\t국어\t1' };
    expect(() => importInitialData(input)).toThrow('담당자 권한');
    expect(batchUpdate).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledTimes(1);
    settings.ACCOUNTS_JSON = JSON.stringify([{ email: 't@example.test', role: 'admin', classIds: [], active: true }]);
    expect(importInitialData(input)).toEqual({ classes: 1, periods: 1, targets: 1 });
    expect(batchUpdate).toHaveBeenCalledTimes(1); expect(release).toHaveBeenCalledTimes(2);
  });
  it('denies schedule writes to a non-administrator before accessing the sheet', () => {
    const release = vi.fn(), openById = vi.fn();
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 't@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => key === 'ACCOUNTS_JSON' ? JSON.stringify([{ email: 't@example.test', role: 'teacher', classIds: ['3-1'], active: true }]) : key === 'DATA_MODE' ? 'fixture' : 'true' }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: release }) });
    vi.stubGlobal('SpreadsheetApp', { openById });
    expect(() => saveScheduleEntry({ id: 'r', baseVersion: 0, kind: 'room', name: '강당', capacity: 1 })).toThrow('담당자 권한');
    expect(openById).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledOnce();
  });
  it('adds the grade settings sheet on first save to an existing workbook', () => {
    const bookTables: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [[...headers]] }]));
    delete bookTables.GradeSettings;
    bookTables.Plans.rows.push(['p1', 2027, 1, 'draft', 0]); bookTables['학급'].rows.push(['c1', 3, 1, '3학년 1반']);
    bookTables.SchoolHomerooms.rows.push(['c1', '김교사', 'teacher@example.test']);
    bookTables.Periods.rows.push([3, '월', 1, 540, 580, false]);
    const sheet = (name: string) => ({ getSheetId: () => bookTables[name].sheetId, getLastRow: () => bookTables[name].rows.length, getDataRange: () => ({ getValues: () => bookTables[name].rows }), getRange: () => ({ setValues: (values: (string | number | boolean)[][]) => { bookTables[name].rows = values; } }) });
    const book = { getSheetByName: (name: string) => bookTables[name] ? sheet(name) : null, insertSheet: (name: string) => { bookTables[name] = { sheetId: 999, rows: [] }; return sheet(name); } };
    const batchUpdate = vi.fn(), settings: Record<string, string> = { TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'admin@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => book, flush: () => {} }); vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    expect(getScheduleData().ok).toBe(true);
    expect(saveScheduleEntry({ id: 'req', baseVersion: 0, kind: 'updatePeriods', grade: 3, day: '월', weeklyTarget: 27, periods: [{ start: 540, end: 580, consecutive: false }] }).version).toBe(1);
    expect(bookTables.GradeSettings.rows[0]).toEqual(schemas.GradeSettings);
    expect(batchUpdate).toHaveBeenCalledOnce();
  });
  it('requires complete homeroom setup before allowing scheduling', () => {
    const bookTables: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [[...headers]] }]));
    bookTables.Plans.rows.push(['p1', 2027, 1, 'draft', 0]); bookTables['학급'].rows.push(['c1', 3, 1, '3학년 1반']);
    const settings: Record<string, string> = { TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'admin@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => ({ getSheetByName: (name: string) => bookTables[name] ? ({ getSheetId: () => bookTables[name].sheetId, getDataRange: () => ({ getValues: () => bookTables[name].rows }) }) : null }) });
    const bootstrap = getBootstrap(); expect(bootstrap.ok && 'needsSchoolSetup' in bootstrap.data && bootstrap.data.needsSchoolSetup).toBe(true);
    expect(getScheduleData().ok).toBe(false);
    expect(() => saveScheduleEntry({ id: 'req', baseVersion: 0, kind: 'room', name: '강당', capacity: 1 })).toThrow('담임');
  });
  it('initializes missing card tables in a previously configured workbook', () => {
    const bookTables: Record<string, TableData> = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [[...headers]] }]));
    delete bookTables.SpecialistCards; delete bookTables.SpecialistAssignments;
    bookTables.Plans.rows.push(['p1', 2027, 1, 'draft', 0]); bookTables['학급'].rows.push(['c1', 3, 1, '3학년 1반']); bookTables.SchoolHomerooms.rows.push(['c1', '담임', 'teacher@example.test']);
    bookTables.Periods.rows.push([3, '월', 1, 540, 580, false]); bookTables.Subjects.rows.push(['s1', '체육', '체육']); bookTables.Targets.rows.push([3, 's1', 1]); bookTables.Teachers.rows.push(['t1', '교담']);
    const sheet = (name: string) => ({ getSheetId: () => bookTables[name].sheetId, getLastRow: () => bookTables[name].rows.length, getDataRange: () => ({ getValues: () => bookTables[name].rows }), getRange: () => ({ setValues: (values: (string | number | boolean)[][]) => { bookTables[name].rows = values; } }) });
    let nextId = 900; const book = { getSheetByName: (name: string) => bookTables[name] ? sheet(name) : null, insertSheet: (name: string) => { bookTables[name] = { sheetId: nextId++, rows: [] }; return sheet(name); } };
    const batchUpdate = vi.fn(), settings: Record<string, string> = { TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: JSON.stringify([{ email: 'admin@example.test', role: 'admin', classIds: [], active: true }]) };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'admin@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => book, flush: () => {} }); vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    expect(getScheduleData().ok).toBe(true);
    expect(saveScheduleEntry({ id: 'card1', baseVersion: 0, kind: 'specialistCard', teacherId: 't1', grade: 3, subjectId: 's1', targetHours: 2 }).version).toBe(1);
    expect(bookTables.SpecialistCards.rows[0]).toEqual(schemas.SpecialistCards); expect(bookTables.SpecialistAssignments.rows[0]).toEqual(schemas.SpecialistAssignments);
    expect(batchUpdate).toHaveBeenCalledOnce();
  });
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
  it('loads the assigned class in one locked batch and rechecks permissions on each request', () => {
    const book = structuredClone(tables);
    book['학급'].rows.push(['c2', 3, 2, '3학년 2반']);
    book.SchoolHomerooms = { sheetId: 13, rows: [schemas.SchoolHomerooms, ['c1', '김교사', 'other@example.test'], ['c2', '이교사', 'teacher@example.test']] };
    const settings: Record<string, string> = { TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: '[]' };
    let locked = false;
    const single = vi.fn((name: string) => book[name].rows);
    const openById = vi.fn(() => ({ getSheetByName: (name: string) => book[name] && ({
      getSheetId: () => book[name].sheetId, getDataRange: () => ({ getValues: () => single(name) })
    }) }));
    const batchGet = vi.fn((source: string, { ranges }: { ranges: string[] }) => {
      expect(locked).toBe(true);
      expect(source).toBe('test-file');
      return { valueRanges: ranges.map(range => ({ values: book[range.slice(1, -1)].rows })) };
    });
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => locked = true, releaseLock: () => { locked = false; } }) });
    vi.stubGlobal('SpreadsheetApp', { openById });
    vi.stubGlobal('Sheets', { Spreadsheets: { Values: { batchGet } } });
    const initial = getBootstrap();
    expect(initial).toMatchObject({ ok: true, data: { version: 3, firstTimetable: { target: { id: 'c2' }, version: 3, editable: true } } });
    expect(JSON.stringify(initial)).not.toContain('@example.test');
    expect(locked).toBe(false);
    expect(batchGet).toHaveBeenCalledOnce();
    expect(openById).toHaveBeenCalledOnce();
    expect(single).not.toHaveBeenCalled();
    expect(getTimetable('c1')).toMatchObject({ ok: true, data: { editable: false } });
    batchGet.mockReturnValueOnce({ valueRanges: [] });
    const fallback = getBootstrap();
    expect(single).toHaveBeenCalledTimes(13);
    expect(fallback.ok && fallback.data).toEqual(initial.ok && initial.data);
    settings.ENABLE_TEST_WRITES = 'false';
    expect(getBootstrap()).toMatchObject({ data: { firstTimetable: { editable: false } } });
    book.Plans.rows.pop();
    expect(getBootstrap()).toMatchObject({ data: { classes: [], needsSetup: true } });
    book.SchoolHomerooms.rows[2][2] = '';
    expect(getBootstrap().ok).toBe(false);
    expect(locked).toBe(false);
  });
  it('exposes the test write path only to the authenticated class teacher', () => {
    const batchUpdate = vi.fn();
    const authTables = structuredClone(tables); authTables['학급'].rows.push(['c2', 3, 2, '3학년 2반']); authTables.SchoolHomerooms = { sheetId: 13, rows: [schemas.SchoolHomerooms, ['c1', '김교사', 'teacher@example.test'], ['c2', '이교사', 'other@example.test']] };
    const settings: Record<string, string> = { DATA_MODE: 'sheet', TEST_SOURCE_ID: 'test-file', PROD_SOURCE_ID: 'prod-file', TEST_FOLDER_ID: 'test-folder', PROD_FOLDER_ID: 'prod-folder', ENABLE_TEST_WRITES: 'true', ACCOUNTS_JSON: '[]' };
    vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
    vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => settings[key] ?? null }) });
    vi.stubGlobal('LockService', { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { openById: () => ({ getSheetByName: (name: string) => authTables[name] ? ({ getSheetId: () => authTables[name].sheetId, getDataRange: () => ({ getValues: () => structuredClone(authTables[name].rows) }) }) : null }) });
    vi.stubGlobal('Sheets', { Spreadsheets: { batchUpdate } });
    const bootstrap = getBootstrap(); expect(bootstrap.ok).toBe(true);
    if (!bootstrap.ok) throw new Error('expected bootstrap');
    expect(bootstrap.data.classes[0]).toMatchObject({ id: 'c1', name: '3학년 1반' });
    const timetable = getTimetable('c1'); expect(timetable.ok).toBe(true);
    if (!timetable.ok) throw new Error('expected timetable');
    expect(bootstrap.data).toMatchObject({ firstTimetable: timetable.data });
    expect(timetable.data).toMatchObject({ editable: true, version: 3 });
    const view = getSheetHomeroom('c1'); expect(view.ok).toBe(true);
    if (!view.ok) throw new Error('expected successful read');
    const request = { id: 'r1', classId: 'c1', baseVersion: view.data.version, classRevision: view.data.classRevision, changes: [{ day: '월', period: 1, before: 's1', after: 's2' }] };
    expect(saveSheetHomeroom(request).ok).toBe(true); expect(batchUpdate).toHaveBeenCalledTimes(1);
    expect(saveSheetHomeroom({ ...request, id: 'other-class', classId: 'c2' }).ok).toBe(false); expect(batchUpdate).toHaveBeenCalledTimes(1);
    settings.ACCOUNTS_JSON = JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: ['c1'], active: false }]);
    expect(saveSheetHomeroom({ ...request, id: 'disabled' }).ok).toBe(false); expect(batchUpdate).toHaveBeenCalledTimes(1);
    settings.ACCOUNTS_JSON = '[]';
    authTables.SchoolHomerooms.rows[1][2] = 'other@example.test';
    expect(saveSheetHomeroom({ ...request, id: 'r2' }).ok).toBe(false); expect(batchUpdate).toHaveBeenCalledTimes(1);
    settings.ACCOUNTS_JSON = JSON.stringify([{ email: 'teacher@example.test', role: 'admin', classIds: [], active: true }]);
    const adminView = getTimetable('c1');
    expect(adminView.ok && adminView.data.editable).toBe(true);
    expect(saveSheetHomeroom({ ...request, id: 'admin-r1' }).ok).toBe(true);
    expect(batchUpdate).toHaveBeenCalledTimes(2);
  });
});
