import { test, expect } from '@playwright/test';

test('previews a saved class and sends the selected version for sheet creation', async ({ page }) => {
  await page.addInitScript(() => {
    const data = {
      version: 4, status: 'draft', editable: true,
      classes: [{ id: 'c1', name: '1학년 1반', grade: 1, subjects: ['s1'], slots: [{ day: '월', period: 1, subject: 's1', locked: false, reservation: null }] }],
      subjects: [{ id: 's1', name: '국어' }], rooms: [], teachers: [], periods: [], reservations: [], lessons: []
    };
    (window as any).google = { script: { run: { withSuccessHandler: (done: Function) => ({ withFailureHandler: () => ({
      getBootstrap: () => done({ ok: true, data: { role: 'admin', classes: [], needsSetup: true } }),
      getScheduleData: () => done({ ok: true, data }),
      createPrintSpreadsheet: (request: unknown) => { (window as any).printRequest = request; done({ url: 'https://example.com/sheet', pages: 1 }); }
    }) }) } } };
  });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '시간표 출력' }).click();
  await expect(page.locator('#print-status')).toContainText('v4 · 1쪽');
  await expect(page.locator('#print-preview')).toContainText('국어');
  await page.locator('#print-kind').selectOption('class');
  await page.locator('#print-target').selectOption('c1');
  await page.getByRole('button', { name: 'Google 시트 생성' }).click();
  await expect(page.getByRole('link', { name: '생성된 시트 열기 · 1쪽' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).printRequest)).toEqual({ kind: 'class', selection: 'c1', rows: 2, version: 4 });
});

test('fits two timetables per row in preview and print', async ({ page }) => {
  await page.addInitScript(() => {
    const classes = Array.from({ length: 13 }, (_, i) => ({
      id: `c${i + 1}`, name: `1학년 ${i + 1}반`, grade: 1, subjects: ['s1'],
      slots: ['월', '화', '수', '목', '금'].flatMap(day => Array.from({ length: 6 }, (_, p) =>
        ({ day, period: p + 1, subject: 's1', locked: true, reservation: '컴퓨터실' })))
    }));
    const data = { version: 1, status: 'draft', editable: true, classes, subjects: [{ id: 's1', name: '창의적 체험활동' }], rooms: [], teachers: [], periods: [], reservations: [], lessons: [] };
    (window as any).google = { script: { run: { withSuccessHandler: (done: Function) => ({ withFailureHandler: () => ({
      getBootstrap: () => done({ ok: true, data: { role: 'admin', classes: [], needsSetup: true } }),
      getScheduleData: () => done({ ok: true, data })
    }) }) } } };
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '시간표 출력' }).click();
  await expect(page.locator('#print-preview .print-page')).toHaveCount(4);
  for (const media of ['screen', 'print'] as const) {
    await page.emulateMedia({ media });
    const boxes = await page.locator('#print-preview .print-page').first().locator('.print-table').evaluateAll(items => items.map(item => {
      const box = item.getBoundingClientRect(), table = item.querySelector('table')!.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, width: box.width, tableWidth: table.width };
    }));
    expect(boxes).toHaveLength(4);
    expect(boxes[0].top).toBe(boxes[1].top);
    expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right);
    expect(boxes[2].top).toBeGreaterThan(boxes[0].top);
    for (const box of boxes) expect(box.tableWidth).toBeLessThanOrEqual(box.width + 0.5);
  }
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [])).toHaveLength(4);
});

test('gives the class timetable more space and stacks related rooms', async ({ page }) => {
  await page.addInitScript(() => {
    const days = ['월', '화', '수', '목', '금'];
    const slots = days.flatMap(day => Array.from({ length: 6 }, (_, p) => ({ day, period: p + 1, subject: 's1', locked: p === 2, reservation: p === 2 ? '과학실' : null })));
    const rooms = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, name: `특별실 ${i + 1}`, capacity: 1 }));
    const data = {
      version: 1, status: 'draft', editable: true,
      classes: [{ id: 'c1', name: '3학년 1반', grade: 3, subjects: ['s1'], slots }],
      subjects: [{ id: 's1', name: '창의적 체험활동' }], rooms, teachers: [],
      periods: days.flatMap(day => Array.from({ length: 6 }, (_, p) => ({ day, period: p + 1, grade: 3, start: 540, end: 580 }))),
      reservations: rooms.map((r, i) => ({ id: `res${i}`, roomId: r.id, participants: days.flatMap(day => Array.from({ length: 6 }, (_, p) => ({ classId: 'c1', day, period: p + 1, length: 1 }))) })), lessons: []
    };
    (window as any).printManyRooms = data;
    (window as any).google = { script: { run: { withSuccessHandler: (done: Function) => ({ withFailureHandler: () => ({
      getBootstrap: () => done({ ok: true, data: { role: 'admin', classes: [], needsSetup: true } }),
      getScheduleData: () => done({ ok: true, data })
    }) }) } } };
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto('file:///' + process.cwd().replaceAll('\\', '/') + '/dist/Index.html');
  await page.getByRole('button', { name: '시간표 출력' }).click();
  await page.locator('#print-kind').selectOption('class');
  await expect(page.locator('#print-preview .print-page')).toHaveCount(1);
  for (const media of ['screen', 'print'] as const) {
    await page.emulateMedia({ media });
    const boxes = await page.locator('.print-page').first().evaluate(el => [
      ...Array.from(el.querySelectorAll('.class-print-main')),
      ...Array.from(el.querySelectorAll('.class-print-rooms .class-print-room')),
      ...Array.from(el.querySelectorAll('.class-print-below .class-print-room'))
    ].map(item => {
      const box = item.getBoundingClientRect(), table = item.querySelector('table')!.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, tableWidth: table.width };
    }));
    expect(boxes).toHaveLength(7);
    expect(boxes[0].width / (boxes[0].width + boxes[1].width)).toBeGreaterThan(0.6);
    expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].left);
    expect(boxes[1].left).toBe(boxes[2].left);
    expect(boxes[2].top).toBeGreaterThan(boxes[1].top);
    expect(boxes[5].top).toBeGreaterThanOrEqual(boxes[0].bottom);
    expect(boxes[5].right).toBeLessThanOrEqual(boxes[1].left);
    expect(boxes[5].top).toBe(boxes[6].top);
    expect(boxes[5].right).toBeLessThanOrEqual(boxes[6].left);
    for (const box of boxes) expect(box.tableWidth).toBeLessThanOrEqual(box.width + 0.5);
  }
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [])).toHaveLength(1);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => {
    const data = (window as any).printManyRooms;
    for (let i = 6; i < 10; i++) {
      data.rooms.push({ id: `r${i}`, name: `특별실 ${i + 1}`, capacity: 1 });
      data.reservations.push({ ...data.reservations[0], id: `res${i}`, roomId: `r${i}` });
    }
  });
  await page.getByRole('button', { name: '최신 자료 불러오기' }).click();
  await expect(page.locator('.print-page .class-print-room')).toHaveCount(10);
  await page.emulateMedia({ media: 'print' });
  const crowded = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect((crowded.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [])).toHaveLength(1);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => {
    const data = (window as any).printManyRooms;
    data.rooms.splice(5);
    data.reservations.splice(5);
  });
  await page.getByRole('button', { name: '최신 자료 불러오기' }).click();
  await expect(page.locator('.print-page .class-print-room')).toHaveCount(5);
  await page.emulateMedia({ media: 'print' });
  const fiveRooms = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect((fiveRooms.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [])).toHaveLength(1);
});
