import type { RunStatus } from '@flowtest/contracts';
import { StatusBadge, type Tone } from '@/components/ui/status-badge';
import { t, type MessageKey } from '@/lib/i18n';

export const runTone: Record<RunStatus, Tone> = {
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
