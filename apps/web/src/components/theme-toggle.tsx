'use client';
import { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { t } from '@/lib/i18n';

/** Light or dark theme, remembered on this device. Nothing sensitive is stored. */
export function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    // The inline script in layout.tsx already set the class; just mirror it into state.
    const sync = () => setDark(document.documentElement.classList.contains('dark'));
    sync();
    window.addEventListener('ft-theme', sync);
    return () => window.removeEventListener('ft-theme', sync);
  }, []);
  const toggle = useCallback(() => {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.style.colorScheme = next ? 'dark' : 'light';
    localStorage.setItem('ft-theme', next ? 'dark' : 'light');
    window.dispatchEvent(new Event('ft-theme')); // keeps every toggle on the page in step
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
