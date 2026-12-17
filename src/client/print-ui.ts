import { callServer } from './request';
import { buildPrintPages, type PrintKind } from '../domain/print-pages';
import { gradeGrid } from '../domain/print-layout';
import type { scheduleView } from '../server/schedule-write';

type View = ReturnType<typeof scheduleView> & { editable?: boolean };
type Result = { ok: true; data: View } | { ok: false; message: string };
const el = (id: string) => document.getElementById(id)!;
const field = (id: string) => el(id) as HTMLSelectElement;

export function setupPrintUI() {
  let view: View | undefined;
  let loading = false;
  const kind = () => field('print-kind').value as PrintKind;
  function targets() {
    if (!view) return;
    const k = kind();
    const options = k === 'school' || k === 'class' ? view.classes
      : k === 'rooms' ? view.rooms : k === 'teacher' || k === 'teachers' ? view.teachers
      : [...new Set(view.classes.map(c => c.grade))].sort((a, b) => a - b).map(g => ({ id: String(g), name: `${g}학년` }));
    field('print-target').replaceChildren(new Option('전체', ''), ...options.map(x => new Option(x.name, x.id)));
  }
  function render() {
    if (!view) return;
    const pages = buildPrintPages(view, [kind()], field('print-target').value || undefined, Number(field('print-rows').value) as 2 | 3);
    el('print-status').textContent = `저장된 ${view.status === 'draft' ? '초안' : view.status} v${view.version} · ${pages.length}쪽`;
    const container = el('print-preview'); container.replaceChildren();
    pages.forEach((page, i) => {
      const section = document.createElement('section'); section.className = 'print-page'; section.dataset.kind = page.kind;
      if (page.tables.length > 4 || (page.tables.length > 2 && page.tables.some(table => table.rows.some(row => row.some(value => value.split('\n').length >= 3))))) section.dataset.dense = 'true';
      const pageHeader = document.createElement('header'); pageHeader.className = 'print-page-header';
      const headingGroup = document.createElement('div');
      const brand = document.createElement('p'); brand.className = 'print-brand'; brand.textContent = '우리시간표 · 학교 기본시간표';
      const heading = document.createElement('h2'); heading.textContent = page.title;
      headingGroup.append(brand, heading);
      const pageMeta = document.createElement('div'); pageMeta.className = 'print-page-meta';
      const version = document.createElement('span'); version.textContent = `${view!.status === 'draft' ? '초안' : view!.status} v${view!.version}`;
      const number = document.createElement('span'); number.textContent = `${i + 1} / ${pages.length}`;
      pageMeta.append(version, number); pageHeader.append(headingGroup, pageMeta); section.append(pageHeader);
      const grid = document.createElement('div'); grid.className = 'print-grid';
      if (page.kind === 'grade') grid.style.gridTemplateColumns = `repeat(${gradeGrid(page.tables.length)?.[0] ?? 2}, minmax(0, 1fr))`;
      if (page.kind === 'teacher' || (page.kind === 'class' && page.tables.length === 1)) grid.style.gridTemplateColumns = '1fr';
      const classLeft = document.createElement('div'); classLeft.className = 'class-print-left';
      const roomSide = document.createElement('div'); roomSide.className = 'class-print-rooms';
      const roomBelow = document.createElement('div'); roomBelow.className = 'class-print-below';
      for (const [tableIndex, item] of page.tables.entries()) {
        const box = document.createElement('div'); box.className = 'print-table';
        if (page.kind === 'class') box.classList.add(tableIndex === 0 ? 'class-print-main' : 'class-print-room');
        const title = document.createElement('h3'); title.textContent = item.title; box.append(title);
        const table = document.createElement('table');
        for (const [index, cells] of item.rows.entries()) {
          const row = table.insertRow();
          for (const [column, value] of cells.entries()) {
            const cell = document.createElement(index === 0 || column === 0 ? 'th' : 'td');
            if (cell instanceof HTMLTableCellElement && cell.tagName === 'TH') cell.scope = index === 0 ? 'col' : 'row';
            cell.textContent = value; row.append(cell);
          }
        }
        box.append(table);
        if (page.kind !== 'class') grid.append(box);
        else if (tableIndex === 0) classLeft.append(box);
        else if (tableIndex <= 4) roomSide.append(box);
        else roomBelow.append(box);
      }
      if (page.kind === 'class') {
        if (roomBelow.hasChildNodes()) classLeft.append(roomBelow);
        grid.append(classLeft);
        if (roomSide.hasChildNodes()) grid.append(roomSide);
      }
      section.append(grid);
      const footer = document.createElement('footer'); footer.className = 'print-page-footer';
      const legend = document.createElement('span'); legend.textContent = '교담 · 교담 수업     ◇ · 특별실';
      const pageNumber = document.createElement('span'); pageNumber.textContent = `${i + 1} / ${pages.length}`;
      footer.append(legend, pageNumber); section.append(footer); container.append(section);
      if (page.kind === 'class') {
        // Measure at the narrower preview width, leaving room for the A4 header and footer.
        const limit = 180 * 96 / 25.4;
        const margin = (element: HTMLElement) => {
          const style = getComputedStyle(element);
          return parseFloat(style.marginTop) + parseFloat(style.marginBottom);
        };
        const available = Math.max(100, limit - pageHeader.offsetHeight - margin(pageHeader) - footer.offsetHeight - margin(footer));
        for (let attempt = 0; attempt < 5 && grid.getBoundingClientRect().height > available; attempt++) {
          const current = parseFloat(grid.style.zoom) || 1;
          grid.style.zoom = String(current * available / grid.getBoundingClientRect().height * 0.99);
        }
      }
    });
    (el('print-browser') as HTMLButtonElement).disabled = !pages.length;
    (el('print-sheet') as HTMLButtonElement).disabled = !pages.length || !view.editable;
    el('print-result').textContent = view.editable ? '' : 'Google 시트 생성은 시간표 담당자만 사용할 수 있습니다.';
  }
  async function load() {
    if (loading) return;
    loading = true; el('print-status').textContent = '시간표를 불러오는 중입니다.';
    try {
      const result = await callServer<Result>('getScheduleData');
      if (!result.ok) throw new Error(result.message);
      view = result.data; targets(); render();
    } catch { view = undefined; el('print-status').textContent = '시간표를 불러오지 못했습니다. 다시 시도해 주세요.'; el('print-preview').replaceChildren(); }
    finally { loading = false; }
  }
  field('print-kind').addEventListener('change', () => { targets(); render(); });
  field('print-target').addEventListener('change', render);
  field('print-rows').addEventListener('change', render);
  el('print-refresh').addEventListener('click', () => void load());
  el('print-browser').addEventListener('click', () => window.print());
  el('print-sheet').addEventListener('click', async () => {
    if (!view || loading) return;
    const button = el('print-sheet') as HTMLButtonElement;
    button.disabled = true; el('print-result').textContent = 'Google 시트를 생성하고 있습니다.';
    try {
      const result = await callServer<{ url: string; pages: number }>('createPrintSpreadsheet', { kind: kind(), selection: field('print-target').value, rows: Number(field('print-rows').value), version: view.version });
      const link = document.createElement('a'); link.href = result.url; link.target = '_blank'; link.rel = 'noopener'; link.textContent = `생성된 시트 열기 · ${result.pages}쪽`;
      el('print-result').replaceChildren(link);
    } catch (error) { el('print-result').textContent = error instanceof Error ? error.message : '시트를 생성하지 못했습니다.'; }
    finally { button.disabled = false; }
  });
  return { open: () => { void load(); } };
}
