import { callServer } from './request';
import { saveScheduleWithNotice } from './save-notice';
import type { scheduleView } from '../server/schedule-write';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Response = { ok: true; data: View } | { ok: false; message: string };
type Period = { start: number; end: number; consecutive: boolean };
type Request = { id: string; baseVersion: number; kind: 'updateWeekPeriods'; grade: number; weeklyTarget: number; days: { day: string; periods: Period[]; lunch: { afterPeriod: number; start: number; end: number } | null }[] };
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
function defaultPeriod(period: number): Period {
  const start = period === 4 ? 690 : period < 4 ? 540 + (period - 1) * 50 : 780 + (period - 5) * 50;
  return { start, end: start + 40, consecutive: period !== 4 };
}
export function setupPeriodUI() {
  let view: View | undefined, activeGrade = 0, snapshot = '', pending: Request | undefined, busy = false;
  const status = (message: string) => { el('period-status').textContent = message; };
  function current() {
    return { weeklyTarget: field('period-target').value, rows: Array.from(el('period-rows').querySelectorAll<HTMLTableRowElement>('tbody tr')).map(row => ({
      start: row.querySelector<HTMLInputElement>('[name=start]')!.value,
      end: row.querySelector<HTMLInputElement>('[name=end]')!.value,
      consecutive: row.querySelector<HTMLInputElement>('[name=consecutive]')!.checked,
      active: days.map(day => row.querySelector<HTMLInputElement>(`[data-day="${day}"]`)!.checked),
      forceStart: row.dataset.forceStart === 'true',
      forceEnd: row.dataset.forceEnd === 'true',
      forceTimes: row.dataset.forceTimes === 'true'
    })), separateLunch: field('period-lunch-separate').checked, lunches: days.map(day => { const row = field('period-lunch-separate').checked ? el('period-lunches').querySelector<HTMLElement>(`[data-day="${day}"]`) : el('period-lunch-common').querySelector<HTMLElement>('.lunch-day'); return { afterPeriod: row?.querySelector<HTMLSelectElement>('select')?.value ?? '', start: row?.querySelector<HTMLInputElement>('[name=lunchStart]')?.value ?? '', end: row?.querySelector<HTMLInputElement>('[name=lunchEnd]')?.value ?? '' }; }) };
  }
  function dirty() { return snapshot !== '' && JSON.stringify(current()) !== snapshot; }
  function summary() {
    if (!view || !activeGrade) return;
    const rows = current().rows, counts = days.map((day, index) => ({ day, count: rows.filter(row => row.active[index]).length }));
    const total = counts.reduce((sum, item) => sum + item.count, 0), target = Number(field('period-target').value);
    el('period-summary').textContent = `${counts.map(item => `${item.day} ${item.count}교시`).join(' · ')} | 주당 ${total}교시 / 목표 ${field('period-target').value || '미설정'}교시${field('period-target').value === '' ? '' : total === target ? ' (일치)' : ` (${total > target ? '초과' : '부족'} ${Math.abs(total - target)}교시)`}`;
  }
  function addRow(period: number, initial: Period, active: boolean[], differs: boolean) {
    const tbody = el('period-rows').querySelector('tbody')!;
    const row = tbody.insertRow(); row.dataset.period = String(period);
    row.dataset.baseline = JSON.stringify({ start: format(initial.start), end: format(initial.end), consecutive: initial.consecutive });
    const label = document.createElement('th'); label.scope = 'row'; label.textContent = `${period}교시`; row.append(label);
    for (const [name, title, value] of [['start', '시작', initial.start], ['end', '종료', initial.end]] as const) {
      const cell = row.insertCell(), input = document.createElement('input');
      input.type = value === 1440 ? 'text' : 'time'; input.name = name; input.value = format(value); input.required = true; input.step = '300';
      input.setAttribute('aria-label', `${period}교시 ${title}`); cell.append(input);
      if (name === 'start') {
        row.dataset.lastAutoStart = input.value;
        const updateEnd = () => {
          if (!input.value || input.value === row.dataset.lastAutoStart) return;
          let start: number;
          try { start = parse(input.value); } catch { return; }
          row.dataset.lastAutoStart = input.value; row.dataset.forceStart = 'true';
          if (start + 40 > 1440) { status('시작시간에서 40분 후가 자정을 넘습니다. 시간을 확인해 주세요.'); return; }
          const end = row.querySelector<HTMLInputElement>('[name=end]');
          if (!end) return;
          end.type = start + 40 === 1440 ? 'text' : 'time'; end.step = '300'; end.value = format(start + 40); row.dataset.forceEnd = 'true';
          end.classList.remove('period-time-glow'); void end.offsetWidth; end.classList.add('period-time-glow');
        };
        input.addEventListener('input', updateEnd); input.addEventListener('change', updateEnd);
      } else input.addEventListener('animationend', () => input.classList.remove('period-time-glow'));
    }
    const consecutiveCell = row.insertCell(), consecutive = document.createElement('input'); consecutive.type = 'checkbox'; consecutive.name = 'consecutive'; consecutive.checked = initial.consecutive;
    consecutive.setAttribute('aria-label', `${period}교시 다음 교시와 연속 가능`); consecutiveCell.append(consecutive);
    for (const [index, day] of days.entries()) {
      const cell = row.insertCell(), wrapper = document.createElement('label'), checkbox = document.createElement('input');
      wrapper.className = 'period-toggle'; checkbox.type = 'checkbox'; checkbox.dataset.day = day; checkbox.checked = active[index]; checkbox.setAttribute('aria-label', `${day} ${period}교시 운영`);
      const text = document.createElement('span'); text.textContent = '운영'; wrapper.append(checkbox, text); cell.append(wrapper);
    }
    if (differs) label.title = '요일별 설정이 다릅니다. 바꾸지 않은 값은 요일별로 유지됩니다.';
  }
  function showSelection() {
    if (!view || !activeGrade) return;
    const periods = view.periods.filter(p => p.grade === activeGrade);
    const target = view.weeklyTargets.find(item => item.grade === activeGrade)?.target ?? periods.length;
    field('period-target').value = String(target); el('period-rows').replaceChildren();
    const table = document.createElement('table'); table.className = 'period-grid';
    const head = table.createTHead().insertRow();
    for (const label of ['교시', '시작', '종료', '연속 가능', ...days]) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; head.append(th); }
    table.createTBody(); el('period-rows').append(table);
    const max = Math.max(6, ...periods.map(p => p.period)), differing: number[] = [];
    for (let number = 1; number <= max; number++) {
      const matches = days.flatMap(day => periods.filter(p => p.day === day && p.period === number));
      const initial = matches[0] ?? defaultPeriod(number);
      const differs = matches.some(p => p.start !== initial.start || p.end !== initial.end || p.consecutive !== initial.consecutive);
      if (differs) differing.push(number);
      addRow(number, initial, days.map(day => matches.some(p => p.day === day)), differs);
    }
    el('period-differences').textContent = differing.length ? `${differing.join(', ')}교시는 요일별 설정이 다릅니다. 변경하지 않은 시간과 연속 여부는 기존 값을 유지합니다. 왼쪽 값을 바꾸면 해당 항목이 모든 운영 요일에 적용됩니다.` : '';
    const lunchRoot = el('period-lunches'), commonRoot = el('period-lunch-common'), separate = field('period-lunch-separate'); lunchRoot.replaceChildren(); commonRoot.replaceChildren();
    const existingLunches = days.map(day => (view!.lunches ?? []).find(item => item.grade === activeGrade && item.day === day));
    const comparable = existingLunches.map(item => item ? JSON.stringify([item.afterPeriod, item.start, item.end]) : '');
    separate.checked = new Set(comparable).size > 1;
    function createLunch(day: string, existing: typeof existingLunches[number]) {
      const common = day === '공통', row = document.createElement('div'); row.className = 'lunch-day'; row.dataset.day = day;
      const title = document.createElement('strong'); title.textContent = common ? '월~금' : `${day}요일`; row.append(title);
      const placement = document.createElement('select'); placement.setAttribute('aria-label', common ? '공통 점심 교시' : `${day}요일 점심 교시`);
      const none = document.createElement('option'); none.value = ''; none.textContent = '미설정'; placement.append(none);
      for (let n = 1; n <= max; n++) { const option = document.createElement('option'); option.value = String(n); option.textContent = `${n}교시 후`; placement.append(option); }
      placement.value = existing ? String(existing.afterPeriod) : '';
      const start = document.createElement('input'), end = document.createElement('input'); start.type = end.type = 'time'; start.step = end.step = '300'; start.name = 'lunchStart'; end.name = 'lunchEnd';
      start.setAttribute('aria-label', common ? '공통 점심 시작' : `${day}요일 점심 시작`); end.setAttribute('aria-label', common ? '공통 점심 종료' : `${day}요일 점심 종료`);
      start.value = existing ? format(existing.start) : ''; end.value = existing ? format(existing.end) : '';
      const enable = () => { const inactive = common ? separate.checked : !separate.checked; placement.disabled = inactive; start.disabled = end.disabled = inactive || !placement.value; start.required = end.required = !inactive && !!placement.value; };
      placement.addEventListener('change', () => {
        if (placement.value) {
          const n = Number(placement.value), bell = periods.find(p => (common || p.day === day) && p.period === n), next = periods.find(p => (common ? p.day === bell?.day : p.day === day) && p.period === n + 1);
          const fieldEnd = el('period-rows').querySelector<HTMLInputElement>(`tr[data-period="${n}"] [name=end]`);
          const fieldNext = el('period-rows').querySelector<HTMLInputElement>(`tr[data-period="${n + 1}"] [name=start]`);
          const startMinutes = bell?.end ?? (fieldEnd?.value ? parse(fieldEnd.value) : 720), nextMinutes = next?.start ?? (fieldNext?.value ? parse(fieldNext.value) : startMinutes + 40);
          start.value = format(startMinutes); end.value = format(nextMinutes - startMinutes >= 30 ? nextMinutes : Math.min(1439, startMinutes + 40));
        } else { start.value = ''; end.value = ''; }
        enable();
      });
      row.append(placement, start, document.createTextNode(' ~ '), end); (common ? commonRoot : lunchRoot).append(row); return { placement, start, end, enable };
    }
    const common = createLunch('공통', existingLunches.find(Boolean));
    const daily = days.map((day, index) => createLunch(day, existingLunches[index]));
    const setMode = () => { commonRoot.hidden = separate.checked; lunchRoot.hidden = !separate.checked; common.enable(); daily.forEach(row => row.enable()); };
    separate.onchange = () => {
      if (separate.checked && daily.every(row => !row.placement.value) && common.placement.value) for (const row of daily) { row.placement.value = common.placement.value; row.start.value = common.start.value; row.end.value = common.end.value; }
      setMode();
    };
    setMode();
    snapshot = JSON.stringify(current()); summary();
  }
  async function load(saved?: View) {
    if (!saved) status('설정을 불러오는 중입니다.');
    try {
      const result: Response = saved ? { ok: true, data: saved } : await callServer<Response>('getScheduleData');
      if (!result.ok) { status(result.message); return false; }
      view = result.data; const gradeSelect = dropdown('period-grade'); const grades = [...new Set([1, 2, 3, 4, 5, 6, ...view.classes.map(c => c.grade), ...view.periods.map(p => p.grade), ...view.weeklyTargets.map(t => t.grade)])].sort((a, b) => a - b);
      gradeSelect.replaceChildren(); for (const grade of grades) { const option = document.createElement('option'); option.value = String(grade); option.textContent = `${grade}학년`; gradeSelect.append(option); }
      activeGrade = grades.includes(activeGrade) ? activeGrade : grades[0]; gradeSelect.value = String(activeGrade);
      (el('period-fields') as HTMLFieldSetElement).disabled = !view.editable;
      (el('period-save') as HTMLButtonElement).hidden = !view.editable;
      showSelection(); status(view.editable ? '교시별 시간과 요일을 설정하고 저장해 주세요.' : '조회 전용입니다.'); return true;
    } catch (error) { status(error && typeof error === 'object' && 'message' in error ? String(error.message) : '설정을 불러오지 못했습니다.'); return false; }
  }
  dropdown('period-grade').addEventListener('change', () => {
    if (dirty() && !window.confirm('저장하지 않은 시정 변경을 버리고 이동할까요?')) { dropdown('period-grade').value = String(activeGrade); return; }
    activeGrade = Number(dropdown('period-grade').value); showSelection();
  });
  el('period-form').addEventListener('input', summary);
  el('period-add').addEventListener('click', () => {
    const number = current().rows.length + 1, defaults = defaultPeriod(number);
    if (number > 20 || defaults.end > 1440) { status('더 이상 교시를 추가할 수 없습니다.'); return; }
    addRow(number, defaults, days.map(() => false), false); summary();
  });
  el('period-remove').addEventListener('click', () => { el('period-rows').querySelector('tbody')?.lastElementChild?.remove(); summary(); });
  el('period-defaults').addEventListener('click', () => {
    el('period-rows').querySelectorAll<HTMLTableRowElement>('tbody tr').forEach((row, index) => {
      const defaults = defaultPeriod(index + 1);
      if (defaults.end > 1440) return;
      const start = row.querySelector<HTMLInputElement>('[name=start]')!, end = row.querySelector<HTMLInputElement>('[name=end]')!;
      start.type = 'time'; end.type = defaults.end === 1440 ? 'text' : 'time'; start.value = format(defaults.start); end.value = format(defaults.end);
      row.dataset.lastAutoStart = start.value;
      row.querySelector<HTMLInputElement>('[name=consecutive]')!.checked = defaults.consecutive; row.dataset.forceTimes = 'true';
    });
    status('기본 시간을 적용했습니다. 저장하면 운영 중인 요일에 반영됩니다.');
  });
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
        const rows = Array.from(el('period-rows').querySelectorAll<HTMLTableRowElement>('tbody tr'));
        const weekly = days.map((day, dayIndex) => {
          const activeRows = data.rows.map((row, index) => ({ ...row, index })).filter(row => row.active[dayIndex]);
          if (activeRows.some((row, index) => row.index !== index)) throw new Error(`${day}요일은 1교시부터 중간 교시 없이 선택해 주세요.`);
          const lunchData = data.lunches[dayIndex], lunch = lunchData.afterPeriod ? { afterPeriod: Number(lunchData.afterPeriod), start: parse(lunchData.start), end: parse(lunchData.end) } : null;
          return { day, lunch, periods: activeRows.map(row => {
            const old = view!.periods.find(p => p.grade === activeGrade && p.day === day && p.period === row.index + 1);
            const baseline = JSON.parse(rows[row.index].dataset.baseline!) as { start: string; end: string; consecutive: boolean };
            return { start: old && !row.forceTimes && !row.forceStart && row.start === baseline.start ? old.start : parse(row.start), end: old && !row.forceTimes && !row.forceEnd && row.end === baseline.end ? old.end : parse(row.end), consecutive: old && !row.forceTimes && row.consecutive === baseline.consecutive ? old.consecutive : row.consecutive };
          }) };
        });
        pending = { id: crypto.randomUUID(), baseVersion: view.version, kind: 'updateWeekPeriods', grade: activeGrade, weeklyTarget, days: weekly };
      }
      busy = true; (el('period-fields') as HTMLFieldSetElement).disabled = true; (el('period-save') as HTMLButtonElement).disabled = true; status('시정을 저장하고 있습니다.');
      const loaded = await saveScheduleWithNotice('학년별 시정', pending, () => { pending = undefined; }, load);
      if (loaded) status('시정을 저장했습니다.');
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
