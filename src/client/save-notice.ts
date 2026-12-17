import type { scheduleView, ScheduleRequest } from '../server/schedule-write';
import { callServer } from './request';

type View = ReturnType<typeof scheduleView> & { editable: boolean };

export function saveScheduleWithNotice(label: string, request: ScheduleRequest, committed: () => void, load: (saved?: View) => Promise<boolean>) {
  return saveWithNotice(label, async () => {
    const result = await callServer<{ version: number; view?: View }>('saveScheduleEntry', request);
    committed();
    const saved = result?.view;
    if (saved && saved.version === result.version && saved.version >= request.baseVersion) {
      return load(saved);
    }
    return false;
  }, load);
}

// Keep each operation's feedback visible even when its form is scrolled out of view.
export async function saveWithNotice(label: string, write: () => Promise<void | boolean>, refresh?: () => Promise<boolean>) {
  const started = performance.now();
  const host = document.getElementById('save-notices')!;
  host.querySelectorAll('[data-done]').forEach(item => item.remove());
  const notice = document.createElement('div');
  notice.className = 'save-notice';
  notice.textContent = `${label} 저장 중…`;
  host.append(notice);

  function finish(message: string, warning: boolean) {
    notice.dataset.done = warning ? 'warning' : 'success';
    notice.textContent = message;
    window.setTimeout(() => notice.remove(), warning ? 6000 : 2200);
  }

  let alreadyLoaded;
  try {
    alreadyLoaded = await write();
  } catch (error) {
    finish(`${label} 저장 결과를 확인하지 못했습니다. 화면의 안내를 확인해 주세요.`, true);
    throw error;
  }
  if (refresh && !alreadyLoaded) {
    notice.textContent = '저장 완료 · 최신 자료 불러오는 중…';
    let loaded = false;
    try {
      loaded = await refresh();
    } finally {
      if (!loaded) finish('저장했지만 최신 자료를 불러오지 못했습니다. 다시 불러와 주세요.', true);
    }
    if (!loaded) return false;
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  finish(`${label} 저장 완료 · ${seconds}초`, false);
  return true;
}
