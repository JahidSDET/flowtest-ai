import { Layers, Monitor, Network } from 'lucide-react';
import type { RunKind, RunStatus } from '@flowtest/contracts';
import { StatusBadge, type Tone } from '@/components/ui/status-badge';
import { API_TESTING_ENABLED } from '@/lib/features';
import { t, type MessageKey } from '@/lib/i18n';

const runTone: Record<RunStatus, Tone> = {
  QUEUED: 'neutral',
  RUNNING: 'info',
  PASSED: 'ok',
  FAILED: 'bad',
  ERROR: 'bad',
  CANCELLED: 'neutral',
  TIMED_OUT: 'warn',
};

/** Colour, icon and words, never colour alone. */
export function RunStatusBadge({ status }: { status: RunStatus }) {
  return (
    <StatusBadge tone={runTone[status]}>{t(`runs.status.${status}` as MessageKey)}</StatusBadge>
  );
}

const kindIcon = { UI: Monitor, API: Network, UI_API: Layers } as const;

/** What a run exercised, in its own colour: UI blue, API green, both purple. Words and an icon, never colour alone. */
const kindStyle = {
  UI: 'bg-info-soft text-info',
  API: 'bg-ok-soft text-ok',
  UI_API: 'bg-[#ece6fb] text-[#5b3aa8] dark:bg-[#2a2145] dark:text-[#c3b1f2]',
} as const;
export function RunKindBadge({ kind }: { kind: RunKind }) {
  const Icon = kindIcon[kind];
  return (
    <span
      title={t(`runs.kindHelp.${kind}` as MessageKey)}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${kindStyle[kind]}`}
    >
      <Icon aria-hidden className="size-3" />
      {t(`runs.kind.${kind}` as MessageKey)}
    </span>
  );
}

/** All / UI / API filter for lists of runs. UI + API runs show under both UI and API. */
export type KindFilter = 'ALL' | 'UI' | 'API';
export const matchesKind = (kind: RunKind, f: KindFilter) =>
  f === 'ALL' || kind === f || kind === 'UI_API';

export function KindFilterChips({
  value,
  onChange,
}: {
  value: KindFilter;
  onChange: (f: KindFilter) => void;
}) {
  if (!API_TESTING_ENABLED) return null;
  return (
    <div role="group" aria-label={t('runs.filterKind')} className="flex flex-wrap gap-2">
      {(['ALL', 'UI', 'API'] as const).map((f) => (
        <button
          key={f}
          type="button"
          aria-pressed={value === f}
          onClick={() => onChange(f)}
          className={`inline-flex min-h-10 items-center rounded-control border px-3 text-sm ${value === f ? 'border-primary bg-soft font-medium' : 'border-border bg-surface hover:bg-soft'}`}
        >
          {f === 'ALL' ? t('runs.filterAll') : t(`runs.kind.${f}` as MessageKey)}
        </button>
      ))}
    </div>
  );
}
