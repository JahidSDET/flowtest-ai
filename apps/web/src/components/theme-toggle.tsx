'use client';
import { useEffect, useState } from 'react';
import { t } from '@/lib/i18n';

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const stored = localStorage.getItem('ft-theme');
    const isDark = stored
      ? stored === 'dark'
      : window.matchMedia('(prefers-color-scheme: dark)').matches;
    setDark(isDark);
    document.documentElement.classList.toggle('dark', isDark);
  }, []);
  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('ft-theme', next ? 'dark' : 'light');
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      aria-label={t('theme.toggle')}
      className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-background"
    >
      {dark ? 'Dark' : 'Light'}
    </button>
  );
}
