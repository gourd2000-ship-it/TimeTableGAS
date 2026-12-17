import { callServer } from './request';
import { saveScheduleWithNotice } from './save-notice';
import type { scheduleView, ScheduleRequest } from '../server/schedule-write';
import { gradeTargetExamples as standards } from '../domain/grade-targets';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Response = { ok: true; data: View } | { ok: false; message: string };
type Target = { subjectId: string; name: string; hours: number };
export function setupTargetUI(onSaved: () => void, canSave: () => boolean) {
  const root = document.getElementById('target-settings') as HTMLDetailsElement, content = document.getElementById('target-content')!, status = document.getElementById('target-status')!;
  let view: View | undefined, grade = 0, items: Target[] = [], snapshot = '', pending: ScheduleRequest | undefined, busy = false;
  const message = (text: string) => { status.textContent = text; };
  function readItems(): Target[] {
    return Array.from(content.querySelectorAll<HTMLElement>('.target-row')).map(row => ({ subjectId: row.dataset.id!, name: row.querySelector<HTMLInputElement>('[name=name]')!.value.trim(), hours: Number(row.querySelector<HTMLInputElement>('[name=hours]')!.value) }));
  }
  function changed() { return snapshot !== JSON.stringify(readItems()); }
  function selectGrade() {
    if (!view) return;
    items = view.targets.filter(t => t.grade === grade).map(t => ({ subjectId: t.subjectId, name: view!.subjects.find(s => s.id === t.subjectId)?.name ?? t.subjectId, hours: t.hours }));
    render(); snapshot = JSON.stringify(readItems());
  }
  function render() {
    if (!view) return;
    content.replaceChildren();
    const form = document.createElement('form'); form.className = 'target-form';
    const label = document.createElement('label'); label.textContent = '학년 '; const select = document.createElement('select'); select.setAttribute('aria-label', '과목 설정 학년');
    for (const value of [...new Set(view.classes.map(c => c.grade))].sort((a, b) => a - b)) { const option = document.createElement('option'); option.value = String(value); option.textContent = `${value}학년`; select.append(option); }
    select.value = String(grade); select.disabled = !view.editable || busy || !!pending;
    select.addEventListener('change', () => { if (changed() && !window.confirm('저장하지 않은 과목 설정을 버리고 학년을 바꿀까요?')) { select.value = String(grade); return; } grade = Number(select.value); selectGrade(); }); label.append(select); form.append(label);
    const list = document.createElement('div'); list.className = 'target-list';
    for (const item of items) {
      const row = document.createElement('div'); row.className = 'target-row'; row.dataset.id = item.subjectId;
      const name = document.createElement('input'); name.name = 'name'; name.value = item.name; name.required = true; name.maxLength = 100; name.setAttribute('aria-label', '과목 이름'); name.readOnly = view.subjects.some(s => s.id === item.subjectId);
      const hours = document.createElement('input'); hours.name = 'hours'; hours.type = 'number'; hours.min = '0'; hours.max = '100'; hours.step = '1'; hours.required = true; hours.value = String(item.hours); hours.setAttribute('aria-label', `${item.name || '새 과목'} 주당 목표 시수`);
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '삭제'; remove.setAttribute('aria-label', `${item.name || '새 과목'} 삭제`); remove.addEventListener('click', () => { items = readItems().filter(t => t.subjectId !== item.subjectId); render(); });
      name.disabled = hours.disabled = remove.disabled = !view.editable || busy || !!pending; row.append(name, hours, remove); list.append(row);
    }
    form.append(list);
    const total = document.createElement('p'); const updateTotal = () => { total.textContent = `주당 목표 합계 ${readItems().reduce((sum, item) => sum + (Number.isFinite(item.hours) ? item.hours : 0), 0)}시간`; }; form.addEventListener('input', updateTotal); form.append(total);
    if (view.editable) {
      const reload = document.createElement('button'); reload.type = 'button'; reload.textContent = '최신 과목 설정 불러오기'; reload.disabled = busy;
      reload.addEventListener('click', async () => { if ((changed() || pending) && !window.confirm('화면의 변경을 버리고 저장된 과목 설정을 불러올까요?')) return; busy = true; try { if (await load()) pending = undefined; } finally { busy = false; render(); } });
      const add = document.createElement('button'); add.type = 'button'; add.textContent = '과목 추가'; add.disabled = busy || !!pending; add.addEventListener('click', () => { items = readItems(); items.push({ subjectId: crypto.randomUUID(), name: '', hours: 0 }); render(); });
      const preset = document.createElement('button'); preset.type = 'button'; preset.textContent = '현재 학년에 기준 예시 불러오기'; preset.disabled = busy || !!pending || !standards[grade]; preset.addEventListener('click', () => {
        if (readItems().length && !window.confirm('현재 학년의 과목 목록을 기준 예시로 바꿀까요? 저장 전까지 적용되지 않습니다.')) return;
        items = standards[grade].map(([name, hours]) => ({ subjectId: view!.subjects.find(subject => subject.name === name)?.id ?? crypto.randomUUID(), name, hours })); render();
        message('과목별 예시를 불러왔습니다. 기초시간표 주당 시수와 행사일에 편성할 시수를 확인해 조정해 주세요.');
      });
      const applyAll = document.createElement('button'); applyAll.type = 'button'; applyAll.textContent = '전체 학년에 기준 예시 바로 저장'; applyAll.disabled = busy || !!pending;
      applyAll.addEventListener('click', async () => {
        if (!view || !canSave()) { message('학급 시간표의 변경을 먼저 저장하거나 다시 불러와 주세요.'); return; }
        if (!window.confirm('1~6학년의 기존 과목·목표 시수를 기준 예시로 바꾸고 바로 저장할까요? 이미 사용 중인 과목은 보호됩니다.')) return;
        pending = { kind: 'applyGradeTargetExamples', id: crypto.randomUUID(), baseVersion: view.version }; busy = true; render(); message('전체 학년의 과목과 목표 시수를 저장하고 있습니다.');
        try { await saveTargets('전체 학년의 기준 시수를 저장했습니다.'); }
        catch (error) { message(`${error && typeof error === 'object' && 'message' in error ? String(error.message) : '저장 결과를 확인하지 못했습니다.'} 최신 설정을 다시 불러와 확인해 주세요.`); }
        finally { busy = false; render(); }
      });
      const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = '과목·시수 저장'; submit.disabled = busy || !!pending;
      form.append(add, preset, submit, applyAll, reload);
    }
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!view || busy || pending) return;
      if (!canSave()) { message('학급 시간표의 변경을 먼저 저장하거나 다시 불러와 주세요.'); return; }
      items = readItems(); if (!items.length) { message('과목을 하나 이상 입력해 주세요.'); return; }
      const targets = items.map(item => ({ ...item, subjectId: view!.subjects.find(s => s.name === item.name)?.id ?? item.subjectId }));
      pending = { kind: 'updateGradeTargets', id: crypto.randomUUID(), baseVersion: view.version, grade, targets };
      busy = true; render(); message('과목과 목표 시수를 저장하고 있습니다.');
      try { await saveTargets('과목과 목표 시수를 저장했습니다.'); }
      catch (error) { message(`${error && typeof error === 'object' && 'message' in error ? String(error.message) : '저장 결과를 확인하지 못했습니다.'} 최신 설정을 다시 불러와 확인해 주세요.`); }
      finally { busy = false; render(); }
    });
    content.append(form); updateTotal();
  }
  async function saveTargets(success: string) {
    if (!pending) return;
    const loaded = await saveScheduleWithNotice('과목·목표 시수', pending, () => { pending = undefined; }, load);
    if (loaded) { message(success); onSaved(); }
    else message('저장했지만 최신 설정을 불러오지 못했습니다. 다시 불러와 주세요.');
  }
  async function load(saved?: View) {
    if (!saved) message('과목 설정을 불러오는 중입니다.');
    try {
      const response: Response = saved ? { ok: true, data: saved } : await callServer<Response>('getScheduleData');
      if (!response.ok) { message(response.message); return false; }
      view = response.data; grade = view.classes.some(c => c.grade === grade) ? grade : view.classes[0]?.grade ?? 0;
      selectGrade(); message(view.editable ? '학년을 선택하여 과목과 주당 목표 시수를 설정하세요.' : '조회 전용입니다.'); return true;
    }
    catch { message('과목 설정을 불러오지 못했습니다.'); return false; }
  }
  root.addEventListener('toggle', () => { if (root.open && !view) void load(); });
  window.addEventListener('beforeunload', event => { if (root.open && view && (changed() || pending)) event.preventDefault(); });
}
