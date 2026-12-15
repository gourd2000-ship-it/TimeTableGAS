import { schemas } from './setup/schema';
import type { TableData, Value } from './source';

type Tables = Record<string, TableData>;
export interface SchoolClass { id: string; grade: number; number: number; name: string; teacherName: string; email: string }
export interface SchoolSetupRequest { id: string; baseVersion: number; classes: SchoolClass[] }
function rows(tables: Tables, name: string): Value[][] {
  const table = tables[name];
  if (!table || !Number.isInteger(table.sheetId) || JSON.stringify(table.rows[0]) !== JSON.stringify(schemas[name])) throw new Error(`${name} 스키마를 확인하세요.`);
  return table.rows.slice(1).filter(row => row.some(value => value !== '' && value !== null && value !== undefined));
}
function str(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
function validEmail(value: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254; }
function cell(value: string | number) { return { userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }; }
function append(table: TableData, data: (string | number)[][]) { return { appendCells: { sheetId: table.sheetId, rows: data.map(row => ({ values: row.map(cell) })), fields: 'userEnteredValue' } }; }
function clear(table: TableData) {
  return table.rows.flatMap((_, index) => index > 0 ? [index] : []).reverse().map(index => ({ deleteDimension: { range: { sheetId: table.sheetId, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } } }));
}
export function schoolSetupView(tables: Tables) {
  const source = rows(tables, '학급');
  const assigned = tables.SchoolHomerooms ? rows(tables, 'SchoolHomerooms') : [];
  const classIds = new Set<string>(), byClass = new Map<string, { teacherName: string; email: string }>();
  for (const row of assigned) {
    const classId = str(row[0]), teacherName = str(row[1]), email = str(row[2]).toLowerCase();
    if (!classId || byClass.has(classId) || !teacherName || (email && !validEmail(email))) throw new Error('담임 설정을 확인하세요.');
    byClass.set(classId, { teacherName, email });
  }
  const classes = source.map(row => {
    const classId = str(row[0]), grade = Number(row[1]), number = Number(row[2]), name = str(row[3]);
    if (!classId || classIds.has(classId) || !Number.isInteger(grade) || grade < 1 || !Number.isInteger(number) || number < 1 || !name) throw new Error('학급 자료를 확인하세요.');
    classIds.add(classId); return { id: classId, grade, number, name, teacherName: byClass.get(classId)?.teacherName ?? '', email: byClass.get(classId)?.email ?? '' };
  }).sort((a, b) => a.grade - b.grade || a.number - b.number);
  if (new Set(classes.map(c => `${c.grade}:${c.number}`)).size !== classes.length || [...byClass.keys()].some(classId => !classIds.has(classId))) throw new Error('학급 또는 담임 연결을 확인하세요.');
  return { classes, complete: classes.length > 0 && classes.every(c => c.teacherName && (!c.email || validEmail(c.email))) };
}
export function teacherForEmail(tables: Tables, email: string) {
  const setup = schoolSetupView(tables), normalized = str(email).toLowerCase();
  if (!setup.complete || !normalized) return undefined;
  const classIds = setup.classes.filter(c => c.email === normalized).map(c => c.id);
  return classIds.length ? { email: normalized, role: 'teacher' as const, classIds, active: true } : undefined;
}
export function buildSchoolSetup(tables: Tables, request: SchoolSetupRequest, email: string) {
  const before = schoolSetupView(tables), plans = rows(tables, 'Plans'), history = rows(tables, 'HomeroomRequests');
  if (!request || !str(request.id) || request.id.length > 100 || !Array.isArray(request.classes) || !request.classes.length || request.classes.length > 600) throw new Error('학급 설정을 확인하세요.');
  if (plans.length > 1) throw new Error('기본표를 확인하세요.');
  const user = str(email).toLowerCase(), payload = JSON.stringify(request), previous = history.find(row => row[0] === user && row[1] === request.id);
  if (previous) { if (previous[2] !== payload) throw new Error('이미 다른 내용으로 사용한 요청 ID입니다.'); return { requests: [], version: Number(previous[3]) }; }
  const version = plans.length ? Number(plans[0][4]) : 0;
  if ((plans.length && plans[0][3] !== 'draft') || !Number.isInteger(request.baseVersion) || request.baseVersion !== version) throw new Error('시간표가 변경되었습니다. 다시 불러와 주세요.');
  const classes = request.classes.map(c => {
    const classId = str(c.id), grade = c.grade, number = c.number, name = str(c.name), teacherName = str(c.teacherName), address = str(c.email).toLowerCase();
    if (!classId || classId.length > 100 || !Number.isInteger(grade) || grade < 1 || grade > 100 || !Number.isInteger(number) || number < 1 || number > 100 || !name || name.length > 100 || !teacherName || teacherName.length > 100 || (address !== '' && !validEmail(address))) throw new Error('각 학급의 담임 이름과 이메일을 확인해 주세요.');
    const old = before.classes.find(item => item.id === classId);
    if (old && (old.grade !== grade || old.number !== number)) throw new Error('기존 학급의 학년과 반 번호는 변경할 수 없습니다.');
    return { id: classId, grade, number, name, teacherName, email: address };
  }).sort((a, b) => a.grade - b.grade || a.number - b.number);
  if (new Set(classes.map(c => c.id)).size !== classes.length || new Set(classes.map(c => `${c.grade}:${c.number}`)).size !== classes.length) throw new Error('학급이 중복되었습니다.');
  const removed = new Set(before.classes.filter(old => !classes.some(c => c.id === old.id)).map(c => c.id));
  for (const name of ['ClassSubjects', 'LessonClasses', 'ReservationClasses']) {
    const classColumn = name === 'ClassSubjects' ? 0 : 1;
    if (rows(tables, name).some(row => removed.has(str(row[classColumn])))) throw new Error('사용 중인 학급은 삭제할 수 없습니다. 관련 배정을 먼저 정리해 주세요.');
  }
  if (tables.SpecialistCards && rows(tables, 'SpecialistCards').some(row => !classes.some(c => c.grade === Number(row[2])))) throw new Error('교담 카드가 있는 학년의 학급을 모두 삭제할 수 없습니다. 교담 카드를 먼저 정리해 주세요.');
  if (tables.SpecialistCards && tables.SpecialistCardRules) {
    const rules = rows(tables, 'SpecialistCardRules');
    for (const card of rows(tables, 'SpecialistCards')) {
      const rule = rules.find(row => row[0] === card[0]);
      if (rule?.[1] === 'class' && Number(rule[2]) > classes.filter(c => c.grade === Number(card[2])).length) throw new Error('교담 카드의 담당 학급 수보다 학급을 적게 설정할 수 없습니다.');
    }
  }
  if (JSON.stringify(before.classes) === JSON.stringify(classes)) return { requests: [], version };
  const changes: object[] = [...clear(tables['학급']), ...clear(tables.SchoolHomerooms)];
  changes.push(append(tables['학급'], classes.map(c => [c.id, c.grade, c.number, c.name])));
  changes.push(append(tables.SchoolHomerooms, classes.map(c => [c.id, c.teacherName, c.email])));
  if (plans.length) {
    const index = tables.Plans.rows.findIndex((row, i) => i > 0 && row.some(value => value !== '' && value !== null && value !== undefined));
    changes.push({ updateCells: { start: { sheetId: tables.Plans.sheetId, rowIndex: index, columnIndex: 4 }, rows: [{ values: [cell(version + 1)] }], fields: 'userEnteredValue' } });
    changes.push(append(tables.HomeroomRequests, [[user, request.id, payload, version + 1]]));
  }
  return { requests: changes, version: plans.length ? version + 1 : version };
}
