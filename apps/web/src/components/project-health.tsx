import { CheckCircle2, CircleDashed, Shuffle, XCircle } from 'lucide-react';
import type { ProjectHealth } from '@flowtest/contracts';
import { StatusBadge, type Tone } from '@/components/ui/status-badge';
import { t, type MessageKey } from '@/lib/i18n';

const tone: Record<ProjectHealth, Tone> = {
  PASSING: 'ok',
  FLAKY: 'warn',
  FAILING: 'bad',
  NO_RUNS: 'neutral',
};
const icon = {
  PASSING: <CheckCircle2 aria-hidden className="size-3.5" />,
  FLAKY: <Shuffle aria-hidden className="size-3.5" />,
  FAILING: <XCircle aria-hidden className="size-3.5" />,
  NO_RUNS: <CircleDashed aria-hidden className="size-3.5" />,
} as const;

/** Passing, flaky, failing or no runs yet, with the pass rate. Words and an icon, never colour alone. */
export function ProjectHealthBadge({
  health,
  passRate,
}: {
  health: ProjectHealth;
  passRate: number | null;
}) {
  return (
    <span title={t('health.help')}>
      <StatusBadge tone={tone[health]} icon={icon[health]}>
        {t(`health.${health}` as MessageKey)}
        {passRate !== null && health !== 'NO_RUNS' ? ` · ${passRate}%` : ''}
      </StatusBadge>
    </span>
  );
}
