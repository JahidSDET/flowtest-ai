import type { RunStatus } from '@flowtest/contracts';
import { t, type MessageKey } from '@/lib/i18n';

const tone: Record<RunStatus, string> = {
  QUEUED: 'bg-background text-muted',
  RUNNING: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  PASSED: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200',
  FAILED: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  ERROR: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  CANCELLED: 'bg-background text-muted',
  TIMED_OUT: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
};

/** Colour and words, never colour alone. */
export function RunStatusBadge({ status }: { status: RunStatus }) {
  return (
    <span
      className={`rounded-full border border-border px-2 py-0.5 text-xs font-medium ${tone[status]}`}
    >
      {t(`runs.status.${status}` as MessageKey)}
    </span>
  );
}
