import type { scheduleView } from '../server/schedule-write';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Card = View['cards'][number];
const days = ['월', '화', '수', '목', '금'];
const time = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
function element<K extends keyof HTMLElementTagNameMap>(name: K, text?: string): HTMLElementTagNameMap[K] { const node = document.createElement(name); if (text !== undefined) node.textContent = text; return node; }
function selectOptions(select: HTMLSelectElement, values: { id: string; name: string }[], placeholder?: string) {
  select.replaceChildren();
  if (placeholder !== undefined) { const option = element('option', placeholder); option.value = ''; select.append(option); }
  for (const value of values) { const option = element('option', value.name); option.value = value.id; select.append(option); }
}
export function createTeacherBoard(save: (request: Record<string, unknown>) => Promise<void>) {
  let selectedTeacher = '', selectedCard = '', draggingCard = '';
  const root = document.getElementById('teacher-board')!;
  function render(view: View) {
    root.replaceChildren(); root.hidden = false;
    const cards = view.cards ?? [], assignments = view.assignments ?? [], periods = view.periods ?? [];
    if (!view.teachers.some(teacher => teacher.id === selectedTeacher)) selectedTeacher = view.teachers[0]?.id ?? '';
    const header = element('div'); header.className = 'teacher-board-header';
    const teacherLabel = element('label', '교담교사 '), teacherSelect = element('select'); teacherSelect.setAttribute('aria-label', '교담교사 선택');
    selectOptions(teacherSelect, view.teachers, view.teachers.length ? undefined : '교사를 먼저 등록해 주세요'); teacherSelect.value = selectedTeacher;
    teacherSelect.addEventListener('change', () => { selectedTeacher = teacherSelect.value; selectedCard = ''; render(view); }); teacherLabel.append(teacherSelect); header.append(teacherLabel); root.append(header);
    if (!selectedTeacher) { root.append(element('p', '위의 교사 등록에서 교담교사를 추가하면 교사별 시간표가 만들어집니다.')); return; }
    const teacherCards = cards.filter(card => card.teacherId === selectedTeacher);
    const subjectName = (id: string) => view.subjects.find(subject => subject.id === id)?.name ?? id;
    const subjectIds = view.subjects.map(subject => subject.id).sort();
    const paint = (node: HTMLElement, id: string) => { const index = Math.max(0, subjectIds.indexOf(id)); node.style.setProperty('--teacher-subject-color', `hsl(${(index * 137.508) % 360} 70% 89%)`); };
    const gradeClasses = (grade: number) => view.classes.filter(c => c.grade === grade);
    const classHours = (card: Card, classId: string) => card.classHours?.[classId] ?? 0;
    const isComplete = (card: Card) => card.basis === 'class' ? Object.values(card.classHours ?? {}).filter(hours => hours >= card.targetHours).length >= card.classCount : card.assignedHours >= card.targetHours;
    if (!teacherCards.some(card => card.id === selectedCard && !isComplete(card))) selectedCard = '';
    const totals = new Map<string, { teacher: number; teacherTarget: number; classTarget: number; classAssigned: number }>();
    for (const lesson of view.lessons.filter(lesson => lesson.teacherIds.includes(selectedTeacher))) {
      const total = totals.get(lesson.subjectId) ?? { teacher: 0, teacherTarget: 0, classTarget: 0, classAssigned: 0 };
      total.teacher += Math.max(0, ...lesson.participants.map(p => p.length)); totals.set(lesson.subjectId, total);
    }
    for (const card of teacherCards) {
      const total = totals.get(card.subjectId) ?? { teacher: 0, teacherTarget: 0, classTarget: 0, classAssigned: 0 };
      if (card.basis === 'class') { total.classTarget += card.targetHours * card.classCount; total.classAssigned += gradeClasses(card.grade).reduce((sum, c) => sum + classHours(card, c.id), 0); }
      else total.teacherTarget += card.targetHours;
      totals.set(card.subjectId, total);
    }
    const totalAssigned = [...totals.values()].reduce((sum, item) => sum + item.teacher, 0);
    const totalPlanned = teacherCards.filter(card => card.basis === 'total').reduce((sum, card) => sum + card.targetHours, 0);
    const otherLessons = view.lessons.filter(lesson => lesson.teacherIds.includes(selectedTeacher) && !assignments.some(a => a.lessonId === lesson.id)).reduce((sum, lesson) => sum + Math.max(0, ...lesson.participants.map(p => p.length)), 0);
    const summary = element('div'); summary.className = 'teacher-summary'; summary.setAttribute('aria-label', '교담 시수 현황');
    summary.append(element('strong', `전체 교담 배정 ${totalAssigned}차시 · 카드 계획 ${totalPlanned}차시`));
    for (const [subject, total] of totals) { const item = element('span', `${subjectName(subject)} · 교사 ${total.teacher}차시${total.teacherTarget ? ` / 목표 ${total.teacherTarget}차시` : ''}${total.classTarget ? ` · 학급별 ${total.classAssigned} / ${total.classTarget}차시` : ''}`); paint(item, subject); summary.append(item); }
    if (otherLessons) summary.append(element('small', `카드 없이 배정된 기존 수업 ${otherLessons}차시 포함`));
    if (teacherCards.some(card => card.basis === 'class')) summary.append(element('small', '이전에 만든 학급당 기준 카드의 목표는 전체 카드 계획에 포함되지 않습니다.'));
    root.append(summary);
    if (view.editable) {
      const form = element('form'); form.className = 'teacher-card-form';
      const heading = element('h2', '교담 수업 카드 등록'); form.append(heading);
      const gradeLabel = element('label', '학년 '), grade = element('select'); grade.setAttribute('aria-label', '카드 학년');
      const grades = [...new Set(view.classes.map(c => c.grade))].sort((a, b) => a - b); selectOptions(grade, grades.map(g => ({ id: String(g), name: `${g}학년 · ${gradeClasses(g).length}개 반` })), grades.length ? undefined : '학급을 먼저 등록하세요'); gradeLabel.append(grade);
      const subjectLabel = element('label', '과목 '), subject = element('select'); subject.setAttribute('aria-label', '카드 과목'); subjectLabel.append(subject);
      const updateSubjects = () => { const selectedClasses = gradeClasses(Number(grade.value)), ids = new Set(selectedClasses.flatMap(c => c.subjects)); selectOptions(subject, view.subjects.filter(s => ids.has(s.id)), ids.size ? undefined : '설정된 과목이 없습니다'); };
      grade.addEventListener('change', updateSubjects); updateSubjects();
      const hoursLabel = element('label', '주당 전체 시수 '), hours = element('input'); hours.type = 'number'; hours.min = '1'; hours.max = '100'; hours.value = '1'; hours.required = true; hours.setAttribute('aria-label', '카드 목표 시수'); hoursLabel.append(hours);
      const submit = element('button', '카드 등록'); submit.type = 'submit'; submit.disabled = !grades.length;
      const updateEnabled = () => { submit.disabled = !grade.value || !subject.value; };
      grade.addEventListener('change', updateEnabled); subject.addEventListener('change', updateEnabled); updateEnabled();
      form.append(gradeLabel, subjectLabel, hoursLabel, submit);
      form.addEventListener('submit', event => { event.preventDefault(); void save({ kind: 'specialistCard', teacherId: selectedTeacher, grade: Number(grade.value), subjectId: subject.value, targetHours: Number(hours.value), basis: 'total' }); });
      root.append(form);
    }
    const layout = element('div'); layout.className = 'teacher-board-layout';
    const sidebar = element('aside'), cardHeading = element('h2', '교담 수업 카드'); sidebar.append(cardHeading);
    sidebar.append(element('p', '카드를 시간표에 놓은 뒤 수업할 학급을 선택하세요. 합반은 교사에게 1차시로 계산합니다.'));
    const cardList = element('div'); cardList.className = 'teacher-card-list';
    if (!teacherCards.length) cardList.append(element('p', '등록된 카드가 없습니다.'));
    for (const card of teacherCards) {
      const node = element('div'); node.className = `teacher-card${card.id === selectedCard ? ' selected' : ''}`; paint(node, card.subjectId);
      node.append(element('strong', `${card.grade}학년 ${subjectName(card.subjectId)}`), element('span', `등록 학급 ${gradeClasses(card.grade).length}반${card.basis === 'class' ? ` · 담당 ${card.classCount}반` : ''}`), element('span', card.basis === 'class' ? `기존 학급당 목표 ${card.targetHours}차시 · 교사 배정 ${card.assignedHours}차시` : `교사 배정 ${card.assignedHours} / 목표 ${card.targetHours}차시`));
      const linked = new Set(assignments.filter(assignment => assignment.cardId === card.id).map(assignment => assignment.lessonId));
      const perClass = gradeClasses(card.grade).map(c => ({ name: c.name, count: view.lessons.filter(lesson => linked.has(lesson.id)).flatMap(lesson => lesson.participants.filter(participant => participant.classId === c.id)).reduce((sum, participant) => sum + participant.length, 0) }));
      if (perClass.length) node.append(element('small', `학급별 배정: ${perClass.map(item => `${item.name} ${item.count}`).join(' · ')}`));
      if (view.editable) {
        const complete = isComplete(card);
        node.draggable = !complete;
        node.addEventListener('dragstart', event => { if (complete || !event.dataTransfer) { event.preventDefault(); return; } draggingCard = card.id; event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('text/plain', card.id); });
        node.addEventListener('dragend', () => { draggingCard = ''; root.querySelectorAll('.teacher-drop-active').forEach(el => el.classList.remove('teacher-drop-active')); });
        const actions = element('div'); actions.className = 'teacher-card-actions';
        const choose = element('button', complete ? '배정 완료' : '선택하여 배정'); choose.type = 'button'; choose.disabled = complete; choose.addEventListener('click', () => { selectedCard = card.id; render(view); });
        const minimum = card.basis === 'class' ? Math.max(1, ...Object.values(card.classHours ?? {})) : Math.max(1, card.assignedHours);
        const hours = element('input'); hours.type = 'number'; hours.min = String(minimum); hours.max = '100'; hours.value = String(card.targetHours); hours.setAttribute('aria-label', `${card.grade}학년 ${subjectName(card.subjectId)} 목표 시수 변경`);
        const count = element('input'); count.type = 'number'; count.min = String(Math.max(1, Object.keys(card.classHours ?? {}).length)); count.max = String(gradeClasses(card.grade).length); count.value = String(card.classCount); count.setAttribute('aria-label', `${card.grade}학년 ${subjectName(card.subjectId)} 담당 학급 수 변경`);
        const update = element('button', '시수 저장'); update.type = 'button'; update.addEventListener('click', () => { const targetHours = Number(hours.value), nextCount = Number(count.value); if (!hours.value || !Number.isInteger(targetHours) || targetHours < minimum || targetHours > 100) { hours.setCustomValidity('배정된 시수 이상으로 입력해 주세요.'); hours.reportValidity(); hours.setCustomValidity(''); return; } if (card.basis === 'class' && (!count.value || !Number.isInteger(nextCount) || nextCount < Number(count.min) || nextCount > Number(count.max))) { count.setCustomValidity('이미 배정된 학급 수 이상으로 입력해 주세요.'); count.reportValidity(); count.setCustomValidity(''); return; } void save({ kind: 'updateSpecialistCard', targetId: card.id, targetHours, ...(card.basis === 'class' ? { classCount: nextCount } : {}) }); });
        const remove = element('button', '카드 삭제'); remove.type = 'button'; remove.disabled = card.assignedHours > 0; remove.title = card.assignedHours ? '배정된 수업을 먼저 삭제해 주세요.' : '카드 삭제';
        remove.addEventListener('click', () => { if (window.confirm('이 교담 수업 카드를 삭제할까요?')) void save({ kind: 'deleteSpecialistCard', targetId: card.id }); });
        actions.append(choose, hours); if (card.basis === 'class') {
          actions.append(count);
          const convert = element('button', '전체 시수 기준으로 변경'); convert.type = 'button';
          convert.addEventListener('click', () => {
            const targetHours = Number(hours.value);
            if (!hours.value || !Number.isInteger(targetHours) || targetHours < Math.max(1, card.assignedHours) || targetHours > 100) { hours.setCustomValidity('교사의 현재 배정 시수 이상으로 입력해 주세요.'); hours.reportValidity(); hours.setCustomValidity(''); return; }
            if (window.confirm(`기존 배정을 유지하고, 이 카드의 교사 전체 목표를 ${targetHours}차시로 변경할까요?`)) void save({ kind: 'updateSpecialistCard', targetId: card.id, targetHours, basis: 'total' });
          });
          actions.append(convert);
        }
        actions.append(update, remove); node.append(actions);
      }
      cardList.append(node);
    }
    sidebar.append(cardList); layout.append(sidebar);
    const board = element('section'); board.className = 'teacher-timetable'; board.append(element('h2', `${view.teachers.find(t => t.id === selectedTeacher)?.name ?? '교담'} 시간표`));
    board.append(element('p', selectedCard ? '초록색 빈 칸을 눌러 배정할 수 있습니다.' : '과목 카드를 끌어 빈 시간에 놓거나 카드를 선택한 뒤 빈 칸을 누르세요.'));
    const wrap = element('div'); wrap.className = 'table-wrap'; const table = element('table'); table.className = 'teacher-grid';
    const head = table.createTHead().insertRow(); for (const label of ['시간', ...days]) { const th = element('th', label); th.scope = 'col'; head.append(th); }
    const spans = [...new Map(periods.map(p => [`${p.start}:${p.end}`, { start: p.start, end: p.end }])).values()].sort((a, b) => a.start - b.start || a.end - b.end);
    const body = table.createTBody();
    function classPeriod(classId: string, day: string, number: number) { const grade = view.classes.find(c => c.id === classId)?.grade; return periods.find(p => p.grade === grade && p.day === day && p.period === number); }
    function occupied(lesson: View['lessons'][number], day: string, start: number, end: number) {
      return lesson.participants.some(p => p.day === day && Array.from({ length: p.length }, (_, i) => classPeriod(p.classId, day, p.period + i)).some(slot => slot && slot.start < end && slot.end > start));
    }
    function matching(card: Card, day: string, start: number, end: number) { return periods.find(p => p.grade === card.grade && p.day === day && p.start === start && p.end === end); }
    function chooseClasses(card: Card, day: string, period: number) {
      const dialog = element('dialog'); dialog.className = 'teacher-dialog';
      const form = element('form'); form.method = 'dialog'; form.append(element('h2', `${card.grade}학년 ${subjectName(card.subjectId)} · ${day} ${period}교시`));
      form.append(element('p', '이 시간에 수업할 학급을 선택하세요. 여러 반을 선택하면 합반 1차시로 배정합니다.'));
      const options = element('div'); options.className = 'teacher-class-options';
      for (const c of gradeClasses(card.grade)) {
        const label = element('label'), checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.name = 'classId'; checkbox.value = c.id;
        const slot = c.slots.find(s => s.day === day && s.period === period), reached = card.basis === 'class' && classHours(card, c.id) >= card.targetHours;
        const full = card.basis === 'class' && !classHours(card, c.id) && Object.keys(card.classHours ?? {}).length >= card.classCount;
        // 빈 교시의 subject는 응답에서 생략될 수 있다.
        const subject = slot?.subject ?? '';
        let blocked = '';
        if (!slot) blocked = '해당 요일·교시가 시정에 없음';
        else if (reached) blocked = '학급 목표 시수 완료';
        else if (full) blocked = '카드의 담당 학급 수 완료';
        else if (slot.locked) blocked = '다른 교담 수업이 배정됨';
        else if (subject !== '') blocked = `학급 시간표에 ${subjectName(subject)} 배정됨`;
        else if (!c.subjects.includes(card.subjectId)) blocked = '학년에 해당 과목이 설정되지 않음';
        const note = blocked || (slot?.reservation ? `특별실 ${slot.reservation}` : '');
        checkbox.disabled = Boolean(blocked);
        label.append(checkbox, document.createTextNode(note ? `${c.name} · ${note}` : c.name)); options.append(label);
      }
      form.append(options);
      const reservationLabel = element('label', '특별실 배정 연결 '), reservation = element('select'); reservation.name = 'reservation';
      const candidates = view.reservations.filter(r => r.participants.some(p => gradeClasses(card.grade).some(c => c.id === p.classId) && p.day === day));
      selectOptions(reservation, candidates.map(r => ({ id: r.id, name: `${view.rooms.find(room => room.id === r.roomId)?.name ?? r.roomId} · ${r.participants.map(p => view.classes.find(c => c.id === p.classId)?.name ?? p.classId).join(', ')}` })), '연결하지 않음'); reservationLabel.append(reservation); form.append(reservationLabel);
      const message = element('p'); message.setAttribute('role', 'status'); form.append(message);
      const actions = element('div'); actions.className = 'teacher-dialog-actions'; const cancel = element('button', '취소'); cancel.type = 'button'; cancel.addEventListener('click', () => dialog.close());
      const submit = element('button', '수업 배정'); submit.type = 'submit'; actions.append(cancel, submit); form.append(actions);
      form.addEventListener('submit', event => {
        event.preventDefault(); const classIds = Array.from(options.querySelectorAll<HTMLInputElement>('input:checked')).map(input => input.value);
        if (!classIds.length) { message.textContent = '수업할 학급을 한 개 이상 선택해 주세요.'; return; }
        if (card.basis === 'class' && new Set([...Object.keys(card.classHours ?? {}), ...classIds]).size > card.classCount) { message.textContent = `담당 학급 ${card.classCount}반을 초과합니다. 카드의 담당 학급 수를 확인해 주세요.`; return; }
        dialog.close(); void save({ kind: 'assignCard', cardId: card.id, day, period, classIds, reservationId: reservation.value });
      });
      dialog.append(form); dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
    }
    for (const span of spans) {
      const row = body.insertRow(), label = element('th', `${time(span.start)}~${time(span.end)}`); label.scope = 'row'; row.append(label);
      for (const day of days) {
        const cell = row.insertCell(); cell.dataset.day = day; cell.dataset.start = String(span.start); cell.dataset.end = String(span.end);
        const lessons = view.lessons.filter(lesson => lesson.teacherIds.includes(selectedTeacher) && occupied(lesson, day, span.start, span.end));
        if (lessons.length) {
          for (const lesson of lessons) {
            const item = element('div'); item.className = 'teacher-lesson'; paint(item, lesson.subjectId);
            const exact = lesson.participants.some(p => p.day === day && Array.from({ length: p.length }, (_, i) => classPeriod(p.classId, day, p.period + i)).some(slot => slot && slot.start === span.start && slot.end === span.end));
            item.append(element('strong', `${exact ? '' : '시간 겹침 · '}${subjectName(lesson.subjectId)}`), element('span', lesson.participants.map(p => view.classes.find(c => c.id === p.classId)?.name ?? p.classId).join(', ')));
            if (view.editable) { const remove = element('button', '수업 삭제'); remove.type = 'button'; remove.addEventListener('click', () => { if (window.confirm('교담교사와 수업 삭제를 협의했습니까? 연결된 특별실 배정은 유지됩니다.')) void save({ kind: 'deleteLesson', targetId: lesson.id, consulted: true }); }); item.append(remove); }
            cell.append(item);
          }
          continue;
        }
        const selected = teacherCards.find(card => card.id === selectedCard), available = selected && matching(selected, day, span.start, span.end);
        if (view.editable && available) { const button = element('button', '여기에 배정'); button.type = 'button'; button.className = 'teacher-slot-button'; button.addEventListener('click', () => chooseClasses(selected, day, available.period)); cell.append(button); }
        else cell.append(element('span', '—'));
        cell.addEventListener('dragover', event => { const card = teacherCards.find(item => item.id === draggingCard); if (!view.editable || !card || !matching(card, day, span.start, span.end)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; cell.classList.add('teacher-drop-active'); });
        cell.addEventListener('dragleave', event => { if (!cell.contains(event.relatedTarget as Node | null)) cell.classList.remove('teacher-drop-active'); });
        cell.addEventListener('drop', event => { cell.classList.remove('teacher-drop-active'); const card = teacherCards.find(item => item.id === draggingCard), slot = card && matching(card, day, span.start, span.end); draggingCard = ''; if (!card || !slot || !view.editable) return; event.preventDefault(); chooseClasses(card, day, slot.period); });
      }
    }
    if (!spans.length) board.append(element('p', '학년별 시정을 먼저 설정해 주세요.'));
    wrap.append(table); board.append(wrap); layout.append(board); root.append(layout);
  }
  return { render };
}
