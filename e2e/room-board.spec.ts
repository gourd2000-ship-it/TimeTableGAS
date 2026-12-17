import { test, expect } from '@playwright/test';

test('shows separate room timetables and persists a dragged class', async ({ page }) => {
  await page.addInitScript(() => {
    const view = {
      version: 0, status: 'draft', editable: true,
      classes: [{ id: 'c1', name: '3학년 1반', grade: 3, subjects: [], slots: [] }, { id: 'c2', name: '4학년 2반', grade: 4, subjects: [], slots: [] }],
      rooms: [{ id: 'r1', name: '과학실1', capacity: 1 }, { id: 'r2', name: '음악실', capacity: 1 }],
      periods: [{ grade: 3, day: '월', period: 1, start: 540, end: 580 }, { grade: 4, day: '화', period: 2, start: 590, end: 630 }],
      subjects: [], teachers: [], lessons: [], cards: [], assignments: [],
      reservations: [{ id: 'existing', roomId: 'r2', participants: [{ classId: 'c2', day: '화', period: 2, length: 1 }] }]
    };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      let fail: (error: unknown) => void = () => {};
      const request: any = { withFailureHandler: (handler: (error: unknown) => void) => { fail = handler; return request; } };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [] } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      request.saveScheduleEntry = (input: any) => {
        if ((window as any).failRoomSave) { fail({ message: '배정이 충돌합니다.' }); return; }
        if (input.kind === 'reservationBatch') for (const entry of input.entries) view.reservations.push({ id: entry.id, roomId: entry.roomId, participants: [{ classId: entry.classId, day: entry.day, period: entry.period, length: 1 }] });
        view.version++; callback({ version: view.version });
      };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '특별실 배정' }).click();
  const picker = page.getByLabel('특별실 선택');
  await expect(page.getByRole('table', { name: '과학실1 주간 시간표' })).toBeVisible();
  await page.locator('.room-card', { hasText: '3학년 1반' }).dragTo(page.getByLabel('월 1교시 배정'));
  await expect(page.getByLabel('월 1교시 배정')).toContainText('3학년 1반 · 저장 전');
  await picker.selectOption('r2');
  await expect(page.getByRole('table', { name: '음악실 주간 시간표' })).toBeVisible();
  await expect(page.getByLabel('화 2교시 배정')).toContainText('4학년 2반');
  await expect(page.getByLabel('월 1교시 배정')).not.toContainText('3학년 1반');
  await page.getByLabel('특별실 선택').selectOption('r1');
  await expect(page.getByLabel('월 1교시 배정')).toContainText('3학년 1반 · 저장 전');
  await page.getByRole('button', { name: '배정 저장' }).click();
  await expect(page.getByLabel('월 1교시 배정')).toHaveText(/3학년 1반/);
  await expect(page.getByLabel('월 1교시 배정')).not.toContainText('저장 전');
  await page.getByRole('button', { name: '최신 자료 불러오기' }).click();
  await expect(page.locator('#schedule-status')).toContainText('버전 1');
  await expect(page.getByLabel('월 1교시 배정')).toContainText('3학년 1반');
  await page.evaluate(() => { (window as any).failRoomSave = true; });
  await page.locator('.room-card', { hasText: '4학년 2반' }).click();
  await page.getByLabel('화 2교시 배정').click();
  await page.getByRole('button', { name: '배정 저장' }).click();
  await expect(page.locator('#schedule-status')).toContainText('배정이 충돌합니다.');
  await expect(page.locator('#save-notices')).toContainText('저장 결과를 확인하지 못했습니다');
  await expect(page.getByLabel('화 2교시 배정')).toContainText('4학년 2반 · 저장 전');
});
