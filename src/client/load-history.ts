// Keep only timing information in this tab. Storage may be blocked in the Apps Script iframe.
const key = 'uri-timetable.startup.v1';
function previous(): string[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (Array.isArray(saved)) return saved.filter(item => typeof item === 'string').slice(0, 30);
  } catch { /* In-memory history still works. */ }
  return [];
}
const entries = previous();
export function recordStartup(label: string, start: number, requestMs: number, serverMs?: number) {
  const time = new Date().toLocaleTimeString('ko-KR');
  requestAnimationFrame(() => {
    const elapsed = Math.round(performance.now() - start);
    const server = serverMs == null ? '' : ` · 서버 처리 ${serverMs}ms`;
    entries.unshift(`${time} · ${label} ${elapsed}ms · 초기 요청 ${Math.round(requestMs)}ms${server}`);
    entries.splice(30);
    try { sessionStorage.setItem(key, JSON.stringify(entries)); } catch { /* Storage unavailable. */ }
    const history = document.getElementById('load-history')!;
    history.querySelector('ol')!.replaceChildren(...entries.map(entry => {
      const item = document.createElement('li');
      item.textContent = entry;
      return item;
    }));
    history.hidden = false;
  });
}
