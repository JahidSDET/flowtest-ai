'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, CheckCircle2, Clock, PlayCircle, Shuffle, XCircle } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { MetricCard } from '@/components/ui/metric-card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';

const DAYS = 30;

function took(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60
    ? t('metrics.seconds', { n: String(s) })
    : t('metrics.minutes', { n: String(Math.round(s / 6) / 10) });
}

/** A few plain numbers about the last 30 days of runs. The same figures the dashboard shows, for one project. */
export default function Page() {
  const projectId = useProjectId();
  const q = useQuery({
    queryKey: ['project-metrics', projectId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/runs', {
        params: { path: { projectId }, query: { limit: 100 } },
      });
      return res.data?.items ?? [];
    },
  });
  if (q.isPending) return <LoadingSkeleton label={t('common.loading')} />;
  const since = Date.now() - DAYS * 86_400_000;
  const runs = (q.data ?? []).filter((r) => new Date(r.createdAt).getTime() >= since);
  if (runs.length === 0)
    return (
      <EmptyState icon={<BarChart3 aria-hidden className="size-5" />} title={t('metrics.empty')}>
        {t('metrics.emptyHint')}
      </EmptyState>
    );
  const finished = runs.filter((r) => r.status !== 'QUEUED' && r.status !== 'RUNNING');
  const passed = finished.filter((r) => r.status === 'PASSED').length;
  const failures = finished.length - passed;
  const rate = finished.length ? Math.round((passed / finished.length) * 100) : null;
  const times = finished.flatMap((r) =>
    r.startedAt && r.finishedAt
      ? [new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()]
      : [],
  );
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  // Flaky: the same test both passed and failed in this period.
  const seen = new Map<string, { pass: boolean; fail: boolean }>();
  for (const r of finished) {
    const x = seen.get(r.testId) ?? { pass: false, fail: false };
    if (r.status === 'PASSED') x.pass = true;
    else x.fail = true;
    seen.set(r.testId, x);
  }
  const flaky = [...seen.values()].filter((x) => x.pass && x.fail).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('metrics.intro')}</p>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <li>
          <MetricCard
            label={t('metrics.passRate')}
            value={rate === null ? '-' : `${rate}%`}
            tone="ok"
            icon={<CheckCircle2 aria-hidden className="size-4" />}
            hint={t('metrics.passRateHint', {
              passed: String(passed),
              finished: String(finished.length),
            })}
          />
        </li>
        <li>
          <MetricCard
            label={t('metrics.totalRuns')}
            value={runs.length}
            tone="info"
            icon={<PlayCircle aria-hidden className="size-4" />}
          />
        </li>
        <li>
          <MetricCard
            label={t('metrics.avgTime')}
            value={avg === null ? '-' : took(avg)}
            icon={<Clock aria-hidden className="size-4" />}
            hint={t('metrics.avgTimeHint')}
          />
        </li>
        <li>
          <MetricCard
            label={t('metrics.flaky')}
            value={flaky}
            tone={flaky ? 'bad' : 'neutral'}
            icon={<Shuffle aria-hidden className="size-4" />}
            hint={t('metrics.flakyHint')}
          />
        </li>
        <li>
          <MetricCard
            label={t('metrics.failures')}
            value={failures}
            tone={failures ? 'bad' : 'neutral'}
            icon={<XCircle aria-hidden className="size-4" />}
            hint={t('metrics.failuresHint')}
          />
        </li>
      </ul>
      <Link href={`/projects/${projectId}/reports`} className="text-sm underline">
        {t('tab.reports')}
      </Link>
    </div>
  );
}
