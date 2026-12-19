'use client';
import { useEffect, useRef, useState } from 'react';
import { t, type MessageKey } from '@/lib/i18n';
import { buttonClass } from '@/components/form';

const LIST: { keys: string; label: MessageKey }[] = [
  { keys: 'Ctrl + K', label: 'shortcuts.palette' },
  { keys: '?', label: 'shortcuts.help' },
  { keys: 'Esc', label: 'shortcuts.close' },
  { keys: '↑ ↓ Enter', label: 'shortcuts.choose' },
];

/** Press ? (outside a text box) to see the keyboard shortcuts. */
export function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));
      if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey) setOpen((o) => !o);
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (open) close.current?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('shortcuts.title')}
        className="w-full max-w-sm rounded-lg border border-border bg-surface p-5 shadow-xl"
      >
        <h2 className="mb-3 font-medium">{t('shortcuts.title')}</h2>
        <dl className="space-y-2 text-sm">
          {LIST.map((s) => (
            <div key={s.keys} className="flex justify-between gap-4">
              <dt>{t(s.label)}</dt>
              <dd>
                <kbd className="rounded border border-border px-1.5 py-0.5 text-xs">{s.keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
        <button
          ref={close}
          type="button"
          onClick={() => setOpen(false)}
          className={buttonClass('secondary', 'mt-4')}
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}
