import { callServer, latestOnly } from './request';
import { saveScheduleWithNotice } from './save-notice';
import type { scheduleView, ScheduleRequest } from '../server/schedule-write';
import { createTeacherBoard } from './teacher-board';
import { createRoomBoard } from './room-board';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Response = { ok: true; data: View } | { ok: false; message: string };
type Screen = 'school' | 'class' | 'periods' | 'lesson' | 'reservation' | 'print';
const el = (id: string) => document.getElementById(id)!;
const select = (name: string) => document.querySelector<HTMLSelectElement>(`#schedule-entry-form [name="${name}"]`)!;
function options(field: HTMLSelectElement, values: { id: string; name: string }[], empty?: string) {
  field.replaceChildren();
  if (empty !== undefined) { const option = document.createElement('option'); option.value = ''; option.textContent = empty; field.append(option); }
  for (const value of values) { const option = document.createElement('option'); option.value = value.id; option.textContent = value.name; field.append(option); }
}
function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return '요청을 처리하지 못했습니다. 다시 확인해 주세요.';
}
export function setupScheduleUI(onClassReturn: () => void, openPeriods: () => void, canLeavePeriods: () => boolean, openSchool: () => void, canLeaveSchool: () => boolean, openPrint: () => void, canOpenPrint: () => boolean) {
  let screen: Screen = 'class', view: View | undefined, pending: ScheduleRequest | undefined, busy = false, editing: string | undefined, filterId = '';
  const latest = latestOnly<Response>();
  const teacherBoard = createTeacherBoard(async data => { await save(data); });
  const roomBoard = createRoomBoard(save);
  const status = (message: string) => { el('schedule-status').textContent = message; };
  function render() {
    if (!view || screen === 'school' || screen === 'class' || screen === 'periods') return;
    editing = undefined; el('schedule-cancel').hidden = true; el('schedule-submit').textContent = '저장';
    const lesson = screen === 'lesson';
    el('schedule-title').textContent = lesson ? '교담 수업' : '특별실 배정';
    el('schedule-admin').hidden = !view.editable;
    el('schedule-entry-admin').hidden = !view.editable;
    el('teacher-board').hidden = !lesson;
    el('room-board').hidden = lesson;
    (el('schedule-existing') as HTMLDetailsElement).open = false;
    el('schedule-existing-title').textContent = lesson ? '기존 수업 상세 관리' : '특별실 배정 상세 관리';
    el('schedule-resource-title').textContent = lesson ? '교사 등록' : '특별실 등록';
    el('schedule-entry-title').textContent = lesson ? '교담 수업 배정' : '특별실 배정';
    el('schedule-capacity-label').hidden = lesson;
    el('schedule-room-label').hidden = lesson;
    el('schedule-subject-label').hidden = !lesson;
    el('schedule-teacher-label').hidden = !lesson;
    el('schedule-reservation-label').hidden = !lesson;
    if (lesson) teacherBoard.render(view);
    else roomBoard.render(view);
    options(select('roomId'), view.rooms);
    options(select('subjectId'), view.subjects);
    options(select('teacherIds'), view.teachers);
    options(select('classIds'), view.classes);
    const className = (id: string) => view!.classes.find(c => c.id === id)?.name ?? id;
    const roomName = (id: string) => view!.rooms.find(room => room.id === id)?.name ?? id;
    const time = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    const participantText = (p: { classId: string; day: string; period: number; length: number }) => {
      const grade = view!.classes.find(c => c.id === p.classId)?.grade;
      const first = view!.periods?.find(b => b.grade === grade && b.day === p.day && b.period === p.period);
      const last = view!.periods?.find(b => b.grade === grade && b.day === p.day && b.period === p.period + p.length - 1);
      return `${className(p.classId)} ${p.day} ${p.period}교시${p.length > 1 ? `부터 ${p.length}차시` : ''}${first && last ? ` ${time(first.start)}~${time(last.end)}` : ''}`;
    };
    options(select('reservationId'), view.reservations.map(item => ({ id: item.id, name: `${roomName(item.roomId)} · ${item.participants.map(participantText).join(', ')}` })), '연결하지 않음');
    const filter = el('schedule-filter') as HTMLSelectElement;
    options(filter, lesson ? view.teachers : view.rooms, '전체'); filter.value = filterId; if (filter.value !== filterId) filterId = '';
    const list = el('schedule-list'); list.replaceChildren();
    const entries = (lesson ? view.lessons : view.reservations).filter(entry => !filterId || ('teacherIds' in entry ? entry.teacherIds.includes(filterId) : entry.roomId === filterId)).sort((a, b) => {
      const day = (entry: typeof a) => ['월', '화', '수', '목', '금'].indexOf(entry.participants[0]?.day ?? '');
      const start = (entry: typeof a) => Math.min(...entry.participants.map(p => { const grade = view!.classes.find(c => c.id === p.classId)?.grade; return view!.periods?.find(b => b.grade === grade && b.day === p.day && b.period === p.period)?.start ?? p.period; }), Infinity);
      return day(a) - day(b) || start(a) - start(b);
    });
    if (!entries.length) { const empty = document.createElement('p'); empty.textContent = '등록된 내역이 없습니다.'; list.append(empty); }
    for (const entry of entries) {
      const article = document.createElement('article'), text = document.createElement('span');
      if ('subjectId' in entry) {
        const subject = view.subjects.find(s => s.id === entry.subjectId)?.name ?? entry.subjectId;
        const teachers = entry.teacherIds.map(id => view!.teachers.find(t => t.id === id)?.name ?? id).join(', ');
        const reservation = view.reservations.find(r => r.id === entry.reservationId);
        text.textContent = `${subject} · ${teachers} · ${entry.participants.map(participantText).join(', ')}${reservation ? ` · ${roomName(reservation.roomId)}` : ''}`;
      } else text.textContent = `${roomName(entry.roomId)} · ${entry.participants.map(participantText).join(', ')}`;
      article.append(text);
      if (view.editable) {
        const controls = document.createElement('span');
        const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = '수정';
        edit.addEventListener('click', () => {
          const first = entry.participants[0];
          if (!first || entry.participants.some(p => p.day !== first.day || p.period !== first.period || p.length !== first.length)) { status('참여 학급의 요일과 교시가 서로 다른 항목은 이 화면에서 수정할 수 없습니다.'); return; }
          editing = entry.id;
          const form = el('schedule-entry-form') as HTMLFormElement;
          (form.elements.namedItem('day') as HTMLSelectElement).value = first.day;
          (form.elements.namedItem('period') as HTMLInputElement).value = String(first.period);
          (form.elements.namedItem('length') as HTMLInputElement).value = String(first.length);
          for (const option of Array.from(select('classIds').options)) option.selected = entry.participants.some(p => p.classId === option.value);
          if ('subjectId' in entry) {
            select('subjectId').value = entry.subjectId; select('reservationId').value = entry.reservationId;
            for (const option of Array.from(select('teacherIds').options)) option.selected = entry.teacherIds.includes(option.value);
          } else select('roomId').value = entry.roomId;
          el('schedule-submit').textContent = '수정 저장'; el('schedule-cancel').hidden = false;
          status('변경할 내용을 입력하고 수정 저장을 눌러 주세요.'); form.scrollIntoView({ block: 'nearest' });
        });
        const button = document.createElement('button'); button.type = 'button'; button.textContent = '삭제';
        button.addEventListener('click', () => {
          const message = lesson ? '교담교사와 삭제를 협의했습니까? 연결된 특별실 배정은 유지됩니다.' : '이 배정을 삭제하시겠습니까?';
          if (!window.confirm(message)) return;
          void save(lesson ? { kind: 'deleteLesson', targetId: entry.id, consulted: true } : { kind: 'deleteReservation', targetId: entry.id });
        });
        controls.append(edit, button); article.append(controls);
      }
      list.append(article);
    }
    status(`${view.editable ? '담당자 편집 가능' : '조회 전용'} · 버전 ${view.version}`);
  }
  async function refresh(saved?: View) {
    if (!saved) status('자료를 불러오는 중입니다.');
    try {
      const response = await latest(async () => saved ? { ok: true, data: saved } : callServer<Response>('getScheduleData'));
      if (!response) return false;
      if (!response.ok) { status(response.message); return false; }
      view = response.data; render(); return true;
    } catch (error) { status(errorMessage(error)); return false; }
  }
  async function save(data: Record<string, unknown>) {
    if (!view?.editable || busy) return false;
    if (pending) { status('이전 저장 결과를 확인해야 합니다. 최신 자료를 불러와 주세요.'); return false; }
    const request = { ...data, id: crypto.randomUUID(), baseVersion: view.version } as ScheduleRequest;
    pending = request; busy = true;
    el('schedule-admin').setAttribute('inert', ''); el('schedule-entry-admin').setAttribute('inert', ''); el('teacher-board').setAttribute('inert', ''); el('room-board').setAttribute('inert', ''); status('저장 중입니다.');
    try {
      const label = request.kind === 'teacher' ? '교담교사' : request.kind === 'room' ? '특별실'
        : ['specialistCard', 'updateSpecialistCard', 'deleteSpecialistCard'].includes(request.kind) ? '교담 카드'
        : screen === 'lesson' ? '교담 수업' : '특별실 배정';
      const loaded = await saveScheduleWithNotice(label, request, () => { pending = undefined; }, refresh);
      if (loaded) status('저장했습니다.');
      return true;
    } catch (error) {
      status(`${errorMessage(error)} 저장 결과가 불확실하면 최신 자료를 불러와 확인하세요.`);
      return false;
    } finally { busy = false; el('schedule-admin').removeAttribute('inert'); el('schedule-entry-admin').removeAttribute('inert'); el('teacher-board').removeAttribute('inert'); el('room-board').removeAttribute('inert'); }
  }
  document.querySelectorAll<HTMLButtonElement>('nav [data-screen]').forEach(button => button.addEventListener('click', () => {
    if (busy || pending) { status('최신 자료를 불러와 저장 결과를 확인해 주세요.'); return; }
    if (!canLeavePeriods() || !canLeaveSchool()) return;
    const next = button.dataset.screen as Screen;
    if (next === 'print' && !canOpenPrint()) return;
    screen = next; filterId = ''; document.querySelectorAll('nav [data-screen]').forEach(item => item.removeAttribute('aria-current')); button.setAttribute('aria-current', 'page');
    el('class-screen').hidden = next !== 'class'; el('school-screen').hidden = next !== 'school'; el('period-screen').hidden = next !== 'periods'; el('print-screen').hidden = next !== 'print'; el('schedule-screen').hidden = next === 'school' || next === 'class' || next === 'periods' || next === 'print';
    if (next === 'school') openSchool(); else if (next === 'class') onClassReturn(); else if (next === 'periods') openPeriods(); else if (next === 'print') openPrint(); else void refresh();
  }));
  el('schedule-refresh').addEventListener('click', async () => {
    if (busy || (pending && !window.confirm('현재 저장된 자료를 불러와 이전 요청의 결과를 확인할까요?'))) return;
    busy = true; try { if (await refresh()) pending = undefined; } finally { busy = false; }
  });
  el('schedule-resource-form').addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget as HTMLFormElement, values = new FormData(form);
    const name = String(values.get('name') ?? '').trim();
    void save(screen === 'lesson' ? { kind: 'teacher', name } : { kind: 'room', name, capacity: Number(values.get('capacity')) });
  });
  el('schedule-entry-form').addEventListener('submit', event => {
    event.preventDefault(); const form = event.currentTarget as HTMLFormElement, values = new FormData(form);
    const base = { classIds: values.getAll('classIds').map(String), day: String(values.get('day')), period: Number(values.get('period')), length: Number(values.get('length')) };
    if (editing && screen === 'lesson' && !window.confirm('교담교사와 수업 변경을 협의했습니까?')) return;
    void save(screen === 'lesson' ? { ...base, kind: editing ? 'updateLesson' : 'lesson', ...(editing ? { targetId: editing, consulted: true } : {}), subjectId: String(values.get('subjectId')), teacherIds: values.getAll('teacherIds').map(String), reservationId: String(values.get('reservationId') ?? '') } : { ...base, kind: editing ? 'updateReservation' : 'reservation', ...(editing ? { targetId: editing } : {}), roomId: String(values.get('roomId')) });
  });
  el('schedule-cancel').addEventListener('click', () => { if (!busy && view) render(); });
  el('schedule-filter').addEventListener('change', () => { if (!busy && !pending && view) { filterId = (el('schedule-filter') as HTMLSelectElement).value; render(); } });
}
