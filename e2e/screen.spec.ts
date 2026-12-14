import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('renders a class and ignores a delayed previous response', async ({ page }) => {
  await page.addInitScript(() => {
    const runner: any = {};
    runner.withSuccessHandler = (callback: (value: unknown) => void) => {
      const request: any = { withFailureHandler: () => request };
      request.getBootstrap = () => callback({ ok: true, data: { role: 'teacher', classes: [{ id: '3-1', name: '3학년 1반', grade: 3 }, { id: '3-2', name: '3학년 2반', grade: 3 }] } });
      request.getTimetable = (id: string) => setTimeout(() => callback({ ok: true, data: { target: { id, name: id === '3-1' ? '3학년 1반' : '3학년 2반' }, bells: [{ day: '월', period: 1 }], targets: [{ subject: '국어', hours: 5 }], version: 0 } }), id === '3-1' ? 300 : 20);
      return request;
    };
    (window as any).google = { script: { run: runner } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.locator('#classes').selectOption('3-2');
  await expect(page.locator('#title')).toHaveText('3학년 2반');
  await page.waitForTimeout(400);
  await expect(page.locator('#title')).toHaveText('3학년 2반');
  await expect(page.getByText('국어 · 목표 5차시')).toBeVisible();
  await page.getByText('기초자료 붙여넣기 미리보기').click();
  await page.getByLabel('학급 자료').fill('학년\t학급수\n1\t1');
  await page.getByLabel('시정 자료').fill('학년\t요일\t교시\t시작\t종료\t다음교시연속가능\n1\t월\t1\t09:00\t09:40\tY');
  await page.getByLabel('시수 자료').fill('학년\t과목\t주당시수\n1\t국어\t1');
  await page.getByRole('button', { name: '자료 검사' }).click();
  await expect(page.locator('#import-result')).toContainText('동일 2건');
  await expect(page.locator('#import-result')).toContainText('수정 1건');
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
  await page.getByLabel('월 1교시 과목').selectOption('s2');
  await page.getByRole('button', { name: '저장' }).click();
  await expect(page.locator('#status')).toContainText('저장됨');
  expect(await page.evaluate(() => (window as any).savedRequest.changes)).toEqual([{ day: '월', period: 1, before: 's1', after: 's2' }]);
});
