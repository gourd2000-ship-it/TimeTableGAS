const fs = require('node:fs');
function csv(file) {
  const data = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === '"' && quoted && data[i + 1] === '"') { cell += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && data[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (row.length || cell) rows.push([...row, cell]);
  if (quoted) throw new Error('CSV 따옴표를 확인하세요.');
  return rows;
}
const timetable = csv('docs/샘플 학급시간표.csv');
const other = csv('docs/샘플 교담 특별실 시간표.csv');
const days = ['월', '화', '수', '목', '금'];
const classes = {};
for (let r = 0; r < timetable.length; r++) for (const col of [0, 7, 14]) {
  const id = timetable[r][col]?.trim();
  if (!/^[1-6]-\d+$/.test(id ?? '')) continue;
  classes[id] = [];
  for (let offset = 1; offset <= 6; offset++) {
    const line = timetable[r + offset], period = Number(line?.[col]);
    if (!Number.isInteger(period) || period < 1) break;
    days.forEach((day, d) => { const cell = line[col + d + 1]?.trim(); if (cell) classes[id].push({ day, period, cell }); });
  }
}
const teachers = {};
for (const [col, name] of [[0, '정00'], [7, '이00'], [14, '주00'], [21, '윤00']]) {
  teachers[name] = [];
  for (const line of other.slice(2, col === 21 ? other.findIndex(row => row[0]?.trim() === '과학실') : 8)) {
    const period = line[col]?.startsWith('점심') && col === 21 ? 5 : Number(line[col]);
    if (!Number.isInteger(period) || period < 1) continue;
    days.forEach((day, d) => {
      const match = /^([1-6]-\d+)(?:\(([^)]*)\))?/.exec(line[col + d + 1]?.trim() ?? '');
      if (match) teachers[name].push({ day, period, classId: match[1], subject: col === 21 ? '체육' : match[2] });
    });
  }
}
const rooms = {};
for (let r = 0; r < other.length; r++) for (const col of [0, 7, 14]) {
  const name = other[r][col]?.trim();
  if (!['과학실', '컴퓨터실', '도서실', '강당', '운동장'].includes(name)) continue;
  rooms[name] = [];
  for (const line of other.slice(r + 2)) {
    if (['과학실', '컴퓨터실', '도서실', '강당', '운동장'].includes(line[col]?.trim())) break;
    const period = line[col]?.startsWith('점심') && name === '강당' ? 5 : Number(line[col]);
    if (!Number.isInteger(period) || period < 1) continue;
    days.forEach((day, d) => {
      const value = line[col + d + 1]?.trim() ?? '';
      if (/^[1-6]-\d+$/.test(value)) rooms[name].push({ day, period, classId: value });
    });
    if (period >= (name === '강당' || name === '운동장' ? 6 : 5)) break;
  }
}
const names = { 과: '과학', 영: '영어', 실: '실과', 체육: '체육' };
const teacherConflicts = [];
for (const [teacher, lessons] of Object.entries(teachers)) for (const lesson of lessons) {
  const slot = classes[lesson.classId]?.find(x => x.day === lesson.day && x.period === lesson.period);
  const expected = names[lesson.subject] ?? lesson.subject;
  if (!slot?.cell.startsWith(expected === '체육' ? '체' : expected)) teacherConflicts.push({ teacher, ...lesson, classCell: slot?.cell ?? null });
}
const result = { classes, teachers, rooms, teacherConflicts };
fs.writeFileSync('docs/출력테스트-표본.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ classes: Object.keys(classes).length, classSlots: Object.values(classes).reduce((n, c) => n + c.length, 0), teachers: Object.fromEntries(Object.entries(teachers).map(([k, v]) => [k, v.length])), rooms: Object.fromEntries(Object.entries(rooms).map(([k, v]) => [k, v.length])), teacherConflicts }, null, 2));
