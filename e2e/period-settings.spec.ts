import { test, expect } from '@playwright/test';

test('sets weekly target and changes the six-period day for an individual grade', async ({ page }) => {
  await page.addInitScript(() => {
    const days = ['월', '화', '수', '목', '금'];
    const periods = [1, 3].flatMap(grade => days.flatMap((day, i) => Array.from({ length: (grade === 1 ? [5, 5, 5, 4, 4] : [6, 6, 5, 5, 5])[i] }, (_, n) => ({ grade, day, period: n + 1, start: 540 + n * 50, end: 580 + n * 50, consecutive: true }))));
    const different = periods.find(p => p.grade === 3 && p.day === '화' && p.period === 1)!; different.start = 552; different.end = 582;
    const view = { version: 0, status: 'draft', editable: true, classes: [{ id: '1-1', name: '1학년 1반', grade: 1 }, { id: '3-1', name: '3학년 1반', grade: 3 }], periods, lunches: [] as any[], weeklyTargets: [{ grade: 1, target: 23 }, { grade: 3, target: 27 }], subjects: [], rooms: [], teachers: [], reservations: [], lessons: [] };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [] } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      request.saveScheduleEntry = (input: any) => {
        (window as any).savedPeriods = input;
        view.periods = view.periods.filter(p => p.grade !== input.grade);
        view.periods.push(...input.days.flatMap((entry: any) => entry.periods.map((p: any, i: number) => ({ ...p, grade: input.grade, day: entry.day, period: i + 1 }))));
        view.weeklyTargets = view.weeklyTargets.filter(t => t.grade !== input.grade); view.weeklyTargets.push({ grade: input.grade, target: input.weeklyTarget });
        view.lunches = view.lunches.filter(l => l.grade !== input.grade); view.lunches.push(...input.days.filter((entry: any) => entry.lunch).map((entry: any) => ({ grade: input.grade, day: entry.day, ...entry.lunch })));
        view.version++; callback({ version: view.version });
      };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '학년별 시정' }).click();
  await expect(page.locator('#period-summary')).toContainText('주당 23교시 / 목표 23교시 (일치)');
  await expect(page.getByLabel('요일별로 다르게 설정')).not.toBeChecked();
  await expect(page.getByLabel('월요일 점심 교시')).toBeHidden();
  await page.getByLabel('공통 점심 교시').selectOption('4');
  await page.getByLabel('공통 점심 종료').fill('12:20');
  await page.getByRole('button', { name: '시정 저장' }).click();
  await expect(page.locator('#period-status')).toHaveText('시정을 저장했습니다.');
  expect(await page.evaluate(() => (window as any).savedPeriods.days.map((d: any) => d.lunch.afterPeriod))).toEqual([4, 4, 4, 4, 4]);
  await expect(page.getByLabel('공통 점심 교시')).toHaveValue('4');
  await page.locator('#period-grade').selectOption('3');
  await expect(page.locator('#period-summary')).toContainText('주당 27교시 / 목표 27교시 (일치)');
  await expect(page.locator('#period-differences')).toContainText('1교시는 요일별 설정이 다릅니다');
  await page.getByLabel('월 6교시 운영').uncheck();
  await expect(page.locator('#period-summary')).toContainText('주당 26교시 / 목표 27교시 (부족 1교시)');
  await page.getByLabel('수 6교시 운영').check();
  await expect(page.locator('#period-summary')).toContainText('주당 27교시 / 목표 27교시 (일치)');
  await page.getByLabel('요일별로 다르게 설정').check();
  for (const [day, period, end] of [['월', '3', '11:30'], ['화', '4', '12:20'], ['수', '5', '13:10']]) {
    await page.getByLabel(`${day}요일 점심 교시`).selectOption(period);
    await page.getByLabel(`${day}요일 점심 종료`).fill(end);
  }
  await page.getByRole('button', { name: '시정 저장' }).click();
  await expect(page.locator('#period-status')).toHaveText('시정을 저장했습니다.');
  expect(await page.evaluate(() => ({ grade: (window as any).savedPeriods.grade, counts: (window as any).savedPeriods.days.map((d: any) => d.periods.length), target: (window as any).savedPeriods.weeklyTarget }))).toEqual({ grade: 3, counts: [5, 6, 6, 5, 5], target: 27 });
  expect(await page.evaluate(() => (window as any).savedPeriods.days.find((d: any) => d.day === '화').periods[0].start)).toBe(552);
  expect(await page.evaluate(() => (window as any).savedPeriods.days.slice(0, 3).map((d: any) => d.lunch.afterPeriod))).toEqual([3, 4, 5]);
  await expect(page.getByLabel('요일별로 다르게 설정')).toBeChecked();
  await expect(page.getByLabel('화요일 점심 교시')).toHaveValue('4');
  await page.locator('#period-grade').selectOption('2');
  await expect(page.getByLabel('1교시 시작')).toHaveValue('09:00');
  await expect(page.getByLabel('1교시 종료')).toHaveValue('09:40');
  await expect(page.getByLabel('4교시 시작')).toHaveValue('11:30');
  await expect(page.getByLabel('4교시 종료')).toHaveValue('12:10');
  await expect(page.getByLabel('5교시 시작')).toHaveValue('13:00');
  await expect(page.getByLabel('5교시 종료')).toHaveValue('13:40');
  await expect(page.getByLabel('1교시 시작')).toHaveAttribute('step', '300');
  await expect(page.getByLabel('1교시 종료')).toHaveAttribute('step', '300');
  await page.getByLabel('월 1교시 운영').check();
  await page.getByLabel('화 1교시 운영').check();
  await page.getByLabel('1교시 시작').fill('09:05');
  await expect(page.getByLabel('1교시 종료')).toHaveValue('09:45');
  await expect(page.getByLabel('1교시 종료')).toHaveClass(/period-time-glow/);
  await page.getByLabel('1교시 종료').fill('09:50');
  await page.locator('#period-target').fill('2');
  await page.getByRole('button', { name: '시정 저장' }).click();
  await expect(page.locator('#period-status')).toHaveText('시정을 저장했습니다.');
  expect(await page.evaluate(() => (window as any).savedPeriods.days.slice(0, 2).map((d: any) => d.periods[0].end))).toEqual([590, 590]);
  await page.getByRole('button', { name: '기본 시간 적용' }).click();
  await expect(page.getByLabel('1교시 종료')).toHaveValue('09:40');
  await page.getByLabel('1교시 시작').fill('09:05');
  await expect(page.getByLabel('1교시 종료')).toHaveValue('09:45');
});
