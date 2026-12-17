import { test, expect } from '@playwright/test';

test('registers a room, reserves it, registers a teacher and assigns a specialist lesson', async ({ page }) => {
  await page.addInitScript(() => {
    const view = { version: 0, status: 'draft', editable: true, classes: [{ id: 'c1', name: '3학년 1반', grade: 3, subjects: ['s1'], slots: [] }], periods: [], cards: [], assignments: [], subjects: [{ id: 's1', name: '체육' }], rooms: [] as any[], teachers: [] as any[], reservations: [] as any[], lessons: [] as any[] };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [] } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      request.saveScheduleEntry = (input: any) => {
        if (input.kind === 'room') view.rooms.push({ id: input.id, name: input.name, capacity: input.capacity });
        if (input.kind === 'teacher') view.teachers.push({ id: input.id, name: input.name });
        if (input.kind === 'reservation') view.reservations.push({ id: input.id, roomId: input.roomId, participants: input.classIds.map((classId: string) => ({ classId, day: input.day, period: input.period, length: input.length })) });
        if (input.kind === 'lesson') view.lessons.push({ id: input.id, subjectId: input.subjectId, teacherIds: input.teacherIds, reservationId: input.reservationId, participants: input.classIds.map((classId: string) => ({ classId, day: input.day, period: input.period, length: input.length })) });
        if (input.kind === 'updateLesson') { const lesson = view.lessons.find(item => item.id === input.targetId); Object.assign(lesson, { subjectId: input.subjectId, teacherIds: input.teacherIds, reservationId: input.reservationId, participants: input.classIds.map((classId: string) => ({ classId, day: input.day, period: input.period, length: input.length })) }); }
        if (input.kind === 'deleteLesson') view.lessons = view.lessons.filter(item => item.id !== input.targetId);
        view.version++; callback({ version: view.version });
      };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '특별실 배정' }).click();
  await page.locator('#schedule-resource-form [name=name]').fill('강당');
  await page.locator('#schedule-resource-form button').click();
  await expect(page.locator('#schedule-status')).toHaveText('저장했습니다.');
  await page.getByText('특별실 배정 상세 관리').click();
  await page.locator('#schedule-entry-form [name=classIds]').selectOption('c1');
  await page.locator('#schedule-submit').click();
  await page.getByText('특별실 배정 상세 관리').click();
  await expect(page.locator('#schedule-list')).toContainText('강당 · 3학년 1반 월 1교시');
  await page.getByRole('button', { name: '교담 수업' }).click();
  await page.locator('#schedule-resource-form [name=name]').fill('김교사');
  await page.locator('#schedule-resource-form button').click();
  await expect(page.locator('#schedule-status')).toHaveText('저장했습니다.');
  await page.getByText('기존 수업 상세 관리').click();
  await page.locator('#schedule-entry-form [name=classIds]').selectOption('c1');
  await page.locator('#schedule-entry-form [name=teacherIds]').selectOption({ label: '김교사' });
  await page.locator('#schedule-entry-form [name=reservationId]').selectOption({ label: '강당 · 3학년 1반 월 1교시' });
  await page.locator('#schedule-submit').click();
  await page.getByText('기존 수업 상세 관리').click();
  await expect(page.locator('#schedule-list')).toContainText('체육 · 김교사 · 3학년 1반 월 1교시 · 강당');
  await page.getByRole('button', { name: '수정', exact: true }).click();
  await page.locator('#schedule-entry-form [name=period]').fill('2');
  await page.locator('#schedule-entry-form [name=reservationId]').selectOption('');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '수정 저장' }).click();
  await page.getByText('기존 수업 상세 관리').click();
  await expect(page.locator('#schedule-list')).toContainText('체육 · 김교사 · 3학년 1반 월 2교시');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByText('기존 수업 상세 관리').click();
  await expect(page.locator('#schedule-list')).toContainText('등록된 내역이 없습니다.');
});
