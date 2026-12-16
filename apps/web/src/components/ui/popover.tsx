'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** A small menu opened by a button. Closes on Esc, outside click, or when a link inside is used. Never wider than the screen. */
export function Popover({
  label,
  trigger,
  children,
  triggerClassName = '',
  width = 'w-72',
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  triggerClassName?: string;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`grid size-11 place-items-center rounded-full border border-transparent hover:bg-soft sm:size-10 ${triggerClassName}`}
      >
        {trigger}
        <span className="sr-only">{label}</span>
      </button>
      {open && (
        <div
          id={id}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a,[data-close]')) setOpen(false);
          }}
          className={`ft-pop absolute right-0 top-full z-50 mt-2 max-w-[calc(100vw-1.5rem)] rounded-card border border-border bg-surface p-2 shadow-pop ${width}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
