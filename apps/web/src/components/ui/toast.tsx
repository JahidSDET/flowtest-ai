'use client';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { t } from '@/lib/i18n';

type Kind = 'success' | 'error' | 'info';
type Toast = { id: number; kind: Kind; message: string };
const Ctx = createContext<(kind: Kind, message: string) => void>(() => undefined);

/** Short messages that fade away on their own. Errors stay until closed. Screen readers hear them through a live region. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (kind: Kind, message: string) => {
      const id = Date.now() + Math.random();
      setItems((l) => [...l.slice(-3), { id, kind, message }]);
      if (kind !== 'error') setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );
  const icon = {
    success: <CheckCircle2 aria-hidden className="size-4 text-ok" />,
    error: <TriangleAlert aria-hidden className="size-4 text-bad" />,
    info: <Info aria-hidden className="size-4 text-info" />,
  };
  return (
    <Ctx.Provider value={push}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4"
      >
        {items.map((x) => (
          <div
            key={x.id}
            className="ft-pop pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-card border border-border bg-surface px-3 py-2.5 text-sm shadow-pop"
          >
            <span className="mt-0.5">{icon[x.kind]}</span>
            <span className="flex-1 break-words">{x.message}</span>
            <button
              type="button"
              onClick={() => dismiss(x.id)}
              aria-label={t('common.close')}
              className="grid size-6 place-items-center rounded hover:bg-soft"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const push = useContext(Ctx);
  return useMemo(
    () => ({
      success: (m: string) => push('success', m),
      error: (m: string) => push('error', m),
      info: (m: string) => push('info', m),
    }),
    [push],
  );
}
