import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('reveals the correct menu and timetable together without a second request', async ({ page }) => {
  await page.addInitScript(() => {
    const target = { id: 'c1', name: '2학년 4반', grade: 2 };
    const firstTimetable = { target, bells: [{ day: '화', period: 1 }], targets: [], version: 7 };
    (window as any).google = { script: { run: { withSuccessHandler: (done: Function) => ({ withFailureHandler: () => ({
      getBootstrap: () => {
        (window as any).finish = () => done({ ok: true, serverMs: 42, data: { role: 'admin', classes: [target], version: 7, firstTimetable } });
      },
      getTimetable: () => { (window as any).extraRequest = true; }
    }) }) } } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await expect(page.locator('#startup')).toBeVisible();
  await expect(page.locator('nav')).toBeHidden();
  await expect(page.locator('#class-screen')).toBeHidden();
  await page.evaluate(() => (window as any).finish());
  await expect(page.locator('#school-nav')).toBeVisible();
  await expect(page.locator('#title')).toHaveText('2학년 4반');
  await expect(page.locator('#timetable table')).toBeVisible();
  await expect(page.locator('#startup')).toBeHidden();
  expect(await page.evaluate(() => (window as any).extraRequest)).toBeUndefined();
  await page.locator('#load-history summary').click();
  await expect(page.locator('#load-history li')).toContainText('서버 처리 42ms');
  await expect(page.locator('#load-history')).not.toContainText('2학년 4반');
});

test('keeps menus hidden on failure and reloads an inconsistent first class after retry', async ({ page }) => {
  await page.addInitScript(() => {
    let failed = false;
    const target = { id: 'c1', name: '1학년 1반', grade: 1 };
    (window as any).google = { script: { run: { withSuccessHandler: (done: Function) => ({ withFailureHandler: (fail: Function) => ({
      getBootstrap: () => {
        if (!failed) { failed = true; fail(); return; }
        done({ ok: true, data: { role: 'teacher', classes: [target], version: 7, firstTimetable: { target, version: 6 } } });
      },
      getTimetable: () => done({ ok: true, data: { target, version: 7, bells: [], targets: [] } })
    }) }) } } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await expect(page.locator('nav')).toBeHidden();
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.locator('#version')).toContainText('v7');
  await expect(page.locator('#school-nav')).toBeHidden();
  await expect(page.locator('#load-history li')).toHaveCount(2);
});

test('renders a class and ignores a delayed previous response', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'teacher', classes: [{ id: '3-1', name: '3학년 1반', grade: 3 }, { id: '3-2', name: '3학년 2반', grade: 3 }] } });
      request.getTimetable = (id: string) => setTimeout(() => callback({ ok: true, data: { target: { id, name: id === '3-1' ? '3학년 1반' : '3학년 2반' }, bells: [{ day: '월', period: 1 }], targets: [{ subject: '국어', hours: 5 }], version: 0 } }), id === '3-1' ? 300 : 20);
      request.importInitialData = (payload: unknown) => { (window as any).importRequest = payload; callback({ classes: 1, periods: 1, targets: 1 }); };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.locator('#classes').selectOption('3-2');
  await page.locator('#classes').selectOption('3-1');
  await page.locator('#classes').selectOption('3-2');
  await expect(page.locator('#title')).toHaveText('3학년 2반');
  await page.waitForTimeout(400);
  await expect(page.locator('#title')).toHaveText('3학년 2반');
  await expect(page.getByText('국어 · 배정 0 / 목표 5차시 · 남음 5')).toBeVisible();
  await expect(page.locator('#edit-mode')).toHaveText('읽기 전용');
  await page.getByText('기초자료 등록').click();
  await page.getByLabel('학급 자료').fill('학년\t학급수\n1\t1');
  await page.getByLabel('시정 자료').fill('학년\t요일\t교시\t시작\t종료\t다음교시연속가능\n1\t월\t1\t09:00\t09:40\tY');
  await page.getByLabel('시수 자료').fill('학년\t과목\t주당시수\n1\t국어\t1');
  await page.getByRole('button', { name: '자료 검사' }).click();
  await expect(page.locator('#import-result')).toContainText('학급 1개 · 운영 1칸');
  await page.getByRole('button', { name: '빈 원본에 등록' }).click();
  await expect(page.locator('#import-result')).toContainText('저장했습니다');
  expect(await page.evaluate(() => (window as any).importRequest.classes)).toContain('1\t1');
  await page.getByLabel('시정 자료').fill('잘못된 자료');
  await page.getByRole('button', { name: '자료 검사' }).click();
  await expect(page.locator('#import-result')).toContainText('확인하세요');
  expect(readFileSync('dist/Index.html', 'utf8')).toContain('우리시간표');
});

test('edits an assigned class and sends the changed subject for saving', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'teacher', classes: [{ id: 'c1', name: '3학년 1반', grade: 3 }] } });
      request.getTimetable = () => callback({ ok: true, data: { target: { id: 'c1', name: '3학년 1반', grade: 3 }, bells: [{ day: '월', period: 1 }], targets: [{ id: 's1', subject: '국어', hours: 1 }, { id: 's2', subject: '수학', hours: 1 }], slots: [{ day: '월', period: 1, subject: 's1', locked: false, reservation: null }], editable: true, classRevision: 'rev', version: 1 } });
      request.saveSheetHomeroom = (payload: unknown) => { (window as any).savedRequest = payload; callback({ ok: true, data: { version: 2 } }); };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await expect(page.locator('#summary')).toHaveText('운영 1칸 · 미배정 0칸');
  await expect(page.locator('#edit-mode')).toHaveText('편집 가능');
  await expect(page.getByText('국어 · 배정 1 / 목표 1차시')).toBeVisible();
  await expect(page.locator('.subject').filter({ hasText: '국어' })).toHaveClass(/subject-complete/);
  await expect(page.locator('.subject').filter({ hasText: '수학' })).not.toHaveClass(/subject-complete/);
  await page.getByLabel('월 1교시 과목').selectOption('s2');
  await expect(page.getByText('국어 · 배정 0 / 목표 1차시 · 남음 1')).toBeVisible();
  await expect(page.getByText('수학 · 배정 1 / 목표 1차시')).toBeVisible();
  await expect(page.locator('.subject').filter({ hasText: '수학' })).toHaveClass(/subject-complete/);
  await expect(page.locator('.subject').filter({ hasText: '국어' })).not.toHaveClass(/subject-complete/);
  await page.getByLabel('월 1교시 과목').selectOption('');
  await expect(page.locator('#summary')).toHaveText('운영 1칸 · 미배정 1칸');
  await page.getByLabel('월 1교시 과목').selectOption('s2');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.locator('#status')).toContainText('저장됨');
  expect(await page.evaluate(() => (window as any).savedRequest.changes)).toEqual([{ day: '월', period: 1, before: 's1', after: 's2' }]);
});

test('an administrator edits another class and sees the saved value after reload', async ({ page }) => {
  await page.addInitScript(() => {
    let subject = 's1'; let version = 1;
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [{ id: 'c2', name: '3학년 2반', grade: 3 }] } });
      request.getTimetable = () => callback({ ok: true, data: { target: { id: 'c2', name: '3학년 2반', grade: 3 }, bells: [{ day: '월', period: 1 }], targets: [{ id: 's1', subject: '국어', hours: 1 }, { id: 's2', subject: '수학', hours: 1 }], slots: [{ day: '월', period: 1, subject, locked: false, reservation: null }], editable: true, classRevision: String(version), version } });
      request.saveSheetHomeroom = (payload: { changes: { after: string }[] }) => { subject = payload.changes[0].after; version++; callback({ ok: true, data: { version } }); };
      (window as any).serverSubject = () => subject;
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByLabel('월 1교시 과목').selectOption('s2');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.locator('#status')).toHaveText('저장됨');
  await expect(page.getByLabel('월 1교시 과목')).toHaveValue('s2');
  expect(await page.evaluate(() => (window as any).serverSubject())).toBe('s2');
});

test('a failed save can reload the current server value', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'admin', classes: [{ id: 'c1', name: '3학년 1반', grade: 3 }] } });
      request.getTimetable = () => callback({ ok: true, data: { target: { id: 'c1', name: '3학년 1반', grade: 3 }, bells: [{ day: '월', period: 1 }], targets: [{ id: 's1', subject: '국어', hours: 1 }, { id: 's2', subject: '수학', hours: 1 }], slots: [{ day: '월', period: 1, subject: 's1', locked: false, reservation: null }], editable: true, classRevision: 'rev', version: 1 } });
      request.saveSheetHomeroom = () => callback({ ok: false, message: 'error' });
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByLabel('월 1교시 과목').selectOption('s2');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '다시 불러오기' }).click();
  await expect(page.getByLabel('월 1교시 과목')).toHaveValue('s1');
  await expect(page.locator('#status')).toHaveText('현재 저장된 자료를 불러왔습니다.');
});

test('drags a subject into an editable lesson and saves it, while locked cells stay unchanged', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'teacher', classes: [{ id: 'c1', name: '3학년 1반', grade: 3 }] } });
      request.getTimetable = () => callback({ ok: true, data: { target: { id: 'c1', name: '3학년 1반', grade: 3 }, bells: [{ day: '월', period: 1 }, { day: '월', period: 2 }], targets: [{ id: 's1', subject: '국어', hours: 1 }, { id: 's2', subject: '수학', hours: 2 }], slots: [{ day: '월', period: 1, subject: 's1', locked: false, reservation: '도서관' }, { day: '월', period: 2, subject: 's1', locked: true, reservation: null }], editable: true, classRevision: 'rev', version: 1 } });
      request.saveSheetHomeroom = (payload: unknown) => { (window as any).savedRequest = payload; callback({ ok: true, data: { version: 2 } }); };
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  const card = page.locator('.subject-draggable').filter({ hasText: '수학' });
  await card.dragTo(page.locator('td[data-day="월"][data-period="1"]'));
  await expect(page.getByLabel('월 1교시 과목')).toHaveValue('s2');
  await expect(page.getByText('수학 · 배정 1 / 목표 2차시 · 남음 1')).toBeVisible();
  await expect(page.getByText('특별실 · 도서관')).toBeVisible();
  await expect(page.getByText('국어 · 교담')).toBeVisible();
  expect(await page.locator('td[data-day="월"][data-period="2"]').count()).toBe(0);
  await page.getByRole('button', { name: '저장' }).click();
  expect(await page.evaluate(() => (window as any).savedRequest.changes)).toEqual([{ day: '월', period: 1, before: 's1', after: 's2' }]);
});
