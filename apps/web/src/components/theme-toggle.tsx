'use client';
import { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { t } from '@/lib/i18n';

/** Light or dark theme, remembered on this device. Nothing sensitive is stored. */
export function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const stored = localStorage.getItem('ft-theme');
    const isDark = stored
      ? stored === 'dark'
      : window.matchMedia('(prefers-color-scheme: dark)').matches;
    setDark(isDark);
    document.documentElement.classList.toggle('dark', isDark);
  }, []);
  const toggle = useCallback(() => {
    setDark((d) => {
      const next = !d;
      document.documentElement.classList.toggle('dark', next);
      localStorage.setItem('ft-theme', next ? 'dark' : 'light');
      return next;
    });
  }, []);
  return { dark, toggle };
}

export function ThemeToggle() {
  const { dark, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      aria-label={t('theme.toggle')}
      className="grid size-11 place-items-center rounded-full hover:bg-soft"
    >
      {dark ? <Sun aria-hidden className="size-5" /> : <Moon aria-hidden className="size-5" />}
    </button>
  );
}
