import { authorize, type Account } from './auth';
import { validateEnvironment } from './config';
import { initializeSchema, schemas, type Workbook } from './setup/schema';
import { createFixture } from '../domain/fixtures';
import { makePrintRows } from '../domain/print';
import { HomeroomService, type SaveHomeroomRequest } from './homeroom';
import { createGoogleSheetPort } from './google-source';
import { buildSampleSeed } from './seed';
import type { TableData, Value } from './source';
import { buildInitialImport, type InitialImport } from './initial-import';
import { buildScheduleWrite, scheduleView, type ScheduleRequest } from './schedule-write';

function environment() {
  const p = PropertiesService.getScriptProperties();
  const config = { testSource: p.getProperty('TEST_SOURCE_ID') || '', prodSource: p.getProperty('PROD_SOURCE_ID') || '', testFolder: p.getProperty('TEST_FOLDER_ID') || '', prodFolder: p.getProperty('PROD_FOLDER_ID') || '' };
  validateEnvironment(config);
  return config;
}
function currentUser(): Account {
  const email = Session.getActiveUser().getEmail();
  if (!email) throw new Error('로그인 계정을 확인할 수 없습니다. 관리자에게 문의하세요.');
  // The private allowlist is provisioned by the project operator, never by the client.
  const raw = PropertiesService.getScriptProperties().getProperty('ACCOUNTS_JSON') || '[]';
  return authorize(email, JSON.parse(raw) as Account[]);
}
function requireAdmin() { const user = currentUser(); if (user.role !== 'admin' && !user.roles?.includes('admin')) throw new Error('담당자 권한이 필요합니다.'); return user; }
function result<T>(work: () => T) {
  try { return { ok: true as const, version: 0, data: work() }; }
  catch (_error) { return { ok: false as const, code: 'UNAVAILABLE', message: '계정 또는 설정을 확인할 수 없습니다. 관리자에게 문의하세요.' }; }
}
export function getBootstrap() {
  return result(() => {
    const user = currentUser();
    if (PropertiesService.getScriptProperties().getProperty('DATA_MODE') !== 'fixture') {
      const port = sheetPort();
      return port.withLock(() => {
        port.readAccount(user.email);
        const plans = SpreadsheetApp.openById(environment().testSource).getSheetByName('Plans');
        if (plans) {
          const values = plans.getDataRange().getValues() as Value[][];
          if (JSON.stringify(values[0]) === JSON.stringify(schemas.Plans) && !values.slice(1).some(row => row.some(value => value !== '' && value !== null && value !== undefined))) return { role: user.role, classes: [], version: 0, needsSetup: true };
        }
        const state = port.readState();
        const classes = Object.entries(state.classes).map(([id, value]) => ({ id, name: value.name!, grade: value.grade! })).sort((a, b) => Number(user.classIds.includes(b.id)) - Number(user.classIds.includes(a.id)));
        return { role: user.role, classes, version: state.version };
      });
    }
    const fixture = createFixture(); return { role: user.role, classes: fixture.classes.sort((a, b) => Number(user.classIds.includes(b.id)) - Number(user.classIds.includes(a.id))), version: 0 };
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
  const config = environment();
  const book = SpreadsheetApp.openById(config.testSource);
  const tables: Record<string, TableData> = {};
  for (const [name, headers] of Object.entries(schemas)) {
    const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`);
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
    if (JSON.stringify(tables[name].rows[0]) !== JSON.stringify(headers)) throw new Error(`${name} 스키마가 다릅니다.`);
  }
  const requests = buildSampleSeed(tables, createFixture());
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
    const config = environment(); const book = SpreadsheetApp.openById(config.testSource);
    ensureGradeSettings(book);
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
function ensureGradeSettings(book: GoogleAppsScript.Spreadsheet.Spreadsheet) {
  let settings = book.getSheetByName('GradeSettings');
  if (!settings) { settings = book.insertSheet('GradeSettings'); settings.getRange(1, 1, 1, schemas.GradeSettings.length).setValues([schemas.GradeSettings]); SpreadsheetApp.flush(); }
  else if (settings.getLastRow() === 0) { settings.getRange(1, 1, 1, schemas.GradeSettings.length).setValues([schemas.GradeSettings]); SpreadsheetApp.flush(); }
}
function readScheduleTables(spreadsheetId: string): Record<string, TableData> {
  const book = SpreadsheetApp.openById(spreadsheetId), tables: Record<string, TableData> = {};
  const required = ['Plans', '학급', 'Periods', 'Subjects', 'Targets', 'ClassSubjects', 'Lessons', 'LessonClasses', 'LessonTeachers', 'Rooms', 'Teachers', 'Reservations', 'ReservationClasses', 'HomeroomRequests'];
  for (const name of required) {
    const sheet = book.getSheetByName(name); if (!sheet) throw new Error(`${name} 탭이 없습니다.`);
    tables[name] = { sheetId: sheet.getSheetId(), rows: sheet.getDataRange().getValues() as Value[][] };
  }
  const gradeSettings = book.getSheetByName('GradeSettings');
  if (gradeSettings) tables.GradeSettings = { sheetId: gradeSettings.getSheetId(), rows: gradeSettings.getDataRange().getValues() as Value[][] };
  return tables;
}
export function getScheduleData() {
  return result(() => {
    const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다시 시도하세요.');
    try { const user = currentUser(); const view = scheduleView(readScheduleTables(environment().testSource)); return { ...view, editable: view.status === 'draft' && (user.role === 'admin' || user.roles?.includes('admin')) && PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') === 'true' }; }
    finally { lock.releaseLock(); }
  });
}
export function saveScheduleEntry(input: ScheduleRequest) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) throw new Error('다른 변경을 저장 중입니다. 다시 시도하세요.');
  try {
    const user = requireAdmin(); if (PropertiesService.getScriptProperties().getProperty('ENABLE_TEST_WRITES') !== 'true') throw new Error('시험용 쓰기가 비활성화되어 있습니다.');
    const source = environment().testSource;
    if (input?.kind === 'updatePeriods' && input.weeklyTarget !== undefined) {
      ensureGradeSettings(SpreadsheetApp.openById(source));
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
