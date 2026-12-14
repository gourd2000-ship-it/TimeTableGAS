import { callServer, latestOnly } from './request';
import { summarizeWeek } from '../domain/week';
import { parseWorkbookPaste, planImport } from '../domain/import';
import { createFixture } from '../domain/fixtures';
type Class = { id: string; name: string; grade: number };
type Result<T> = { ok: true; version: number; data: T } | { ok: false; message: string };
type Slot = { day: string; period: number; subject: string | null; locked: boolean; reservation: string | null };
type Timetable = { target: Class; bells: { day: string; period: number; start: number; end: number }[]; targets: { id?: string; subject: string; hours: number }[]; version: number; editable?: boolean; slots?: Slot[]; classRevision?: string };
const byId = (id: string) => document.getElementById(id)!;
const select = byId('classes') as HTMLSelectElement;
const loadLatest = latestOnly<Result<Timetable>>();
const saveButton = byId('save') as HTMLButtonElement;
let current: Timetable | undefined;
let original: Slot[] = [];
let draft: Slot[] = [];
let selectedClass = '';
let pending: { id: string; classId: string; baseVersion: number; classRevision: string; changes: { day: string; period: number; before: string | null; after: string | null }[] } | undefined;
let saving = false;
function dirty() { return draft.some((slot, i) => slot.subject !== original[i]?.subject); }
function state(message: string) { byId('status').textContent = message; }
function render(data: Timetable) {
  current = data; original = (data.slots ?? []).map(slot => ({ ...slot })); draft = original.map(slot => ({ ...slot }));
  saveButton.hidden = !data.editable; saveButton.disabled = true;
  byId('title').textContent = data.target.name;
  byId('version').textContent = `${data.slots ? '시험 자료' : '가상 자료'} · 초안 v${data.version}`;
  const days = ['월', '화', '수', '목', '금'];
  const table = document.createElement('table');
  const head = table.createTHead().insertRow(); ['교시', ...days].forEach(label => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); });
  const body = table.createTBody();
  for (let period = 1; period <= 6; period++) {
    const row = body.insertRow(); const th = document.createElement('th'); th.scope = 'row'; th.textContent = `${period}교시`; row.append(th);
    for (const day of days) {
      const td = row.insertCell(); const bell = data.bells.find(x => x.day === day && x.period === period); const slot = draft.find(x => x.day === day && x.period === period);
      if (!bell) { td.textContent = '수업 없음'; td.className = 'inactive'; continue; }
      const label = (id: string | null) => data.targets.find(t => t.id === id)?.subject ?? (id || '미배정');
      if (data.editable && slot && !slot.locked) {
        const field = document.createElement('select'); field.setAttribute('aria-label', `${day} ${period}교시 과목`);
        const empty = document.createElement('option'); empty.value = ''; empty.textContent = '미배정'; field.append(empty);
        for (const target of data.targets) if (target.id) { const option = document.createElement('option'); option.value = target.id; option.textContent = target.subject; field.append(option); }
        field.value = slot.subject ?? '';
        field.addEventListener('change', () => { slot.subject = field.value || null; saveButton.disabled = !dirty(); state(dirty() ? '저장 전' : '변경 사항이 없습니다.'); });
        td.append(field);
      } else { td.textContent = slot ? label(slot.subject) + (slot.locked ? ' · 교담' : '') : '미배정'; }
      if (slot?.reservation) { const note = document.createElement('small'); note.textContent = `예약 · ${slot.reservation}`; td.append(document.createElement('br'), note); }
    }
  }
  byId('timetable').replaceChildren(table);
  const totals = summarizeWeek(data.bells.map(() => ({ operating: true })), Object.fromEntries(data.targets.map(t => [t.subject, t.hours])));
  byId('summary').textContent = `운영 ${totals.operating}칸 · 미배정 ${totals.empty}칸`;
  const list = byId('subjects'); list.replaceChildren();
  for (const target of data.targets) { const card = document.createElement('div'); card.className = 'subject'; card.textContent = `${target.subject} · 목표 ${target.hours}차시`; list.append(card); }
  state(data.editable ? '시험 자료를 편집할 수 있습니다.' : '조회 전용 자료입니다.');
}
async function loadClass(): Promise<boolean> {
  const id = select.value; if (!id) { state('표시할 학급이 없습니다.'); byId('timetable').replaceChildren(); return false; }
  state('시간표를 불러오는 중입니다.'); byId('timetable').replaceChildren();
  try { const response = await loadLatest(() => callServer<Result<Timetable>>('getTimetable', id)); if (!response) return false; if (!response.ok) { state(response.message); return false; } selectedClass = id; render(response.data); return true; }
  catch { state('시간표를 불러오지 못했습니다. 다시 시도해 주세요.'); return false; }
}
async function start() {
  try {
    const response = await callServer<Result<{ role: string; classes: Class[]; version: number }>>('getBootstrap');
    if (!response.ok) { state(response.message); return; }
    byId('role').textContent = response.data.role === 'admin' ? '시간표 담당자' : response.data.role === 'teacher' ? '담임' : '교담';
    for (const c of response.data.classes) { const option = document.createElement('option'); option.value = c.id; option.textContent = c.name; select.append(option); }
    await loadClass();
  } catch { state('서버에 연결하지 못했습니다. 다시 시도해 주세요.'); }
}
select.addEventListener('change', () => {
  if (saving || pending || (dirty() && !window.confirm('저장하지 않은 변경을 버리고 이동하시겠습니까?'))) { select.value = selectedClass; return; }
  void loadClass();
});
window.addEventListener('beforeunload', event => { if (dirty() || pending || saving) { event.preventDefault(); event.returnValue = ''; } });
saveButton.addEventListener('click', async () => {
  if (!current?.editable || saving) return;
  if (!pending) {
    const changes = draft.flatMap((slot, i) => slot.subject === original[i].subject ? [] : [{ day: slot.day, period: slot.period, before: original[i].subject, after: slot.subject }]);
    if (!changes.length || !current.classRevision) return;
    pending = { id: crypto.randomUUID(), classId: current.target.id, baseVersion: current.version, classRevision: current.classRevision, changes };
  }
  saving = true; saveButton.disabled = true; select.disabled = true;
  byId('timetable').querySelectorAll('select').forEach(field => { field.disabled = true; });
  state('저장 중입니다.');
  try {
    const response = await callServer<Result<{ version: number }>>('saveSheetHomeroom', pending);
    if (!response.ok) { state('저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도하세요.'); saveButton.disabled = false; return; }
    pending = undefined; const loaded = await loadClass(); if (loaded) state('저장됨');
  } catch { state('저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도하세요.'); saveButton.disabled = false; }
  finally { saving = false; select.disabled = Boolean(pending); }
});
void start();
byId('import-check').addEventListener('click', () => {
  const get = (id: string) => (byId(id) as HTMLTextAreaElement).value;
  try {
    const fixture = parseWorkbookPaste({ classes: get('import-classes'), bells: get('import-bells'), targets: get('import-targets') });
    const plan = planImport(createFixture(), fixture);
    const slots = fixture.classes.reduce((sum, c) => sum + fixture.bells.filter(b => b.grade === c.grade).length, 0);
    byId('import-result').textContent = `신규 ${plan.counts.added}건 · 동일 ${plan.counts.same}건 · 수정 ${plan.counts.changed}건 · 학급 ${fixture.classes.length}개 · 운영 ${slots}칸. 저장되지 않았습니다.`;
  } catch (error) { byId('import-result').textContent = error instanceof Error ? error.message : '자료를 확인하세요.'; }
});
