import type { scheduleView } from '../server/schedule-write';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Draft = { id: string; roomId: string; classId: string; day: string; period: number };
export function createRoomBoard(save: (data: Record<string, unknown>) => Promise<boolean>) {
  let roomId = '', selected = '';
  let drafts: Draft[] = [], latestView: View | undefined;
  const root = document.getElementById('room-board')!;
  const node = (tag: string, text = '') => { const item = document.createElement(tag); item.textContent = text; return item; };
  window.addEventListener('beforeunload', event => { if (drafts.length) event.preventDefault(); });
  function render(view: View) {
    latestView = view;
    drafts = drafts.filter(draft => !view.reservations.some(entry => entry.id === draft.id));
    root.replaceChildren();
    if (!view.rooms.some(room => room.id === roomId)) roomId = view.rooms[0]?.id ?? '';
    if (!view.classes.some(item => item.id === selected)) selected = '';
    const label = node('label', '특별실 선택 '), picker = document.createElement('select');
    picker.setAttribute('aria-label', '특별실 선택');
    for (const room of view.rooms) { const option = document.createElement('option'); option.value = room.id; option.textContent = room.name; picker.append(option); }
    picker.value = roomId; picker.addEventListener('change', () => { roomId = picker.value; render(view); }); label.append(picker); root.append(label);
    if (!roomId) { root.append(node('p', '특별실을 등록하면 시간표가 표시됩니다.')); return; }
    if (!view.periods.length) { root.append(node('p', '시간표를 표시하려면 먼저 학년별 시정을 설정해 주세요.')); return; }
    if (view.editable) {
      const controls = node('div'); controls.className = 'room-draft-controls';
      const button = document.createElement('button'); button.type = 'button'; button.textContent = '배정 저장'; button.disabled = !drafts.length;
      button.addEventListener('click', async () => { const entries = drafts.map(entry => ({ ...entry })); if (await save({ kind: 'reservationBatch', entries })) { const saved = new Set(entries.map(entry => entry.id)); drafts = drafts.filter(entry => !saved.has(entry.id)); if (latestView) render(latestView); } });
      controls.append(button, node('span', drafts.length ? `저장 전 배정 ${drafts.length}건 · 저장 버튼을 눌러 주세요` : '저장 전 배정이 없습니다.')); root.append(controls);
    }
    const layout = node('div'); layout.className = 'room-layout';
    const sidebar = node('aside'); sidebar.append(node('h2', '학급 카드'), node('p', '카드를 끌거나 선택한 뒤 시간표 칸을 누르세요.'));
    const cards = node('div'); cards.className = 'room-cards'; if (view.classes.length > 24) cards.classList.add('compact');
    for (const classroom of view.classes) {
      const card = document.createElement('button'); card.type = 'button'; card.className = 'room-card'; card.textContent = classroom.name;
      card.disabled = !view.editable; card.draggable = !!view.editable; card.setAttribute('aria-pressed', String(selected === classroom.id));
      card.addEventListener('click', () => { selected = classroom.id; render(view); });
      card.addEventListener('dragstart', event => { selected = classroom.id; event.dataTransfer?.setData('text/plain', classroom.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'; });
      cards.append(card);
    }
    sidebar.append(cards); layout.append(sidebar);
    const area = node('div'); area.className = 'table-wrap room-timetable'; area.append(node('h2', `${view.rooms.find(room => room.id === roomId)?.name} 시간표`));
    const table = document.createElement('table'); table.setAttribute('aria-label', `${view.rooms.find(room => room.id === roomId)?.name} 주간 시간표`); const head = table.createTHead().insertRow();
    for (const name of ['교시', '월', '화', '수', '목', '금']) { const th = node('th', name); th.setAttribute('scope', 'col'); head.append(th); }
    const body = table.createTBody();
    for (let period = 1; period <= Math.max(0, ...view.periods.map(item => item.period)); period++) {
      const row = body.insertRow(); row.append(node('th', `${period}교시`));
      for (const day of ['월', '화', '수', '목', '금']) {
        const cell = row.insertCell();
        const assign = (classId: string) => { if (view.editable && view.classes.some(c => c.id === classId) && !drafts.some(entry => entry.roomId === roomId && entry.classId === classId && entry.day === day && entry.period === period)) { drafts.push({ id: crypto.randomUUID(), roomId, classId, day, period }); render(view); } };
        if (view.editable) {
          cell.classList.add('drop-target'); cell.tabIndex = 0; cell.setAttribute('aria-label', `${day} ${period}교시 배정`);
          cell.addEventListener('dragover', event => { event.preventDefault(); cell.classList.add('drop-active'); });
          cell.addEventListener('dragleave', () => cell.classList.remove('drop-active'));
          cell.addEventListener('drop', event => { event.preventDefault(); cell.classList.remove('drop-active'); assign(event.dataTransfer?.getData('text/plain') || selected); });
          cell.addEventListener('click', event => { if (event.target === cell && selected) assign(selected); });
          cell.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && selected) { event.preventDefault(); assign(selected); } });
        }
        for (const entry of view.reservations.filter(item => item.roomId === roomId)) {
          for (const participant of entry.participants.filter(p => p.day === day && p.period <= period && period < p.period + p.length)) {
            const item = node('div'); item.className = 'room-entry'; item.append(node('span', view.classes.find(c => c.id === participant.classId)?.name ?? participant.classId));
            if (view.editable) { const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '삭제'; remove.setAttribute('aria-label', `${participant.classId} 배정 전체 삭제`); remove.addEventListener('click', () => { if (window.confirm('이 배정 전체를 삭제할까요? 여러 학급 또는 연속 교시가 포함된 경우 함께 삭제됩니다.')) void save({ kind: 'deleteReservation', targetId: entry.id }); }); item.append(remove); }
            cell.append(item);
          }
        }
        for (const draft of drafts.filter(item => item.roomId === roomId && item.day === day && item.period === period)) {
          const item = node('div'); item.className = 'room-entry room-entry-draft'; item.append(node('span', `${view.classes.find(c => c.id === draft.classId)?.name ?? draft.classId} · 저장 전`));
          const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '취소'; remove.setAttribute('aria-label', `${draft.classId} 임시 배정 취소`); remove.addEventListener('click', () => { drafts = drafts.filter(entry => entry.id !== draft.id); render(view); }); item.append(remove); cell.append(item);
        }
      }
    }
    area.append(table); layout.append(area); root.append(layout);
  }
  return { render };
}
