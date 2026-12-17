import { authorize, type Account } from './auth';
import { validateEnvironment } from './config';
import { initializeSchema, schemas, type Workbook } from './setup/schema';
import { createFixture } from '../domain/fixtures';
import { makePrintRows } from '../domain/print';
import { classView, HomeroomService, type HomeroomState, type SaveHomeroomRequest } from './homeroom';
import { createGoogleSheetPort, sourceSheets } from './google-source';
import { buildSampleSeed, sampleRows } from './seed';
import { readWorkspace, type TableData, type Value } from './source';
import { buildInitialImport, type InitialImport } from './initial-import';
import { buildScheduleWrite, scheduleView, type ScheduleRequest } from './schedule-write';
import { readScheduleTables, readTables, savedSchedule } from './schedule-sheets';
import { buildSchoolSetup, schoolSetupView, teacherForEmail, type SchoolSetupRequest } from './school-setup';
import { buildPrintPages, type PrintKind } from '../domain/print-pages';
import { printLiteral } from '../domain/print-layout';

function environment() {
  const p = PropertiesService.getScriptProperties();
  const config = { testSource: p.getProperty('TEST_SOURCE_ID') || '', prodSource: p.getProperty('PROD_SOURCE_ID') || '', testFolder: p.getProperty('TEST_FOLDER_ID') || '', prodFolder: p.getProperty('PROD_FOLDER_ID') || '' };
  validateEnvironment(config);
  return config;
}
function currentUser(identity = () => readSchoolTables(environment().testSource, true)): Account {
  const email = Session.getActiveUser().getEmail();
  if (!email) throw new Error('로그인 계정을 확인할 수 없습니다. 관리자에게 문의하세요.');
  const raw = PropertiesService.getScriptProperties().getProperty('ACCOUNTS_JSON') || '[]';
  const accounts = JSON.parse(raw) as Account[];
  const registered = accounts.find(account => account.email.trim().toLowerCase() === email.trim().toLowerCase());
  if (registered && !registered.active) throw new Error('비활성 계정입니다.');
  if (registered && (registered.role === 'admin' || registered.roles?.includes('admin'))) return authorize(email, accounts);
  if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') === 'fixture') return authorize(email, accounts);
  const tables = identity(), teacher = teacherForEmail(tables, email);
  if (teacher) {
    const roles = registered ? [...new Set([teacher.role, registered.role, ...(registered.roles ?? [])])] : [teacher.role];
    return { ...teacher, roles };
  }
  if (schoolSetupView(tables).complete && registered && (registered.role === 'specialist' || registered.roles?.includes('specialist'))) return { ...registered, classIds: [], role: 'specialist', roles: ['specialist'] };
  throw new Error('등록된 담임 또는 교담 계정을 확인할 수 없습니다.');
}
function requireAdmin() { const user = currentUser(); if (user.role !== 'admin' && !user.roles?.includes('admin')) throw new Error('담당자 권한이 필요합니다.'); return user; }
function result<T>(work: () => T) {
  try { return { ok: true as const, version: 0, data: work() }; }
  catch (_error) { return { ok: false as const, code: 'UNAVAILABLE', message: '계정 또는 설정을 확인할 수 없습니다. 관리자에게 문의하세요.' }; }
}
// Read identity, setup and timetable from one locked snapshot. Never share it between executions.
function withClassTables<T>(work: (user: Account, tables: Record<string, TableData>) => T) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다시 시도하세요.');
  try {
    let snapshot: Record<string, TableData> | undefined;
    function read() {
      if (!snapshot) {
        const source = environment().testSource;
        snapshot = readTables(source, SpreadsheetApp.openById(source), ['학급'],
          ['SchoolHomerooms', ...sourceSheets.filter(name => name !== '학급')]);
      }
      return snapshot;
    }
    const user = currentUser(read);
    if (!user.active) throw new Error('접근 권한이 없습니다.');
    return work(user, read());
  } finally { lock.releaseLock(); }
}
function classWorkspace(tables: Record<string, TableData>) {
  if (!tables.Rooms) throw new Error('Rooms 탭이 없습니다.');
  return readWorkspace(tables);
}
function timetable(user: Account, state: HomeroomState, classId: string) {
  const view = classView(state, classId);
  const roles = new Set([user.role, ...(user.roles ?? [])]);
  const canEdit = view.status === 'draft' && (roles.has('admin') || (roles.has('teacher') && user.classIds.includes(classId))) && PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') === 'true';
  return { target: { id: classId, name: view.name!, grade: view.grade! }, bells: view.slots.map(s => ({ day: s.day, period: s.period, start: 0, end: 0 })), targets: view.subjects.map(id => ({ id, subject: view.subjectNames[id] ?? id, hours: view.targetHours[id] ?? 0 })), version: view.version, editable: canEdit, slots: view.slots, classRevision: view.classRevision };
}
function fixtureTimetable(fixture: ReturnType<typeof createFixture>, classId: string) {
  const target = fixture.classes.find(c => c.id === classId); if (!target) throw new Error('학급을 찾을 수 없습니다.');
  return { target, bells: fixture.bells.filter(b => b.grade === target.grade), targets: fixture.targets.filter(t => t.grade === target.grade), version: 0, editable: false };
}
function classList(user: Account, classes: { id: string; name: string; grade: number }[], version: number) {
  classes.sort((a, b) => Number(user.classIds.includes(b.id)) - Number(user.classIds.includes(a.id)));
  return { role: user.role, canManage: user.role === 'admin' || Boolean(user.roles?.includes('admin')), classes, version };
}
export function getBootstrap() {
  const started = Date.now();
  const response = result(() => {
    if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') === 'fixture') {
      const user = currentUser(), fixture = createFixture();
      const list = classList(user, fixture.classes, 0);
      return { ...list, firstTimetable: fixtureTimetable(fixture, list.classes[0].id) };
    }
    return withClassTables((user, tables) => {
      if (!schoolSetupView(tables).complete) return { ...classList(user, [], 0), needsSchoolSetup: true };
      const plans = tables.Plans?.rows;
      if (plans && JSON.stringify(plans[0]) === JSON.stringify(schemas.Plans) && !plans.slice(1).some(row => row.some(value => value !== '' && value != null))) {
        return { ...classList(user, [], 0), needsSetup: true };
      }
      const state = classWorkspace(tables);
      const list = classList(user, Object.entries(state.classes).map(([id, value]) => ({ id, name: value.name!, grade: value.grade! })), state.version);
      return { ...list, firstTimetable: timetable(user, state, list.classes[0].id) };
    });
  });
  return { ...response, serverMs: Date.now() - started };
}
export function getTimetable(classId: string) {
  return result(() => {
    if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') === 'fixture') {
      currentUser();
      return fixtureTimetable(createFixture(), classId);
    }
    return withClassTables((user, tables) => {
      requireSchoolReady(tables);
      return timetable(user, classWorkspace(tables), classId);
    });
  });
}
function sheetPort() {
  const config = environment();
  return createGoogleSheetPort(config.testSource, email => {
    const user = currentUser();
    if (user.email.trim().toLowerCase() !== email.trim().toLowerCase()) throw new Error('계정을 확인할 수 없습니다.');
    requireSchoolReady();
    return { active: user.active, roles: [...new Set([user.role, ...(user.roles ?? [])])], classIds: user.classIds };
  });
}
function sheetService() { return new HomeroomService(sheetPort()); }
export function getSheetHomeroom(classId: string) {
  return result(() => { const user = currentUser(); return sheetService().read(user.email, classId); });
}
export function saveSheetHomeroom(request: SaveHomeroomRequest) {
  return result(() => {
    const user = currentUser();
    if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 저장이 비활성화되어 있습니다.');
    return sheetService().save(user.email, request);
  });
}
export function seedTestSource() {
  const user = requireAdmin();
  if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
  requireSchoolReady();
  const config = environment();
  const book = SpreadsheetApp.openById(config.testSource);
  ensureSheet(book, 'GradeSettings'); ensureSheet(book, 'SpecialistCards'); ensureSheet(book, 'SpecialistAssignments'); ensureSheet(book, 'SpecialistCardRules'); ensureSheet(book, 'LunchPeriods');
  const tables: Record<string, TableData> = {};
  for (const [name, headers] of Object.entries(schemas)) {
    const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`);
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
    if (JSON.stringify(tables[name].rows[0]) !== JSON.stringify(headers)) throw new Error(`${name} 스키마가 다릅니다.`);
  }
  const fixture = createFixture(), setup = schoolSetupView(tables), expected = sampleRows(fixture);
  const actualClasses = setup.classes.map(c => `${c.grade}-${c.number}`).sort();
  const fixtureClasses = fixture.classes.map(c => c.id).sort();
  if (JSON.stringify(actualClasses) !== JSON.stringify(fixtureClasses)) throw new Error('가상 자료의 학급 수와 등록된 학급이 다릅니다.');
  const names = ['Plans', 'Periods', 'Subjects', 'Targets'];
  if (names.every(name => JSON.stringify(tables[name].rows.slice(1).filter(row => row.some(value => value !== '' && value !== null && value !== undefined))) === JSON.stringify(expected[name]))) return { seeded: false, user: user.email };
  const blank = { ...tables, '학급': { ...tables['학급'], rows: [tables['학급'].rows[0]] }, SchoolHomerooms: { ...tables.SchoolHomerooms, rows: [tables.SchoolHomerooms.rows[0]] } };
  const requests = buildSampleSeed(blank, fixture).filter((request: any) => request.appendCells.sheetId !== tables['학급'].sheetId);
  if (requests.length) {
    if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.');
    Sheets.Spreadsheets.batchUpdate({ requests: requests as GoogleAppsScript.Sheets.Schema.Request[] }, config.testSource);
  }
  return { seeded: requests.length > 0, user: user.email };
}
export function importInitialData(input: InitialImport) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
  try {
    requireAdmin();
    if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
    requireSchoolReady();
    const config = environment(); const book = SpreadsheetApp.openById(config.testSource);
    ensureSheet(book, 'GradeSettings'); ensureSheet(book, 'SpecialistCards'); ensureSheet(book, 'SpecialistAssignments'); ensureSheet(book, 'SpecialistCardRules'); ensureSheet(book, 'SchoolHomerooms'); ensureSheet(book, 'LunchPeriods');
    const tables: Record<string, TableData> = {};
    for (const name of Object.keys(schemas)) {
      const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`);
      tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
    }
    const data = buildInitialImport(tables, input);
    if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.');
    Sheets.Spreadsheets.batchUpdate({ requests: data.requests as GoogleAppsScript.Sheets.Schema.Request[] }, config.testSource);
    return { classes: data.classes, periods: data.periods, targets: data.targets };
  } finally { lock.releaseLock(); }
}
function ensureSheet(book: GoogleAppsScript.Spreadsheet.Spreadsheet, name: string) {
  let settings = book.getSheetByName(name);
  if (!settings) { settings = book.insertSheet(name); settings.getRange(1, 1, 1, schemas[name].length).setValues([schemas[name]]); SpreadsheetApp.flush(); }
  else if (settings.getLastRow() === 0) { settings.getRange(1, 1, 1, schemas[name].length).setValues([schemas[name]]); SpreadsheetApp.flush(); }
}
function readSchoolTables(spreadsheetId: string, identityOnly = false): Record<string, TableData> {
  const book = SpreadsheetApp.openById(spreadsheetId), tables: Record<string, TableData> = {};
  for (const name of identityOnly ? ['학급', 'SchoolHomerooms'] : ['Plans', '학급', 'ClassSubjects', 'LessonClasses', 'ReservationClasses', 'HomeroomRequests', 'SchoolHomerooms', 'SpecialistCards', 'SpecialistCardRules']) {
    const sheet = book.getSheetByName(name);
    if (!sheet) { if (name === 'SchoolHomerooms' || name === 'SpecialistCards' || name === 'SpecialistCardRules') continue; throw new Error(`${name} 탭이 없습니다.`); }
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
  }
  return tables;
}
function requireSchoolReady(tables = readSchoolTables(environment().testSource, true)) { if (!schoolSetupView(tables).complete) throw new Error('먼저 모든 학급과 담임 계정을 설정해 주세요.'); }
export function getSchoolSetup() {
  return result(() => {
    const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다시 시도하세요.');
    try {
      requireAdmin(); const tables = readSchoolTables(environment().testSource), setup = schoolSetupView(tables);
      const plans = tables.Plans.rows.slice(1).filter(row => row.some(value => value !== '' && value !== null && value !== undefined));
      if (plans.length > 1) throw new Error('기본표를 확인하세요.');
      return { ...setup, version: plans.length ? Number(plans[0][4]) : 0 };
    } finally { lock.releaseLock(); }
  });
}
export function saveSchoolSetup(request: SchoolSetupRequest) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
  try {
    const user = requireAdmin(); if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
    const source = environment().testSource; ensureSheet(SpreadsheetApp.openById(source), 'SchoolHomerooms');
    const batch = buildSchoolSetup(readSchoolTables(source), request, user.email);
    if (batch.requests.length) { if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.'); Sheets.Spreadsheets.batchUpdate({ requests: batch.requests as GoogleAppsScript.Sheets.Schema.Request[] }, source); }
    return { version: batch.version };
  } finally { lock.releaseLock(); }
}
export function getScheduleData() {
  return result(() => {
    const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다시 시도하세요.');
    try {
      const user = currentUser(), source = environment().testSource;
      const tables = readScheduleTables(source, SpreadsheetApp.openById(source));
      requireSchoolReady(tables);
      const view = scheduleView(tables);
      return { ...view, editable: view.status === 'draft' && (user.role === 'admin' || user.roles?.includes('admin')) && PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') === 'true' };
    } finally { lock.releaseLock(); }
  });
}
export function createPrintSpreadsheet(input: { kind: PrintKind; selection?: string; version: number; rows: 2 | 3 }) {
  const allowed: PrintKind[] = ['school', 'rooms', 'teachers', 'teacher', 'grade', 'class'];
  if (!input || !allowed.includes(input.kind) || (input.rows !== 2 && input.rows !== 3)) throw new Error('출력 설정을 확인하세요.');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('다른 변경이 진행 중입니다. 다시 시도하세요.');
  let pages, status: string;
  try {
    requireAdmin();
    const source = environment().testSource;
    const tables = readScheduleTables(source, SpreadsheetApp.openById(source));
    requireSchoolReady(tables);
    const view = scheduleView(tables);
    if (view.version !== input.version) throw new Error('시간표가 변경되었습니다. 다시 불러와 주세요.');
    status = view.status === 'draft' ? '초안' : view.status === 'final' ? '확정' : '복구 중';
    pages = buildPrintPages(view, [input.kind], input.selection || undefined, input.rows);
    if (!pages.length) throw new Error('출력할 대상이 없습니다.');
  } finally { lock.releaseLock(); }
  const folder = DriveApp.getFolderById(environment().testFolder);
  const file = SpreadsheetApp.create(`시간표_${status}_v${input.version}`);
  const driveFile = DriveApp.getFileById(file.getId());
  try {
  driveFile.moveTo(folder);
  const contents = file.getSheets()[0];
  contents.setName('목차');
  contents.getRange(1, 1).setValue(`시간표 · ${status} v${input.version}`);
  pages.forEach((page, index) => {
    const sheet = file.insertSheet(`출력_${index + 1}`);
    sheet.setHiddenGridlines(true);
    sheet.getRange(1, 1).setValue(printLiteral(`${page.title} · ${status} v${input.version}`));
    let row = 3, rowHeight = 0;
    let classBelowRow = 3 + page.tables[0].rows.length + 2;
    for (const [tableIndex, table] of page.tables.entries()) {
      const column = page.kind === 'class' ? (tableIndex === 0 || tableIndex > 4 ? 1 : 7) : (tableIndex % 2) * 6 + 1;
      if (page.kind === 'class' && tableIndex === 1) { row = 3; rowHeight = 0; }
      else if (page.kind === 'class' && tableIndex > 4) {
        row = classBelowRow;
        classBelowRow += table.rows.length + 2;
        rowHeight = 0;
      }
      else if (page.kind === 'class' && tableIndex > 1) { row += rowHeight + 2; rowHeight = 0; }
      else if (page.kind !== 'class' && tableIndex && tableIndex % 2 === 0) { row += rowHeight + 2; rowHeight = 0; }
      sheet.getRange(row, column).setValue(printLiteral(table.title));
      const cells = table.rows.map(r => r.map(printLiteral));
      if (cells.length) {
        sheet.getRange(row + 1, column, cells.length, 6).setValues(cells).setWrap(true).setBorder(true, true, true, true, true, true);
        rowHeight = Math.max(rowHeight, cells.length + 1);
      }
    }
    if (page.kind === 'class' && page.tables.length > 1) {
      sheet.setColumnWidths(1, 6, 95);
      sheet.setColumnWidths(7, 6, 55);
    } else sheet.setColumnWidths(1, 12, 75);
    contents.getRange(index + 2, 1).setFormula(`=HYPERLINK("#gid=${sheet.getSheetId()}","${index + 1}쪽")`);
  });
  return { url: file.getUrl(), pages: pages.length };
  } catch (error) {
    try { driveFile.setTrashed(true); } catch { console.warn('완료되지 않은 출력 파일을 정리하지 못했습니다.'); }
    throw error;
  }
}
export function saveScheduleEntry(input: ScheduleRequest) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
  try {
    const user = requireAdmin(); if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
    const source = environment().testSource, book = SpreadsheetApp.openById(source);
    const tables = readScheduleTables(source, book);
    requireSchoolReady(tables);
    function ensure(name: string) {
      if (tables[name]?.rows.length) return;
      ensureSheet(book, name);
      const sheet = book.getSheetByName(name)!;
      tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
    }
    if ((input?.kind === 'updatePeriods' && input.weeklyTarget !== undefined) || input?.kind === 'updateWeekPeriods') ensure('GradeSettings');
    if (input?.kind === 'updateWeekPeriods' && input.days?.some(day => day.lunch !== undefined)) ensure('LunchPeriods');
    if (input?.kind === 'specialistCard' || input?.kind === 'assignCard' || input?.kind === 'deleteSpecialistCard' || input?.kind === 'updateSpecialistCard') {
      ensure('SpecialistCards'); ensure('SpecialistAssignments'); ensure('SpecialistCardRules');
    }
    const batch = buildScheduleWrite(tables, user.email, input);
    const requests = batch.requests as GoogleAppsScript.Sheets.Schema.Request[];
    if (requests.length) {
      if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.');
      Sheets.Spreadsheets.batchUpdate({ requests }, source);
    }
    const view = savedSchedule(source, tables, requests, batch.version);
    return view ? { version: batch.version, view } : { version: batch.version };
  } finally { lock.releaseLock(); }
}
// Setup functions are callable from the client, so each checks administrator access.
export function initializeTestSource() {
  requireAdmin(); const config = environment(); const book = SpreadsheetApp.openById(config.testSource);
  const existing: Workbook = {};
  for (const sheet of book.getSheets()) {
    if (schemas[sheet.getName()]) existing[sheet.getName()] = [sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0]];
  }
  initializeSchema(existing); // Validate every existing header before making any changes.
  for (const [name, headers] of Object.entries(schemas)) {
    if (!book.getSheetByName(name)) book.insertSheet(name).getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  book.setActiveSheet(book.getSheetByName('00_운영현황')!); book.moveActiveSheet(1);
}
export function createTestPrintSheet() {
  requireAdmin(); const config = environment();
  const folder = DriveApp.getFolderById(config.testFolder);
  const file = SpreadsheetApp.create('시험용_3-1_초안_v0');
  const driveFile = DriveApp.getFileById(file.getId()); driveFile.moveTo(folder);
  const sheet = file.getSheets()[0]; sheet.setName('학급_3-1'); sheet.setHiddenGridlines(true);
  sheet.getRange('B2:G2').merge().setValue('가상학교 · 3학년 1반 기본시간표');
  sheet.getRange('B3:G3').merge().setValue('시험 자료 · 초안 v0');
  sheet.getRange('B5:G5').setValues([['교시', '월', '화', '수', '목', '금']]).setBackground('#e7f1eb').setFontWeight('bold');
  sheet.getRange('B6:G11').setValues(makePrintRows([{ day: 0, period: 1, subject: '체육', teacher: '김교사', room: '강당' }, { day: 2, period: 3, room: '도서관' }]));
  sheet.getRange('B5:G11').setWrap(true).setBorder(true, true, true, true, true, true);
  sheet.setFrozenRows(5); sheet.setFrozenColumns(2); sheet.setColumnWidths(3, 5, 130); sheet.setRowHeights(6, 6, 64);
  return file.getUrl();
}
export function doGet() { return HtmlService.createHtmlOutputFromFile('Index').setTitle('우리시간표'); }
