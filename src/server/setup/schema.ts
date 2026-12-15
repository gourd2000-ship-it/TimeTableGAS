export const schemas: Record<string, string[]> = {
  '00_운영현황': ['schemaVersion', 'status'],
  'Plans': ['planId', 'year', 'term', 'status', 'version'],
  '학급': ['classId', 'grade', 'number', 'name'],
  'SchoolHomerooms': ['classId', 'teacherName', 'teacherEmail'],
  'Periods': ['grade', 'day', 'period', 'start', 'end', 'consecutive'],
  'LunchPeriods': ['grade', 'day', 'afterPeriod', 'start', 'end'],
  'GradeSettings': ['grade', 'weeklyTarget'],
  'Rooms': ['roomId', 'name', 'capacity'], 'Subjects': ['subjectId', 'name', 'shortName'],
  'Targets': ['grade', 'subjectId', 'hours'], 'Teachers': ['teacherId', 'name'],
  'Accounts': ['email', 'role', 'classIds', 'active'], 'Roles': ['email', 'role'],
  'ClassEditors': ['email', 'classId'], 'Reservations': ['reservationId', 'roomId'],
  'ReservationClasses': ['reservationId', 'classId', 'day', 'period', 'length'],
  'Lessons': ['lessonId', 'subjectId', 'reservationId'],
  'LessonClasses': ['lessonId', 'classId', 'day', 'period', 'length'],
  'LessonTeachers': ['lessonId', 'teacherId'], 'ClassSubjects': ['classId', 'day', 'period', 'subjectId'],
  'SpecialistCards': ['cardId', 'teacherId', 'grade', 'subjectId', 'targetHours'],
  'SpecialistAssignments': ['lessonId', 'cardId'], 'SpecialistCardRules': ['cardId', 'basis', 'classCount'],
  'Changes': ['requestId', 'version'], 'HomeroomRequests': ['email', 'requestId', 'payload', 'version'], 'Validations': ['version', 'status'],
  'Snapshots': ['snapshotId', 'version', 'checksum'], 'OutputJobs': ['jobId', 'version', 'status'],
  'Publications': ['version', 'fileId', 'status']
};
export type Workbook = Record<string, string[][]>;
export function initializeSchema(existing: Workbook): Workbook {
  for (const [name, headers] of Object.entries(schemas)) {
    if (existing[name] && JSON.stringify(existing[name][0]) !== JSON.stringify(headers)) throw new Error(`${name}: 열 구성이 예상과 다릅니다. 백업 후 확인하세요.`);
  }
  const result: Workbook = {};
  for (const [name, headers] of Object.entries(schemas)) result[name] = existing[name]?.map(row => [...row]) ?? [[...headers]];
  for (const [name, rows] of Object.entries(existing)) if (!result[name]) result[name] = rows.map(row => [...row]);
  return result;
}
