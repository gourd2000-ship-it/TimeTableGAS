import type { createFixture } from './fixtures';
import { validateBells } from './school';
type Fixture = ReturnType<typeof createFixture>;
type Row = { key: string; value: string };
function rows(fixture: Fixture): Row[] {
  const classes = fixture.classes.map(x => ({ key: JSON.stringify(['class', x.id]), value: JSON.stringify(x) }));
  const bells = fixture.bells.map(x => ({ key: JSON.stringify(['bell', x.grade, x.day, x.period]), value: JSON.stringify(x) }));
  const targets = fixture.targets.map(x => ({ key: JSON.stringify(['target', x.grade, x.subject]), value: JSON.stringify(x) }));
  return [...classes, ...bells, ...targets];
}
export function planImport(existing: Fixture, incoming: Fixture) {
  const oldRows = rows(existing), newRows = rows(incoming);
  if (new Set(oldRows.map(x => x.key)).size !== oldRows.length || new Set(newRows.map(x => x.key)).size !== newRows.length) throw new Error('중복된 기초자료 키가 있습니다.');
  if (incoming.classes.some(x => !x.id || !x.name || !Number.isInteger(x.grade) || x.grade < 1) || incoming.targets.some(x => !x.subject || !Number.isInteger(x.grade) || !Number.isInteger(x.hours) || x.hours < 0)) throw new Error('기초자료의 값이 잘못되었습니다.');
  const groups = new Map<string, Fixture['bells']>();
  for (const bell of incoming.bells) { const key = JSON.stringify([bell.grade, bell.day]); groups.set(key, [...(groups.get(key) ?? []), bell]); }
  for (const group of groups.values()) validateBells(group);
  const prior = new Map(oldRows.map(x => [x.key, x.value])); const counts = { added: 0, changed: 0, same: 0 };
  const changes = newRows.map(row => { const previous = prior.get(row.key); const kind = previous === undefined ? 'added' : previous === row.value ? 'same' : 'changed'; counts[kind]++; return { ...row, kind }; });
  return { counts, changes };
}
function table(text: string, headers: string[]): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const result = lines.map(line => line.split('\t').map(value => value.trim()));
  if (!result.length || JSON.stringify(result[0]) !== JSON.stringify(headers) || result.slice(1).some(row => row.length !== headers.length)) throw new Error('붙여넣기 열 제목 또는 열 수를 확인하세요.');
  return result.slice(1);
}
function integer(value: string, min: number): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) throw new Error('숫자 값을 확인하세요.');
  return Number(value);
}
function minutes(value: string): number {
  const parts = /^(\d{1,2}):(\d{2})(?::00)?$/.exec(value);
  if (!parts || Number(parts[1]) > 23 || Number(parts[2]) > 59) throw new Error('시간은 시:분 형식이어야 합니다.');
  return Number(parts[1]) * 60 + Number(parts[2]);
}
export function parseWorkbookPaste(input: { classes: string; bells: string; targets: string }): Fixture {
  const classRows = table(input.classes, ['학년', '학급수']);
  const classes = classRows.flatMap(([g, count]) => { const grade = integer(g, 1), size = integer(count, 0); if (size > 100) throw new Error('학급 수가 너무 큽니다.'); return Array.from({ length: size }, (_, i) => ({ id: `${grade}-${i + 1}`, grade, name: `${grade}학년 ${i + 1}반` })); });
  const bells = table(input.bells, ['학년', '요일', '교시', '시작', '종료', '다음교시연속가능']).map(([g, day, p, start, end, consecutive]) => {
    if (!['월', '화', '수', '목', '금'].includes(day) || !['Y', 'N'].includes(consecutive)) throw new Error('요일 또는 연속 가능 여부를 확인하세요.');
    return { grade: integer(g, 1), day, period: integer(p, 1), start: minutes(start), end: minutes(end), consecutive: consecutive === 'Y' };
  });
  const targets = table(input.targets, ['학년', '과목', '주당시수']).map(([g, subject, h]) => ({ grade: integer(g, 1), subject, hours: integer(h, 0) }));
  const fixture = { classes, bells, targets };
  planImport({ classes: [], bells: [], targets: [] }, fixture); return fixture;
}
