'use client';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '@/lib/i18n';

/** A panel that slides in from a side. Uses the browser's own modal dialog, so focus is trapped and Esc closes it. */
export function ResponsiveDrawer({
  open,
  onClose,
  title,
  side = 'left',
  children,
  bare = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: 'left' | 'right';
  children: ReactNode;
  /** No title bar: the content brings its own close control. */
  bare?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const edge = side === 'left' ? 'left-0 mr-auto' : 'right-0 ml-auto';
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`fixed inset-y-0 m-0 h-dvh max-h-none w-[min(22rem,88vw)] max-w-none overflow-y-auto border-0 bg-surface p-0 text-text shadow-pop backdrop:bg-black/50 ${edge}`}
    >
      {!bare && (
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="grid size-10 place-items-center rounded-control hover:bg-soft"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
      )}
      {open && children}
    </dialog>
  );
}
