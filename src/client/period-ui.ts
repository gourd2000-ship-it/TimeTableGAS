import { callServer } from './request';
import type { scheduleView } from '../server/schedule-write';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Response = { ok: true; data: View } | { ok: false; message: string };
type Period = { start: number; end: number; consecutive: boolean };
type Request = { id: string; baseVersion: number; kind: 'updatePeriods'; grade: number; day: string; weeklyTarget: number; periods: Period[] };
const el = (id: string) => document.getElementById(id)!;
const field = (id: string) => el(id) as HTMLInputElement;
const dropdown = (id: string) => el(id) as HTMLSelectElement;
const days = ['월', '화', '수', '목', '금'];
const format = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
function parse(value: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m || Number(m[1]) > 24 || Number(m[2]) > 59 || (Number(m[1]) === 24 && Number(m[2]) !== 0)) throw new Error('시간은 09:00과 같은 형식으로 입력해 주세요.');
  return Number(m[1]) * 60 + Number(m[2]);
}
export function setupPeriodUI() {
  let view: View | undefined, activeGrade = 0, activeDay = '월', snapshot = '', pending: Request | undefined, busy = false;
  const status = (message: string) => { el('period-status').textContent = message; };
  function current() {
    return { weeklyTarget: field('period-target').value, periods: Array.from(el('period-rows').querySelectorAll<HTMLElement>('.period-row')).map(row => ({ start: row.querySelector<HTMLInputElement>('[name=start]')!.value, end: row.querySelector<HTMLInputElement>('[name=end]')!.value, consecutive: row.querySelector<HTMLInputElement>('[name=consecutive]')!.checked })) };
  }
  function dirty() { return snapshot !== '' && JSON.stringify(current()) !== snapshot; }
  function summary() {
    if (!view || !activeGrade) return;
    const counts = days.map(day => ({ day, count: day === activeDay ? el('period-rows').children.length : view!.periods.filter(p => p.grade === activeGrade && p.day === day).length }));
    const total = counts.reduce((sum, item) => sum + item.count, 0), target = Number(field('period-target').value);
    el('period-summary').textContent = `${counts.map(item => `${item.day} ${item.count}교시`).join(' · ')} | 주당 ${total}교시 / 목표 ${field('period-target').value || '미설정'}교시${field('period-target').value === '' ? '' : total === target ? ' (일치)' : ` (${total > target ? '초과' : '부족'} ${Math.abs(total - target)}교시)`}`;
  }
  function addRow(period: { start: string; end: string; consecutive: boolean }) {
    const row = document.createElement('div'); row.className = 'period-row';
    const title = document.createElement('strong'); title.textContent = `${el('period-rows').children.length + 1}교시`; row.append(title);
    for (const [name, label, value] of [['start', '시작', period.start], ['end', '종료', period.end]] as const) {
      const wrapper = document.createElement('label'); wrapper.textContent = label;
      const input = document.createElement('input'); input.name = name; input.value = value; input.placeholder = '09:00'; input.required = true; input.setAttribute('aria-label', `${title.textContent} ${label}`); wrapper.append(input); row.append(wrapper);
    }
    const label = document.createElement('label'); label.className = 'period-consecutive';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.name = 'consecutive'; checkbox.checked = period.consecutive; label.append(checkbox, '다음 교시와 연속 가능'); row.append(label);
    el('period-rows').append(row);
  }
  function showSelection() {
    if (!view || !activeGrade) return;
    const periods = view.periods.filter(p => p.grade === activeGrade && p.day === activeDay).sort((a, b) => a.period - b.period);
    const target = view.weeklyTargets.find(item => item.grade === activeGrade)?.target ?? view.periods.filter(p => p.grade === activeGrade).length;
    field('period-target').value = String(target); el('period-rows').replaceChildren();
    for (const p of periods) addRow({ start: format(p.start), end: format(p.end), consecutive: p.consecutive });
    snapshot = JSON.stringify(current()); summary();
  }
  async function load() {
    status('설정을 불러오는 중입니다.');
    try {
      const result = await callServer<Response>('getScheduleData');
      if (!result.ok) { status(result.message); return false; }
      view = result.data; const gradeSelect = dropdown('period-grade'); const grades = [...new Set([1, 2, 3, 4, 5, 6, ...view.classes.map(c => c.grade), ...view.periods.map(p => p.grade), ...view.weeklyTargets.map(t => t.grade)])].sort((a, b) => a - b);
      gradeSelect.replaceChildren(); for (const grade of grades) { const option = document.createElement('option'); option.value = String(grade); option.textContent = `${grade}학년`; gradeSelect.append(option); }
      activeGrade = grades.includes(activeGrade) ? activeGrade : (grades[0] ?? 0); gradeSelect.value = String(activeGrade); dropdown('period-day').value = activeDay;
      (el('period-fields') as HTMLFieldSetElement).disabled = !view.editable || !activeGrade;
      (el('period-save') as HTMLButtonElement).hidden = !view.editable || !activeGrade;
      if (!activeGrade) { snapshot = ''; status('먼저 학급을 등록해 주세요.'); return true; }
      showSelection(); status(view.editable ? '요일별 교시를 확인하고 수정할 수 있습니다.' : '조회 전용입니다.'); return true;
    } catch (error) { status(error && typeof error === 'object' && 'message' in error ? String(error.message) : '설정을 불러오지 못했습니다.'); return false; }
  }
  function changeSelection() {
    if (dirty() && !window.confirm('저장하지 않은 시정 변경을 버리고 이동할까요?')) { dropdown('period-grade').value = String(activeGrade); dropdown('period-day').value = activeDay; return; }
    activeGrade = Number(dropdown('period-grade').value); activeDay = dropdown('period-day').value; showSelection();
  }
  dropdown('period-grade').addEventListener('change', changeSelection); dropdown('period-day').addEventListener('change', changeSelection);
  el('period-form').addEventListener('input', summary);
  el('period-add').addEventListener('click', () => {
    const rows = current().periods; if (rows.length >= 20) { status('하루에 최대 20교시까지 설정할 수 있습니다.'); return; }
    let start = 540; try { if (rows.length) start = parse(rows[rows.length - 1].end) + 10; } catch { status('마지막 교시 종료 시간을 확인해 주세요.'); return; }
    if (start + 40 > 1440) { status('교시 시간을 추가할 수 없습니다.'); return; }
    addRow({ start: format(start), end: format(start + 40), consecutive: false }); summary();
  });
  el('period-remove').addEventListener('click', () => { el('period-rows').lastElementChild?.remove(); summary(); });
  el('period-reload').addEventListener('click', async () => {
    if (busy || ((dirty() || pending) && !window.confirm('화면의 변경을 버리고 저장된 설정을 다시 불러올까요?'))) return;
    busy = true; try { if (await load()) pending = undefined; } finally { busy = false; }
  });
  el('period-form').addEventListener('submit', async event => {
    event.preventDefault(); if (!view?.editable || busy || !activeGrade) return;
    try {
      if (!pending) {
        const data = current(), weeklyTarget = Number(data.weeklyTarget);
        if (data.weeklyTarget === '' || !Number.isInteger(weeklyTarget) || weeklyTarget < 0 || weeklyTarget > 100) throw new Error('주당 목표 수업시수를 확인해 주세요.');
        pending = { id: crypto.randomUUID(), baseVersion: view.version, kind: 'updatePeriods', grade: activeGrade, day: activeDay, weeklyTarget, periods: data.periods.map(p => ({ start: parse(p.start), end: parse(p.end), consecutive: p.consecutive })) };
      }
      busy = true; (el('period-fields') as HTMLFieldSetElement).disabled = true; (el('period-save') as HTMLButtonElement).disabled = true; status('시정을 저장하고 있습니다.');
      await callServer('saveScheduleEntry', pending); pending = undefined;
      if (await load()) status('시정을 저장했습니다.');
    } catch (error) { status(`${error && typeof error === 'object' && 'message' in error ? String(error.message) : '저장 결과를 확인하지 못했습니다.'} 다시 저장하거나 최신 설정을 불러와 주세요.`); }
    finally { busy = false; (el('period-save') as HTMLButtonElement).disabled = false; (el('period-fields') as HTMLFieldSetElement).disabled = Boolean(pending) || !view?.editable; }
  });
  return {
    open: () => { void load(); },
    canLeave: () => {
      if (el('period-screen').hidden) return true;
      if (busy || pending) { status('저장 결과를 확인하거나 최신 설정을 불러와 주세요.'); return false; }
      return !dirty() || window.confirm('저장하지 않은 시정 변경을 버리고 이동할까요?');
    }
  };
}
