'use client';
import { ChevronDown } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '@/lib/i18n';

const SlotContext = createContext<{
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
}>({
  slot: null,
  setSlot: () => undefined,
});

export function ContextPanelProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return <SlotContext.Provider value={{ slot, setSlot }}>{children}</SlotContext.Provider>;
}

/** Where the shell shows the panel: a right column on wide screens, below the page on smaller ones. Empty when no page fills it. */
export function ContextPanelSlot() {
  const { setSlot } = useContext(SlotContext);
  return (
    <aside
      ref={setSlot}
      aria-label={t('panel.label')}
      className="w-full shrink-0 empty:hidden xl:sticky xl:top-20 xl:w-80 xl:self-start"
    />
  );
}

/** A page puts its side information here. On screens narrower than 1280 px it folds into a disclosure. */
export function RightContextPanel({ title, children }: { title: string; children: ReactNode }) {
  const { slot } = useContext(SlotContext);
  const [open, setOpen] = useState(false);
  if (!slot) return null;
  return createPortal(
    <section className="rounded-panel border border-border bg-surface shadow-card">
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="context-panel-body"
          onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between gap-2 px-5 py-4 text-left font-semibold xl:pointer-events-none"
        >
          {title}
          <ChevronDown
            aria-hidden
            className={`size-4 transition-transform xl:hidden ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </h2>
      <div
        id="context-panel-body"
        className={`space-y-4 px-5 pb-5 xl:block ${open ? 'block' : 'hidden'}`}
      >
        {children}
      </div>
    </section>,
    slot,
  );
}
