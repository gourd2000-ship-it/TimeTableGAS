const fs = require('node:fs');
const { buildSync } = require('esbuild');
const sample = JSON.parse(fs.readFileSync('docs/출력테스트-표본.json', 'utf8'));
const schemaBundle = buildSync({ entryPoints: ['src/server/setup/schema.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' });
const schemaModule = { exports: {} };
new Function('module', 'exports', schemaBundle.outputFiles[0].text)(schemaModule, schemaModule.exports);
const { schemas } = schemaModule.exports;
const records = Object.fromEntries(Object.keys(schemas).map(k => [k, []]));
const names = { 즐생: '즐거운 생활', 슬생: '슬기로운 생활', 바생: '바른 생활', 창체: '창의적 체험활동', 체: '체육' };
const subjects = new Map();
const lessons = new Map();
const key = x => [x.classId, x.day, x.period].join('|');
const subject = value => { const part = value.replace(/\(.*/, '').trim(); return names[part] ?? part; };
for (const [name, entries] of Object.entries(sample.teachers)) for (const e of entries) {
  if (lessons.has(key(e))) throw Error('교담 중복 ' + key(e));
  lessons.set(key(e), { ...e, teacher: name });
}
let counter = 0;
function id(prefix) { return prefix + '-' + ++counter; }
for (const entries of Object.values(sample.classes)) for (const slot of entries) {
  const name = subject(slot.cell); if (!subjects.has(name)) subjects.set(name, 'sub-' + (subjects.size + 1));
}
records.Subjects = [...subjects].map(([name, sid]) => [sid, name, name]);
records.Plans = [['print-sample-2027', 2027, 1, 'draft', 1]];
records.Rooms = Object.keys(sample.rooms).map((name, i) => ['room-' + (i + 1), name, 1]);
records.Teachers = Object.keys(sample.teachers).map((name, i) => ['teacher-' + (i + 1), name]);
const teacherIds = Object.fromEntries(records.Teachers.map(([tid, name]) => [name, tid]));
const roomIds = Object.fromEntries(records.Rooms.map(([rid, name]) => [name, rid]));
const reservationBySlot = new Map();
for (const [name, entries] of Object.entries(sample.rooms)) for (const entry of entries) {
  const rid = id('reservation');
  records.Reservations.push([rid, roomIds[name]]);
  records.ReservationClasses.push([rid, entry.classId, entry.day, entry.period, 1]);
  const slot = key(entry); reservationBySlot.set(slot, [...(reservationBySlot.get(slot) ?? []), rid]);
}
const days = ['월', '화', '수', '목', '금'];
for (const [classId, entries] of Object.entries(sample.classes)) {
  const [grade, number] = classId.split('-').map(Number);
  records['학급'].push([classId, grade, number, `${grade}학년 ${number}반`]);
  records.SchoolHomerooms.push([classId, `시험용 ${grade}-${number} 담임`, '']);
  for (const entry of entries) {
    const sid = subjects.get(subject(entry.cell)), lesson = lessons.get(key({ ...entry, classId }));
    if (lesson) {
      const lid = id('lesson');
      records.Lessons.push([lid, sid, (reservationBySlot.get(key({ ...entry, classId })) ?? [])[0] ?? '']);
      records.LessonClasses.push([lid, classId, entry.day, entry.period, 1]);
      records.LessonTeachers.push([lid, teacherIds[lesson.teacher]]);
    } else records.ClassSubjects.push([classId, entry.day, entry.period, sid]);
  }
}
for (let grade = 1; grade <= 6; grade++) {
  const gradeClasses = Object.entries(sample.classes).filter(([classId]) => classId.startsWith(grade + '-'));
  for (const day of days) {
    const max = Math.max(0, ...gradeClasses.flatMap(([, entries]) => entries.filter(e => e.day === day).map(e => e.period)),
      ...Object.values(sample.rooms).flatMap(entries => entries.filter(e => e.classId.startsWith(grade + '-') && e.day === day).map(e => e.period)));
    for (let period = 1; period <= max; period++) {
      const start = [0, 540, 590, 640, 690, 780, 830, 880][period];
      records.Periods.push([grade, day, period, start, start + 40, false]);
    }
  }
  for (const [name, sid] of subjects) {
    const count = Math.max(0, ...gradeClasses.map(([, entries]) => entries.filter(e => subject(e.cell) === name).length));
    if (count) records.Targets.push([grade, sid, count]);
  }
}
const missing = [...lessons.keys()].filter(k => !records.LessonClasses.some(row => key({ classId: row[1], day: row[2], period: row[3] }) === k));
if (missing.length) throw Error('학급 수업과 일치하지 않는 교담 ' + missing.join(', '));
const tables = Object.fromEntries(Object.entries(schemas).map(([name, headers], i) => [name, { sheetId: i + 1, rows: [headers, ...records[name]] }]));
const bundle = buildSync({ entryPoints: ['src/server/schedule-write.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' });
const mod = { exports: {} };
new Function('module', 'exports', bundle.outputFiles[0].text)(mod, mod.exports);
const view = mod.exports.scheduleView(tables);
fs.writeFileSync('docs/출력테스트-시트자료.json', JSON.stringify(records, null, 2) + '\n');
console.log(JSON.stringify({ classes: view.classes.length, lessons: view.lessons.length, rooms: view.rooms.length, reservations: view.reservations.length, teachers: view.teachers.length, assignedClassSlots: records.ClassSubjects.length, status: view.status }));
