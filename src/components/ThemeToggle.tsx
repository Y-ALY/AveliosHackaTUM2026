import { useEffect, useLayoutEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const storageKey = 'avelios.theme';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* Storage can be unavailable in private browser sessions. */ }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export default function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [labelVisible, setLabelVisible] = useState(true);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(storageKey, theme); } catch { /* Keep the session preference. */ }
  }, [theme]);

  useEffect(() => {
    if (compact) return;
    const timer = window.setTimeout(() => setLabelVisible(false), 2500);
    return () => window.clearTimeout(timer);
  }, [compact, theme]);

  const label = `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`;
  return <button
    type="button"
    className={compact ? 'theme-toggle session-tool' : 'secondary theme-toggle session-tool theme-toggle-auto'}
    aria-label={label}
    title={compact ? label : undefined}
    data-label-visible={!compact && labelVisible ? '' : undefined}
    onClick={() => {
      if (!compact) setLabelVisible(true);
      setTheme(current => current === 'light' ? 'dark' : 'light');
    }}
  >
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      {theme === 'dark'
        ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>
        : <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" />}
    </svg>
    <span className={compact ? 'scene-tool-label' : 'theme-toggle-label'}>{label}</span>
  </button>;
}
