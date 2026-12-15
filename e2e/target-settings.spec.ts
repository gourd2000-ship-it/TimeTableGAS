import { test, expect } from '@playwright/test';

test('edits grade targets and loads the weekly reference example', async ({ page }) => {
  await page.addInitScript(() => {
    const classes = [{ id: '3-1', name: '3학년 1반', grade: 3, subjects: ['s1'], slots: [] }];
    const view: any = { version: 1, status: 'draft', editable: true, classes, periods: [], weeklyTargets: [], subjects: [{ id: 's1', name: '체육' }], targets: [{ grade: 3, subjectId: 's1', hours: 2 }], rooms: [], teachers: [], reservations: [], lessons: [], cards: [], assignments: [] };
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', canManage: true, classes, version: view.version } });
      request.getTimetable = () => callback({ ok: true, data: { target: classes[0], bells: [], targets: [], version: view.version, editable: true, slots: [] } });
      request.getScheduleData = () => callback({ ok: true, data: structuredClone(view) });
      request.saveScheduleEntry = (input: any) => { (window as any).savedTargets = input; view.targets = input.targets.map((t: any) => ({ grade: input.grade, subjectId: t.subjectId, hours: t.hours })); view.subjects = input.targets.map((t: any) => ({ id: t.subjectId, name: t.name })); view.version++; callback({ version: view.version }); };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByText('학년별 과목·목표 시수 설정').click();
  await expect(page.getByLabel('체육 주당 목표 시수')).toHaveValue('2');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '현재 학년에 기준 예시 불러오기' }).click();
  await expect(page.locator('#target-content')).toContainText('주당 목표 합계 26시간');
  await expect(page.getByLabel('체육 주당 목표 시수')).toHaveValue('3');
  await page.getByLabel('국어 주당 목표 시수').fill('6');
  await page.getByRole('button', { name: '과목·시수 저장' }).click();
  await expect(page.locator('#target-status')).toContainText('저장했습니다');
  expect(await page.evaluate(() => (window as any).savedTargets.targets.find((t: any) => t.name === '국어').hours)).toBe(6);
});
