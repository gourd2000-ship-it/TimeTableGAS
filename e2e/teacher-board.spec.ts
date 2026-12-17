import { test, expect } from '@playwright/test';

test('교담1의 1학년 즐거운 생활 배정에서 누락된 과목은 빈칸으로 처리하고 기존 수업은 보호한다', async ({ page }) => {
  await page.addInitScript(() => {
    const view = {
      version: 0, status: 'draft', editable: true,
      classes: [1, 2].map(n => ({
        id: '1-' + n, name: '1학년 ' + n + '반', grade: 1, subjects: ['fun', 'math'],
        slots: [
          { day: '화', period: 1, locked: false, ...(n === 2 ? { subject: '' } : {}) },
          { day: '수', period: 1, locked: n === 2, ...(n === 1 ? { subject: 'math' } : {}) }
        ]
      })),
      periods: ['화', '수'].map(day => ({ grade: 1, day, period: 1, start: 540, end: 580 })),
      subjects: [{ id: 'fun', name: '즐거운 생활' }, { id: 'math', name: '수학' }],
      teachers: [{ id: 't1', name: '교담1' }], rooms: [], reservations: [], lessons: [], assignments: [],
      cards: [{ id: 'card', teacherId: 't1', grade: 1, subjectId: 'fun', basis: 'total', targetHours: 1, assignedHours: 0 }]
    };
    (window as any).google = { script: { run: { withSuccessHandler: (done: (result: unknown) => void) => ({
      withFailureHandler: () => ({
        getBootstrap: () => done({ ok: true, data: { role: 'admin', classes: [] } }),
        getScheduleData: () => done({ ok: true, data: structuredClone(view) }),
        saveScheduleEntry: (input: unknown) => { (window as any).assignment = input; done({ version: 1 }); }
      })
    }) } } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '교담 수업' }).click();
  const card = page.locator('.teacher-card', { hasText: '1학년 즐거운 생활' });
  const dialog = page.getByRole('dialog');
  await card.dragTo(page.locator('.teacher-grid td[data-day="수"]'));
  await expect(dialog.getByLabel('1학년 1반 · 학급 시간표에 수학 배정됨')).toBeDisabled();
  await expect(dialog.getByLabel('1학년 2반 · 다른 교담 수업이 배정됨')).toBeDisabled();
  await dialog.getByRole('button', { name: '취소' }).click();
  await card.dragTo(page.locator('.teacher-grid td[data-day="화"]'));
  await expect(dialog.getByRole('heading')).toHaveText('1학년 즐거운 생활 · 화 1교시');
  await expect(dialog).not.toContainText('undefined');
  await expect(dialog.getByLabel('1학년 1반', { exact: true })).toBeEnabled();
  await dialog.getByLabel('1학년 2반', { exact: true }).check();
  await dialog.getByRole('button', { name: '수업 배정' }).click();
  expect(await page.evaluate(() => (window as any).assignment)).toMatchObject({
    kind: 'assignCard', cardId: 'card', classIds: ['1-2'], day: '화', period: 1
  });
});

test('creates a teacher card, drops it on a timetable, selects a class and updates totals', async ({ page }) => {
  await page.addInitScript(() => {
    const slot = (day: string) => ({ day, period: 1, subject: null as string | null, locked: false, reservation: null });
    const view = {
      version: 0, status: 'draft', editable: true,
      classes: [{ id: '3-1', name: '3학년 1반', grade: 3, subjects: ['s1', 's2'], slots: [slot('월'), slot('화')] }, { id: '3-2', name: '3학년 2반', grade: 3, subjects: ['s1', 's2'], slots: [slot('월'), slot('화')] }, { id: '3-3', name: '3학년 3반', grade: 3, subjects: ['s1', 's2'], slots: [slot('월'), slot('화')] }],
      periods: [{ grade: 3, day: '월', period: 1, start: 540, end: 580, consecutive: true }, { grade: 3, day: '화', period: 1, start: 550, end: 590, consecutive: true }],
      subjects: [{ id: 's1', name: '체육' }, { id: 's2', name: '음악' }], teachers: [{ id: 't1', name: '김교사' }, { id: 't2', name: '이교사' }],
      rooms: [], reservations: [], lessons: [] as any[], cards: [] as any[], assignments: [] as any[]
    };
    (window as any).teacherView = () => view;
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', canManage: true, classes: [], version: 0 } });
      request.getScheduleData = () => {
        (window as any).scheduleReads = ((window as any).scheduleReads ?? 0) + 1;
        const respond = () => callback({ ok: true, data: structuredClone(view) });
        if (view.version === 1) (window as any).finishRefresh = respond;
        else respond();
      };
      request.saveScheduleEntry = (input: any) => {
        (window as any).lastTeacherRequest = input;
        if (input.kind === 'specialistCard') view.cards.push({ id: input.id, teacherId: input.teacherId, grade: input.grade, subjectId: input.subjectId, targetHours: input.targetHours, basis: input.basis, classCount: input.classCount ?? 0, assignedHours: 0, classHours: {} });
        if (input.kind === 'assignCard') {
          const card = view.cards.find(c => c.id === input.cardId)!; card.assignedHours++;
          view.assignments.push({ lessonId: input.id, cardId: card.id });
          view.lessons.push({ id: input.id, subjectId: card.subjectId, teacherIds: [card.teacherId], reservationId: '', participants: input.classIds.map((classId: string) => ({ classId, day: input.day, period: input.period, length: 1 })) });
          for (const classId of input.classIds) { card.classHours[classId] = (card.classHours[classId] ?? 0) + 1; const cell = view.classes.find(c => c.id === classId)!.slots.find(s => s.day === input.day && s.period === input.period)!; cell.subject = card.subjectId; cell.locked = true; }
        }
        view.version++;
        // First response exercises the legacy fallback, then use the verified save result.
        const respond = () => callback({ version: view.version, view: view.version === 1 ? undefined : structuredClone(view) });
        if (view.version <= 2) (window as any).finishWrite = respond;
        else respond();
      };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '교담 수업' }).click();
  await page.getByLabel('교담교사 선택').selectOption('t1');
  await page.getByLabel('카드 목표 시수').fill('2');
  await page.getByRole('button', { name: '카드 등록' }).click();
  const notice = page.locator('#save-notices');
  await expect(notice).toHaveText('교담 카드 저장 중…');
  await page.evaluate(() => (window as any).finishWrite());
  await expect(notice).toHaveText('저장 완료 · 최신 자료 불러오는 중…');
  await page.evaluate(() => (window as any).finishRefresh());
  await expect(notice).toHaveText(/^교담 카드 저장 완료 · \d+\.\d초$/);
  await expect(page.locator('.teacher-card')).toContainText('3학년 체육');
  await expect(page.locator('.teacher-card')).toContainText('등록 학급 3반');
  await expect(page.getByLabel('교담 시수 현황')).toContainText('전체 교담 배정 0차시 · 카드 계획 2차시');
  await page.locator('.teacher-card').dragTo(page.locator('.teacher-grid td[data-day="월"][data-start="540"][data-end="580"]'));
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByLabel('3학년 1반').check();
  await page.getByRole('dialog').getByLabel('3학년 2반').check();
  await page.getByRole('button', { name: '수업 배정' }).click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(notice).toHaveText('교담 수업 저장 중…');
  await expect(notice).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => (window as any).finishWrite());
  await expect(notice).toHaveText(/^교담 수업 저장 완료 · \d+\.\d초$/);
  expect(await page.evaluate(() => (window as any).scheduleReads)).toBe(2);
  await expect(page.getByLabel('교담 시수 현황')).toContainText('전체 교담 배정 1차시');
  await expect(page.locator('.teacher-grid td[data-day="월"][data-start="540"]')).toContainText('3학년 1반');
  expect(await page.evaluate(() => (window as any).lastTeacherRequest.classIds)).toEqual(['3-1', '3-2']);
  await page.locator('.teacher-card').dragTo(page.locator('.teacher-grid td[data-day="화"][data-start="550"][data-end="590"]'));
  await page.getByRole('dialog').getByLabel('3학년 2반').check();
  await page.getByRole('button', { name: '수업 배정' }).click();
  await expect(page.locator('.teacher-card')).toContainText('교사 배정 2 / 목표 2차시');
  expect(await page.evaluate(() => (window as any).lastTeacherRequest.baseVersion)).toBe(2);
  expect(await page.evaluate(() => (window as any).teacherView().classes.find((c: any) => c.id === '3-3').slots.every((slot: any) => !slot.locked && slot.subject === null))).toBe(true);
  await page.getByLabel('카드 과목').selectOption('s2');
  await page.getByLabel('카드 목표 시수').fill('1');
  await page.getByRole('button', { name: '카드 등록' }).click();
  await expect(page.getByLabel('교담 시수 현황')).toContainText('전체 교담 배정 2차시 · 카드 계획 3차시');
  await expect(page.getByLabel('교담 시수 현황')).toContainText('체육 · 교사 2차시 / 목표 2차시');
  await expect(page.getByLabel('교담 시수 현황')).toContainText('음악 · 교사 0차시 / 목표 1차시');
  const colors = await page.locator('.teacher-card').evaluateAll(cards => cards.map(card => getComputedStyle(card).backgroundColor));
  expect(new Set(colors).size).toBe(2);
  await page.getByLabel('교담교사 선택').selectOption('t2');
  await expect(page.locator('.teacher-card')).toHaveCount(0);
  await page.getByLabel('카드 목표 시수').fill('3');
  await page.getByRole('button', { name: '카드 등록' }).click();
  await expect(page.locator('.teacher-card')).toContainText('교사 배정 0 / 목표 3차시');
  expect(await page.evaluate(() => (window as any).lastTeacherRequest.basis)).toBe('total');
});

test('sums a teacher’s planned hours across grades without multiplying by class count', async ({ page }) => {
  await page.addInitScript(() => {
    const view = { version: 0, status: 'draft', editable: true, classes: [{ id: '3-1', name: '3학년 1반', grade: 3, subjects: ['science'], slots: [] }, { id: '3-2', name: '3학년 2반', grade: 3, subjects: ['science'], slots: [] }, { id: '4-1', name: '4학년 1반', grade: 4, subjects: ['science'], slots: [] }], periods: [], subjects: [{ id: 'science', name: '과학' }], teachers: [{ id: 't1', name: '교담교사' }], rooms: [], reservations: [], lessons: [], assignments: [], cards: [{ id: 'a', teacherId: 't1', grade: 3, subjectId: 'science', targetHours: 12, basis: 'total', classCount: 0, assignedHours: 0, classHours: {} }, { id: 'b', teacherId: 't1', grade: 4, subjectId: 'science', targetHours: 8, basis: 'total', classCount: 0, assignedHours: 0, classHours: {} }] };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', canManage: true, classes: [], version: 0 } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '교담 수업' }).click();
  await expect(page.getByLabel('교담 시수 현황')).toContainText('전체 교담 배정 0차시 · 카드 계획 20차시');
  await expect(page.getByLabel('교담 시수 현황')).toContainText('과학 · 교사 0차시 / 목표 20차시');
});
