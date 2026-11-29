import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
  };
}

export function useLocationHref(): string {
  return useSyncExternalStore(subscribe, () => location.href);
}

export function navigateTo(href: string, replace = false): void {
  const url = new URL(href, location.href);
  if (url.href === location.href) return;
  if (replace) history.replaceState(history.state, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
}

export function modeHref(path: '/' | '/student' | '/teacher' = '/') {
  const params = new URLSearchParams(location.search);
  for (const key of ['role', 'review', 'debrief', 'teacherPreview', 'panel', 'chart', 'view', 'period', 'activity', 'company']) params.delete(key);
  if (path !== '/student' || location.pathname !== '/') params.delete('choose');
  if (path !== '/student') params.delete('patient');
  return params.size ? `${path}?${params}` : path;
}
