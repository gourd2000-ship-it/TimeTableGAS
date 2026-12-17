import { test, expect } from '@playwright/test';

test('requires the administrator to register classes and assigned homeroom accounts first', async ({ page }) => {
  await page.addInitScript(() => {
    let ready = false, version = 0;
    let classes = [{ id: '1-1', grade: 1, number: 1, name: '1학년 1반', teacherName: '', email: '' }];
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', canManage: true, classes: ready ? classes : [], needsSchoolSetup: !ready, version } });
      request.getSchoolSetup = () => callback({ ok: true, data: { classes: structuredClone(classes), complete: ready, version } });
      request.saveSchoolSetup = (input: any) => { (window as any).savedSchool = input; classes = input.classes; ready = true; version++; callback({ version }); };
      request.getTimetable = (id: string) => callback({ ok: true, data: { target: { id, name: classes.find(c => c.id === id)?.name }, bells: [], targets: [], version } });
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await expect(page.locator('#class-screen')).toBeVisible();
  await expect(page.locator('nav [data-screen]')).toHaveText(['학급·담임 설정', '학년별 시정', '특별실 배정', '교담 수업', '학급 시간표', '시간표 출력']);
  await page.getByRole('button', { name: '학급·담임 설정' }).click();
  await expect(page.locator('#school-screen')).toBeVisible();
  await page.getByLabel('1학년 학급 수').fill('2');
  await page.getByRole('button', { name: '학급 수 반영' }).click();
  await page.getByLabel('1학년 1반 담임 이름').fill('김교사');
  await page.getByLabel('1학년 1반 담임 Google 계정 이메일').fill('a@example.test');
  await page.getByLabel('1학년 2반 담임 이름').fill('이교사');
  await page.getByLabel('1학년 2반 담임 Google 계정 이메일').fill('b@example.test');
  await page.getByRole('button', { name: '학급과 담임 저장' }).click();
  await expect(page.locator('#school-status')).toHaveText('학급과 담임을 저장했습니다.');
  expect(await page.evaluate(() => (window as any).savedSchool.classes.map((c: any) => [c.id, c.email]))).toEqual([['1-1', 'a@example.test'], ['1-2', 'b@example.test']]);
  await page.getByRole('button', { name: '학급 시간표' }).click();
  await expect(page.locator('#classes option')).toHaveCount(2);
});

test('fills twelve test classes and saves without accounts', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', canManage: true, classes: [], needsSchoolSetup: !(window as any).savedSchool, version: 0 } });
      request.getSchoolSetup = () => callback({ ok: true, data: { classes: (window as any).savedSchool?.classes ?? [], complete: !!(window as any).savedSchool, version: 0 } });
      request.saveSchoolSetup = (input: any) => { (window as any).savedSchool = input; callback({ version: 1 }); };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '학급·담임 설정' }).click();
  await page.getByRole('button', { name: '테스트 학급 일괄 입력' }).click();
  await expect(page.locator('.school-class')).toHaveCount(12);
  await expect(page.locator('.school-grade')).toHaveCount(6);
  await page.setViewportSize({ width: 1500, height: 900 });
  const wide = await page.locator('.school-grade').evaluateAll(groups => groups.slice(0, 3).map(group => group.getBoundingClientRect().top));
  expect(new Set(wide).size).toBe(1);
  await page.setViewportSize({ width: 700, height: 900 });
  const narrow = await page.locator('.school-grade').evaluateAll(groups => groups.slice(0, 2).map(group => group.getBoundingClientRect().top));
  expect(narrow[1]).toBeGreaterThan(narrow[0]);
  await expect(page.getByLabel('6학년 2반 담임 이름')).toHaveValue('6학년 2반 담임');
  await page.getByRole('button', { name: '학급과 담임 저장' }).click();
  await expect(page.locator('#school-status')).toHaveText('학급과 담임을 저장했습니다.');
  expect(await page.evaluate(() => (window as any).savedSchool.classes.every((c: any) => c.email === '' && !!c.teacherName))).toBe(true);
});
