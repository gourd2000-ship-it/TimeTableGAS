import { callServer } from './request';
import { saveWithNotice } from './save-notice';
import type { SchoolClass, SchoolSetupRequest } from '../server/school-setup';

type Response = { ok: true; data: { classes: SchoolClass[]; complete: boolean; version: number } } | { ok: false; message: string };
const el = (id: string) => document.getElementById(id)!;
export function setupSchoolUI(onSaved: () => void) {
  let classes: SchoolClass[] = [], version = 0, snapshot = '', busy = false, pending: SchoolSetupRequest | undefined;
  const drafts = new Map<string, SchoolClass>();
  const status = (value: string) => { el('school-status').textContent = value; };
  function readClasses() {
    return Array.from(el('school-classes').querySelectorAll<HTMLElement>('.school-class')).map(row => ({
      id: row.dataset.id!, grade: Number(row.dataset.grade), number: Number(row.dataset.number), name: row.dataset.name!,
      teacherName: row.querySelector<HTMLInputElement>('[name=teacherName]')!.value.trim(), email: row.querySelector<HTMLInputElement>('[name=email]')!.value.trim()
    }));
  }
  function value() { return JSON.stringify({ counts: Array.from(el('school-counts').querySelectorAll<HTMLInputElement>('input')).map(input => [input.dataset.grade, input.value]), classes: readClasses() }); }
  function dirty() { return snapshot !== '' && value() !== snapshot; }
  function renderRows(values: SchoolClass[]) {
    const container = el('school-classes'); container.replaceChildren();
    const groups = new Map<number, HTMLElement>();
    for (const c of [...values].sort((a, b) => a.grade - b.grade || a.number - b.number)) {
      let group = groups.get(c.grade);
      if (!group) {
        group = document.createElement('section'); group.className = 'school-grade';
        const heading = document.createElement('h3'); heading.textContent = `${c.grade}학년`; group.append(heading);
        groups.set(c.grade, group); container.append(group);
      }
      const row = document.createElement('div'); row.className = 'school-class'; row.dataset.id = c.id; row.dataset.grade = String(c.grade); row.dataset.number = String(c.number); row.dataset.name = c.name;
      const title = document.createElement('strong'); title.textContent = `${c.number}반`; row.append(title);
      for (const [name, caption, type, value] of [['teacherName', '담임 이름', 'text', c.teacherName], ['email', '담임 Google 계정 이메일', 'email', c.email]] as const) {
        const label = document.createElement('label'); label.textContent = caption; const input = document.createElement('input'); input.name = name; input.type = type; input.value = value; input.required = name === 'teacherName'; input.maxLength = name === 'email' ? 254 : 100; input.setAttribute('aria-label', `${c.name} ${caption}`); label.append(input); row.append(label);
      }
      group.append(row);
    }
    if (!values.length) { const note = document.createElement('p'); note.textContent = '학년별 학급 수를 입력하고 학급 수 반영을 눌러 주세요.'; container.append(note); }
  }
  function renderCounts() {
    const grades = [...new Set([1, 2, 3, 4, 5, 6, ...classes.map(c => c.grade)])].sort((a, b) => a - b), container = el('school-counts'); container.replaceChildren();
    for (const grade of grades) {
      const label = document.createElement('label'); label.textContent = `${grade}학년 학급 수`;
      const input = document.createElement('input'); input.type = 'number'; input.min = '0'; input.max = '100'; input.step = '1'; input.value = String(classes.filter(c => c.grade === grade).length); input.dataset.grade = String(grade); input.setAttribute('aria-label', `${grade}학년 학급 수`); label.append(input); container.append(label);
    }
  }
  async function load() {
    status('학급과 담임 정보를 불러오는 중입니다.');
    try {
      const response = await callServer<Response>('getSchoolSetup');
      if (!response.ok) { status(response.message); return false; }
      classes = response.data.classes.map(c => ({ ...c })); drafts.clear(); for (const c of classes) drafts.set(`${c.grade}:${c.number}`, { ...c }); version = response.data.version; renderCounts(); renderRows(classes); snapshot = value();
      status(response.data.complete ? '학급과 담임 설정이 완료되어 있습니다.' : '모든 학급의 담임 이름을 입력해 주세요. 계정은 선택 사항입니다.');
      return true;
    } catch (error) { status(error && typeof error === 'object' && 'message' in error ? String(error.message) : '설정을 불러오지 못했습니다.'); return false; }
  }
  el('school-apply-counts').addEventListener('click', () => {
    const current = readClasses(), result: SchoolClass[] = [];
    for (const c of current) drafts.set(`${c.grade}:${c.number}`, { ...c });
    const used = new Set([...drafts.values()].map(c => c.id));
    for (const input of Array.from(el('school-counts').querySelectorAll<HTMLInputElement>('input'))) {
      const count = Number(input.value), grade = Number(input.dataset.grade);
      if (input.value === '' || !Number.isInteger(count) || count < 0 || count > 100) { status('학급 수는 0부터 100까지 입력해 주세요.'); return; }
      for (let number = 1; number <= count; number++) {
        const old = drafts.get(`${grade}:${number}`);
        if (old) result.push(old);
        else { const preferred = `${grade}-${number}`, id = used.has(preferred) ? `class-${crypto.randomUUID()}` : preferred; used.add(id); result.push({ id, grade, number, name: `${grade}학년 ${number}반`, teacherName: '', email: '' }); }
      }
    }
    renderRows(result); status('학급 수를 반영했습니다. 모든 담임 정보를 입력한 뒤 저장해 주세요.');
  });
  el('school-test-fill').addEventListener('click', () => {
    for (const input of Array.from(el('school-counts').querySelectorAll<HTMLInputElement>('input'))) if (Number(input.dataset.grade) <= 6) input.value = String(Math.max(2, Number(input.value) || 0));
    el('school-apply-counts').click();
    for (const row of Array.from(el('school-classes').querySelectorAll<HTMLElement>('.school-class'))) {
      const name = row.querySelector<HTMLInputElement>('[name=teacherName]')!;
      if (!name.value.trim()) name.value = `${row.dataset.grade}학년 ${row.dataset.number}반 담임`;
    }
    status('학년별 최소 2개 학급과 예시 담임 이름을 입력했습니다. 확인 후 저장해 주세요.');
  });
  el('school-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return;
    try {
      if (!pending) {
        const next = readClasses(); if (!next.length) throw new Error('학급을 하나 이상 등록해 주세요.');
        for (const input of Array.from(el('school-counts').querySelectorAll<HTMLInputElement>('input'))) if (Number(input.value) !== next.filter(c => c.grade === Number(input.dataset.grade)).length) throw new Error('변경한 학급 수를 먼저 반영해 주세요.');
        pending = { id: crypto.randomUUID(), baseVersion: version, classes: next };
      }
      busy = true; (el('school-fields') as HTMLFieldSetElement).disabled = true; (el('school-save') as HTMLButtonElement).disabled = true; status('학급과 담임을 저장하고 있습니다.');
      const loaded = await saveWithNotice('학급·담임 설정', async () => {
        await callServer('saveSchoolSetup', pending); pending = undefined;
      }, load);
      if (loaded) { status('학급과 담임을 저장했습니다.'); onSaved(); }
    } catch (error) { status(`${error && typeof error === 'object' && 'message' in error ? String(error.message) : '저장 결과를 확인하지 못했습니다.'} 다시 저장하거나 현재 설정을 불러와 주세요.`); }
    finally { busy = false; (el('school-save') as HTMLButtonElement).disabled = false; (el('school-fields') as HTMLFieldSetElement).disabled = Boolean(pending); }
  });
  el('school-reload').addEventListener('click', async () => {
    if (busy || ((dirty() || pending) && !window.confirm('화면의 변경을 버리고 저장된 설정을 다시 불러올까요?'))) return;
    busy = true; try { if (await load()) pending = undefined; } finally { busy = false; (el('school-fields') as HTMLFieldSetElement).disabled = Boolean(pending); }
  });
  return { open: () => { void load(); }, canLeave: () => { if (el('school-screen').hidden) return true; if (busy || pending) { status('저장 결과를 확인하거나 현재 설정을 다시 불러와 주세요.'); return false; } return !dirty() || window.confirm('저장하지 않은 학급·담임 설정을 버리고 이동할까요?'); } };
}
