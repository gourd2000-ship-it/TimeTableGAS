import { callServer, latestOnly } from './request';
import { saveWithNotice } from './save-notice';
import { recordStartup } from './load-history';
import { setupPrintUI } from './print-ui';
import { summarizeWeek } from '../domain/week';
import { parseWorkbookPaste } from '../domain/import';
import { setupScheduleUI } from './schedule-ui';
import { setupPeriodUI } from './period-ui';
import { setupSchoolUI } from './school-ui';
import { setupTargetUI } from './target-ui';
type Class = { id: string; name: string; grade: number };
type Result<T> = { ok: true; version: number; data: T } | { ok: false; message: string };
type Slot = { day: string; period: number; subject: string | null; locked: boolean; reservation: string | null };
type Timetable = { target: Class; bells: { day: string; period: number; start: number; end: number }[]; targets: { id?: string; subject: string; hours: number }[]; version: number; editable?: boolean; slots?: Slot[]; classRevision?: string };
const byId = (id: string) => document.getElementById(id)!;
const select = byId('classes') as HTMLSelectElement;
const loadLatest = latestOnly<Result<Timetable>>();
const saveButton = byId('save') as HTMLButtonElement;
const reloadButton = byId('reload') as HTMLButtonElement;
(byId('import-year') as HTMLInputElement).value = String(new Date().getFullYear());
let current: Timetable | undefined;
let original: Slot[] = [];
let draft: Slot[] = [];
let selectedClass = '';
let pending: { id: string; classId: string; baseVersion: number; classRevision: string; changes: { day: string; period: number; before: string | null; after: string | null }[] } | undefined;
let saving = false;
let draggingSubject: string | undefined;
function dirty() { return draft.some((slot, i) => slot.subject !== original[i]?.subject); }
function state(message: string) { byId('status').textContent = message; }
function renderSummary(data: Timetable) {
  const totals = summarizeWeek(data.bells.map(bell => ({
    operating: true,
    subject: draft.find(slot => slot.day === bell.day && slot.period === bell.period)?.subject ?? undefined
  })), Object.fromEntries(data.targets.map(t => [t.id ?? t.subject, t.hours])));
  byId('summary').textContent = `운영 ${totals.operating}칸 · 미배정 ${totals.empty}칸`;
  const list = byId('subjects'); list.replaceChildren();
  for (const target of data.targets) {
    const count = totals.subjects[target.id ?? target.subject];
    const card = document.createElement('div'); card.className = 'subject';
    if (count.target !== null && count.assigned >= count.target) card.classList.add('subject-complete');
    card.textContent = `${target.subject} · 배정 ${count.assigned} / 목표 ${target.hours}차시${count.excess ? ` · 초과 ${count.excess}` : count.remaining ? ` · 남음 ${count.remaining}` : ''}`;
    if (data.editable && target.id) {
      const subjectId = target.id;
      card.draggable = true;
      card.classList.add('subject-draggable');
      card.title = `${target.subject} 카드를 시간표의 교시 칸으로 끌어다 놓으세요`;
      card.addEventListener('dragstart', event => {
        if (saving || pending || current !== data || !event.dataTransfer) { event.preventDefault(); return; }
        draggingSubject = subjectId;
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('text/plain', subjectId);
      });
      card.addEventListener('dragend', () => { draggingSubject = undefined; document.querySelectorAll('.drop-active').forEach(element => element.classList.remove('drop-active')); });
    }
    list.append(card);
  }
}
function render(data: Timetable) {
  current = data; original = (data.slots ?? []).map(slot => ({ ...slot })); draft = original.map(slot => ({ ...slot }));
  saveButton.hidden = !data.editable; saveButton.disabled = true;
  byId('title').textContent = data.target.name;
  byId('version').textContent = `${data.slots ? '시트 자료' : '가상 자료'} · 초안 v${data.version}`;
  byId('edit-mode').textContent = data.editable ? '편집 가능' : '읽기 전용';
  byId('sheet-description').textContent = data.editable ? '왼쪽 과목 카드를 교시 칸에 끌어다 놓거나 과목을 선택한 뒤 저장해 주세요.' : data.slots ? '저장된 시간표를 조회하고 있습니다.' : '저장되지 않는 가상 자료입니다.';
  const days = ['월', '화', '수', '목', '금'];
  const table = document.createElement('table');
  const head = table.createTHead().insertRow(); ['교시', ...days].forEach(label => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); });
  const body = table.createTBody();
  for (let period = 1; period <= Math.max(0, ...data.bells.map(bell => bell.period)); period++) {
    const row = body.insertRow(); const th = document.createElement('th'); th.scope = 'row'; th.textContent = `${period}교시`; row.append(th);
    for (const day of days) {
      const td = row.insertCell(); const bell = data.bells.find(x => x.day === day && x.period === period); const slot = draft.find(x => x.day === day && x.period === period);
      if (!bell) { td.textContent = '수업 없음'; td.className = 'inactive'; continue; }
      const label = (id: string | null) => data.targets.find(t => t.id === id)?.subject ?? (id || '미배정');
      if (data.editable && slot && !slot.locked) {
        td.classList.add('drop-target'); td.dataset.day = day; td.dataset.period = String(period);
        const field = document.createElement('select'); field.setAttribute('aria-label', `${day} ${period}교시 과목`);
        const empty = document.createElement('option'); empty.value = ''; empty.textContent = '미배정'; field.append(empty);
        for (const target of data.targets) if (target.id) { const option = document.createElement('option'); option.value = target.id; option.textContent = target.subject; field.append(option); }
        field.value = slot.subject ?? '';
        field.addEventListener('change', () => { slot.subject = field.value || null; saveButton.disabled = !dirty(); renderSummary(data); state(dirty() ? '저장 전' : '변경 사항이 없습니다.'); });
        td.addEventListener('dragover', event => {
          if (!draggingSubject || saving || pending || current !== data) return;
          event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; td.classList.add('drop-active');
        });
        td.addEventListener('dragleave', event => { if (!td.contains(event.relatedTarget as Node | null)) td.classList.remove('drop-active'); });
        td.addEventListener('drop', event => {
          td.classList.remove('drop-active');
          const id = draggingSubject; draggingSubject = undefined;
          if (!id || saving || pending || current !== data || !data.targets.some(target => target.id === id)) return;
          event.preventDefault(); field.value = id; field.dispatchEvent(new Event('change', { bubbles: true }));
        });
        td.append(field);
      } else { td.textContent = slot ? label(slot.subject) + (slot.locked ? ' · 교담' : '') : '미배정'; }
      if (slot?.reservation) { const note = document.createElement('small'); note.className = 'room-hint'; note.textContent = `특별실 · ${slot.reservation}`; td.append(document.createElement('br'), note); }
    }
  }
  byId('timetable').replaceChildren(table);
  renderSummary(data);
  state(data.editable ? '시간표를 편집할 수 있습니다.' : '조회 전용 자료입니다.');
}
async function loadClass(): Promise<boolean> {
  const id = select.value; if (!id) { state('표시할 학급이 없습니다.'); byId('timetable').replaceChildren(); return false; }
  state('시간표를 불러오는 중입니다.'); byId('timetable').replaceChildren();
  try { const response = await loadLatest(() => callServer<Result<Timetable>>('getTimetable', id)); if (!response) return false; if (!response.ok) { state(response.message); return false; } selectedClass = id; render(response.data); return true; }
  catch { state('시간표를 불러오지 못했습니다. 다시 시도해 주세요.'); return false; }
}
type Bootstrap = { role: string; canManage?: boolean; classes: Class[]; version: number; needsSetup?: boolean; needsSchoolSetup?: boolean; firstTimetable?: Timetable };
const startup = byId('startup');
const retry = byId('startup-retry');
async function start(retrying = false) {
  const initial = !startup.hidden;
  const requested = performance.now();
  const started = retrying ? requested : 0;
  let requestMs: number | undefined, serverMs: number | undefined;
  function fail(message: string) {
    if (!initial) { state(message); return; }
    byId('role').textContent = '연결 확인 필요';
    byId('startup-message').textContent = message;
    retry.hidden = false;
    recordStartup('불러오기 실패', started, requestMs ?? performance.now() - requested, serverMs);
  }
  try {
    const response = await callServer<Result<Bootstrap> & { serverMs?: number }>('getBootstrap');
    requestMs = performance.now() - requested;
    serverMs = response.serverMs;
    if (!response.ok) { fail(response.message); return; }
    const data = response.data;
    byId('role').textContent = data.role === 'admin' ? '시간표 담당자' : data.role === 'teacher' ? '담임' : '교담';
    byId('school-nav').hidden = !(data.canManage ?? data.role === 'admin');
    byId('target-settings').hidden = !(data.canManage ?? data.role === 'admin');
    let label = retrying ? '재시도' : '첫 시간표';
    if (data.needsSchoolSetup || data.needsSetup) {
      label = '초기 설정';
      state(data.needsSchoolSetup ? '시간표 담당자가 먼저 학급·담임 설정을 완료해 주세요.' : '등록된 기초자료가 없습니다. 시간표 담당자가 기초자료를 등록해 주세요.');
    } else {
      select.replaceChildren(...data.classes.map(c => new Option(c.name, c.id)));
      const first = data.firstTimetable;
      if (initial && first && first.target.id === select.value && first.version === data.version) {
        selectedClass = select.value;
        render(first);
      } else if (!await loadClass()) {
        label = select.value ? '시간표 조회 실패' : '학급 없음';
      }
    }
    if (initial) {
      startup.hidden = true;
      document.querySelector('nav')!.hidden = false;
      document.querySelector('main')!.hidden = false;
      recordStartup(label, started, requestMs, serverMs);
    }
  } catch { fail('서버에 연결하지 못했습니다. 다시 시도해 주세요.'); }
}
retry.addEventListener('click', () => {
  retry.hidden = true;
  byId('role').textContent = '계정 확인 중';
  byId('startup-message').textContent = '계정과 시간표를 불러오는 중입니다.';
  void start(true);
});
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
    const loaded = await saveWithNotice('학급 시간표', async () => {
      const response = await callServer<Result<{ version: number }>>('saveSheetHomeroom', pending);
      if (!response.ok) throw new Error(response.message);
      pending = undefined; reloadButton.hidden = true;
    }, loadClass);
    if (loaded) state('저장됨');
    else reloadButton.hidden = false;
  } catch { state('저장 결과를 확인하지 못했습니다. 다시 저장하거나 현재 자료를 불러오세요.'); reloadButton.hidden = false; saveButton.disabled = false; }
  finally { saving = false; select.disabled = Boolean(pending); }
});
reloadButton.addEventListener('click', async () => {
  if (saving || !window.confirm('저장되지 않은 화면의 변경을 버리고 현재 저장된 자료를 불러올까요?')) return;
  reloadButton.disabled = true; saveButton.disabled = true;
  try {
    if (await loadClass()) { pending = undefined; reloadButton.hidden = true; select.disabled = false; state('현재 저장된 자료를 불러왔습니다.'); }
    else { saveButton.disabled = false; }
  } finally { reloadButton.disabled = false; }
});
void start();
const periodUI = setupPeriodUI();
const schoolUI = setupSchoolUI(() => { void start(); });
setupTargetUI(() => { if (selectedClass && !dirty() && !pending) void loadClass(); }, () => !dirty() && !pending && !saving);
const printUI = setupPrintUI();
setupScheduleUI(() => { if (dirty() || pending) state('저장하지 않은 변경이 있습니다.'); else if (selectedClass) void loadClass(); }, periodUI.open, periodUI.canLeave, schoolUI.open, schoolUI.canLeave, printUI.open, () => {
  if (saving || pending) { state('저장 결과를 먼저 확인해 주세요.'); return false; }
  return !dirty() || window.confirm('저장하지 않은 변경은 출력되지 않습니다. 마지막 저장본을 출력할까요?');
});
function importInput() {
  const get = (id: string) => (byId(id) as HTMLTextAreaElement).value;
  return { year: Number((byId('import-year') as HTMLInputElement).value), term: Number((byId('import-term') as HTMLSelectElement).value), classes: get('import-classes'), bells: get('import-bells'), targets: get('import-targets') };
}
byId('import-check').addEventListener('click', () => {
  try {
    const fixture = parseWorkbookPaste(importInput());
    const slots = fixture.classes.reduce((sum, c) => sum + fixture.bells.filter(b => b.grade === c.grade).length, 0);
    byId('import-result').textContent = `학급 ${fixture.classes.length}개 · 운영 ${slots}칸 · 시정 ${fixture.bells.length}건 · 시수 ${fixture.targets.length}건. 아직 저장되지 않았습니다.`;
  } catch (error) { byId('import-result').textContent = error instanceof Error ? error.message : '자료를 확인하세요.'; }
});
byId('import-save').addEventListener('click', async () => {
  const button = byId('import-save') as HTMLButtonElement;
  button.disabled = true; byId('import-result').textContent = '기초자료를 저장하고 있습니다.';
  try {
    await saveWithNotice('기초자료', async () => {
      const response = await callServer<{ classes: number; periods: number; targets: number }>('importInitialData', importInput());
      byId('import-result').textContent = `학급 ${response.classes}개, 시정 ${response.periods}건, 시수 ${response.targets}건을 저장했습니다. 화면을 새로고침해 주세요.`;
    });
  } catch (error) { byId('import-result').textContent = error instanceof Error ? error.message : '저장하지 못했습니다. 원본과 권한을 확인해 주세요.'; }
  finally { button.disabled = false; }
});
