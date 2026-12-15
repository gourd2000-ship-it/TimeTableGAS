import { test, expect } from '@playwright/test';

test('sets weekly target and changes the six-period day for an individual grade', async ({ page }) => {
  await page.addInitScript(() => {
    const days = ['월', '화', '수', '목', '금'];
    const periods = [1, 3].flatMap(grade => days.flatMap((day, i) => Array.from({ length: (grade === 1 ? [5, 5, 5, 4, 4] : [6, 6, 5, 5, 5])[i] }, (_, n) => ({ grade, day, period: n + 1, start: 540 + n * 50, end: 580 + n * 50, consecutive: true }))));
    const view = { version: 0, status: 'draft', editable: true, classes: [{ id: '1-1', name: '1학년 1반', grade: 1 }, { id: '3-1', name: '3학년 1반', grade: 3 }], periods, weeklyTargets: [{ grade: 1, target: 23 }, { grade: 3, target: 27 }], subjects: [], rooms: [], teachers: [], reservations: [], lessons: [] };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [] } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      request.saveScheduleEntry = (input: any) => {
        (window as any).savedPeriods = input;
        view.periods = view.periods.filter(p => p.grade !== input.grade || p.day !== input.day);
        view.periods.push(...input.periods.map((p: any, i: number) => ({ ...p, grade: input.grade, day: input.day, period: i + 1 })));
        view.weeklyTargets = view.weeklyTargets.filter(t => t.grade !== input.grade); view.weeklyTargets.push({ grade: input.grade, target: input.weeklyTarget });
        view.version++; callback({ version: view.version });
      };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '학년별 시정' }).click();
  await expect(page.locator('#period-summary')).toContainText('주당 23교시 / 목표 23교시 (일치)');
  await page.locator('#period-grade').selectOption('3');
  await expect(page.locator('#period-summary')).toContainText('주당 27교시 / 목표 27교시 (일치)');
  await page.getByRole('button', { name: '마지막 교시 삭제' }).click();
  await expect(page.locator('#period-summary')).toContainText('주당 26교시 / 목표 27교시 (부족 1교시)');
  await page.getByRole('button', { name: '시정 저장' }).click();
  await expect(page.locator('#period-status')).toHaveText('시정을 저장했습니다.');
  expect(await page.evaluate(() => ({ grade: (window as any).savedPeriods.grade, day: (window as any).savedPeriods.day, count: (window as any).savedPeriods.periods.length, target: (window as any).savedPeriods.weeklyTarget }))).toEqual({ grade: 3, day: '월', count: 5, target: 27 });
  await page.locator('#period-day').selectOption('수');
  await page.getByRole('button', { name: '교시 추가' }).click();
  await expect(page.locator('#period-summary')).toContainText('주당 27교시 / 목표 27교시 (일치)');
  await page.getByRole('button', { name: '시정 저장' }).click();
  await expect(page.locator('#period-status')).toHaveText('시정을 저장했습니다.');
  expect(await page.evaluate(() => (window as any).savedPeriods.day)).toBe('수');
});
