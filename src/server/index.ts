import { authorize, type Account } from './auth';
import { validateEnvironment } from './config';
import { initializeSchema, schemas, type Workbook } from './setup/schema';
import { createFixture } from '../domain/fixtures';
import { makePrintRows } from '../domain/print';
import { HomeroomService, type SaveHomeroomRequest } from './homeroom';
import { createGoogleSheetPort } from './google-source';
import { buildSampleSeed, sampleRows } from './seed';
import type { TableData, Value } from './source';
import { buildInitialImport, type InitialImport } from './initial-import';
import { buildScheduleWrite, scheduleView, type ScheduleRequest } from './schedule-write';
import { buildSchoolSetup, schoolSetupView, teacherForEmail, type SchoolSetupRequest } from './school-setup';

function environment() {
  const p = PropertiesService.getScriptProperties();
  const config = { testSource: p.getProperty('TEST_SOURCE_ID') || '', prodSource: p.getProperty('PROD_SOURCE_ID') || '', testFolder: p.getProperty('TEST_FOLDER_ID') || '', prodFolder: p.getProperty('PROD_FOLDER_ID') || '' };
  validateEnvironment(config);
  return config;
}
function currentUser(): Account {
  const email = Session.getActiveUser().getEmail();
  if (!email) throw new Error('로그인 계정을 확인할 수 없습니다. 관리자에게 문의하세요.');
  const raw = PropertiesService.getScriptProperties().getProperty('ACCOUNTS_JSON') || '[]';
  const accounts = JSON.parse(raw) as Account[];
  const registered = accounts.find(account => account.email.trim().toLowerCase() === email.trim().toLowerCase());
  if (registered && !registered.active) throw new Error('비활성 계정입니다.');
  if (registered && (registered.role === 'admin' || registered.roles?.includes('admin'))) return authorize(email, accounts);
  if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') === 'fixture') return authorize(email, accounts);
  const tables = readSchoolTables(environment().testSource), teacher = teacherForEmail(tables, email);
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
export function getBootstrap() {
  return result(() => {
    const user = currentUser();
    const canManage = user.role === 'admin' || Boolean(user.roles?.includes('admin'));
    if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') !== 'fixture') {
      if (!schoolSetupView(readSchoolTables(environment().testSource)).complete) return { role: user.role, canManage, classes: [], version: 0, needsSchoolSetup: true };
      const port = sheetPort();
      return port.withLock(() => {
        port.readAccount(user.email);
        const plans = SpreadsheetApp.openById(environment().testSource).getSheetByName('Plans');
        if (plans) {
          const values = plans.getDataRange().getValues() as Value[][];
          if (JSON.stringify(values[0]) === JSON.stringify(schemas.Plans) && !values.slice(1).some(row => row.some(value => value !== '' && value !== null && value !== undefined))) return { role: user.role, canManage, classes: [], version: 0, needsSetup: true };
        }
        const state = port.readState();
        const classes = Object.entries(state.classes).map(([id, value]) => ({ id, name: value.name!, grade: value.grade! })).sort((a, b) => Number(user.classIds.includes(b.id)) - Number(user.classIds.includes(a.id)));
        return { role: user.role, canManage, classes, version: state.version };
      });
    }
    const fixture = createFixture(); return { role: user.role, canManage, classes: fixture.classes.sort((a, b) => Number(user.classIds.includes(b.id)) - Number(user.classIds.includes(a.id))), version: 0 };
  });
}
export function getTimetable(classId: string) {
  return result(() => {
    const user = currentUser();
    if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') !== 'fixture') {
      const view = sheetService().read(user.email, classId);
      const roles = new Set([user.role, ...(user.roles ?? [])]);
      const canEdit = view.status === 'draft' && (roles.has('admin') || (roles.has('teacher') && user.classIds.includes(classId))) && PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') === 'true';
      return { target: { id: classId, name: view.name!, grade: view.grade! }, bells: view.slots.map(s => ({ day: s.day, period: s.period, start: 0, end: 0 })), targets: view.subjects.map(id => ({ id, subject: view.subjectNames[id] ?? id, hours: view.targetHours[id] ?? 0 })), version: view.version, editable: canEdit, slots: view.slots, classRevision: view.classRevision };
    }
    const fixture = createFixture();
    const target = fixture.classes.find(c => c.id === classId); if (!target) throw new Error('학급을 찾을 수 없습니다.');
    return { target, bells: fixture.bells.filter(b => b.grade === target.grade), targets: fixture.targets.filter(t => t.grade === target.grade), version: 0 };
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
function readSchoolTables(spreadsheetId: string): Record<string, TableData> {
  const book = SpreadsheetApp.openById(spreadsheetId), tables: Record<string, TableData> = {};
  for (const name of ['Plans', '학급', 'ClassSubjects', 'LessonClasses', 'ReservationClasses', 'HomeroomRequests', 'SchoolHomerooms', 'SpecialistCards', 'SpecialistCardRules']) {
    const sheet = book.getSheetByName(name);
    if (!sheet) { if (name === 'SchoolHomerooms' || name === 'SpecialistCards' || name === 'SpecialistCardRules') continue; throw new Error(`${name} 탭이 없습니다.`); }
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
  }
  return tables;
}
function requireSchoolReady() { if (!schoolSetupView(readSchoolTables(environment().testSource)).complete) throw new Error('먼저 모든 학급과 담임 계정을 설정해 주세요.'); }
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
function readScheduleTables(spreadsheetId: string): Record<string, TableData> {
  const book = SpreadsheetApp.openById(spreadsheetId), tables: Record<string, TableData> = {};
  const required = ['Plans', '학급', 'Periods', 'Subjects', 'Targets', 'ClassSubjects', 'Lessons', 'LessonClasses', 'LessonTeachers', 'Rooms', 'Teachers', 'Reservations', 'ReservationClasses', 'HomeroomRequests'];
  for (const name of required) {
    const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`);
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
  }
  for (const name of ['GradeSettings', 'SpecialistCards', 'SpecialistAssignments', 'SpecialistCardRules', 'LunchPeriods']) {
    const sheet = book.getSheetByName(name);
    if (sheet) tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
  }
  return tables;
}
export function getScheduleData() {
  return result(() => {
    const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다시 시도하세요.');
    try { const user = currentUser(); requireSchoolReady(); const view = scheduleView(readScheduleTables(environment().testSource)); return { ...view, editable: view.status === 'draft' && (user.role === 'admin' || user.roles?.includes('admin')) && PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') === 'true' }; }
    finally { lock.releaseLock(); }
  });
}
export function saveScheduleEntry(input: ScheduleRequest) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
  try {
    const user = requireAdmin(); if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
    requireSchoolReady();
    const source = environment().testSource;
    if ((input?.kind === 'updatePeriods' && input.weeklyTarget !== undefined) || input?.kind === 'updateWeekPeriods') {
      ensureSheet(SpreadsheetApp.openById(source), 'GradeSettings');
    }
    if (input?.kind === 'updateWeekPeriods' && input.days?.some(day => day.lunch !== undefined)) ensureSheet(SpreadsheetApp.openById(source), 'LunchPeriods');
    if (input?.kind === 'specialistCard' || input?.kind === 'assignCard' || input?.kind === 'deleteSpecialistCard' || input?.kind === 'updateSpecialistCard') {
      const book = SpreadsheetApp.openById(source); ensureSheet(book, 'SpecialistCards'); ensureSheet(book, 'SpecialistAssignments'); ensureSheet(book, 'SpecialistCardRules');
    }
    const batch = buildScheduleWrite(readScheduleTables(source), user.email, input);
    if (batch.requests.length) { if (!Sheets) throw new Error('고급 Sheets 서비스를 활성화하세요.'); Sheets.Spreadsheets.batchUpdate({ requests: batch.requests as GoogleAppsScript.Sheets.Schema.Request[] }, source); }
    return { version: batch.version };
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
