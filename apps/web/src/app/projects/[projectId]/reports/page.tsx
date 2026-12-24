'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { runsOnLabel } from '@/components/device-select';
import {
  KindFilterChips,
  RunKindBadge,
  RunStatusBadge,
  matchesKind,
  type KindFilter,
} from '@/components/run-status';
import { Button } from '@/components/form';
import { DeleteSuiteRunButton } from '@/components/delete-suite-run';
import { ReportLinks } from '@/components/report-links';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { MetricCard } from '@/components/ui/metric-card';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';
import { timeAgo } from '@/lib/time';
import { CheckCircle2, ListChecks, XCircle } from 'lucide-react';

/** Results of the last 100 runs, by test, and report downloads for suite runs (run pages have their own). */
export default function Page() {
  const projectId = useProjectId();
  const [shown, setShown] = useState(10);
  const [kind, setKind] = useState<KindFilter>('ALL');
  const q = useQuery({
    queryKey: ['project-report', projectId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/runs', {
        params: { path: { projectId }, query: { limit: 100 } },
      });
      return res.data?.items ?? [];
    },
  });
  const all = q.data ?? [];
  const runs = all.filter((r) => matchesKind(r.kind, kind));
  const typeRows = (['UI', 'API', 'UI_API'] as const).flatMap((k) => {
    const mine = all.filter((r) => r.kind === k && r.status !== 'QUEUED' && r.status !== 'RUNNING');
    return mine.length
      ? [
          {
            kind: k,
            finished: mine.length,
            passed: mine.filter((r) => r.status === 'PASSED').length,
          },
        ]
      : [];
  });
  const finished = runs.filter((r) => r.status !== 'QUEUED' && r.status !== 'RUNNING');
  const passed = finished.filter((r) => r.status === 'PASSED').length;
  const failed = finished.length - passed;
  const rate = finished.length ? Math.round((passed / finished.length) * 100) : null;

  const byTest = new Map<
    string,
    { id: string; name: string; runs: number; passed: number; last: (typeof runs)[number] }
  >();
  for (const r of finished) {
    const row = byTest.get(r.testId) ?? {
      id: r.testId,
      name: r.testName,
      runs: 0,
      passed: 0,
      last: r,
    };
    row.runs++;
    if (r.status === 'PASSED') row.passed++;
    byTest.set(r.testId, row);
  }
  const rows = [...byTest.values()].sort((a, b) => b.runs - b.passed - (a.runs - a.passed));
  const suiteQ = useQuery({
    queryKey: ['suite-runs', projectId, 5],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/suite-runs', {
          params: { path: { projectId }, query: { limit: 5 } },
        })
      ).data,
  });
  const suiteRuns = suiteQ.data?.items ?? [];

  if (q.isPending) return <LoadingSkeleton label={t('common.loading')} />;
  if (all.length === 0)
    return (
      <EmptyState
        icon={<BarChart3 aria-hidden className="size-5" />}
        title={t('reports.empty')}
        action={
          <Link
            href={`/projects/${projectId}/runs`}
            className="inline-block rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-contrast"
          >
            {t('reports.goRun')}
          </Link>
        }
      >
        {t('reports.emptyHint')}
      </EmptyState>
    );
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">{t('reports.intro', { n: String(all.length) })}</p>
      <KindFilterChips value={kind} onChange={setKind} />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <li>
          <MetricCard
            label={t('reports.finished')}
            value={finished.length}
            icon={<ListChecks aria-hidden className="size-4" />}
            hint={rate === null ? undefined : t('dash2.m.passRate', { n: String(rate) })}
          />
        </li>
        <li>
          <MetricCard
            label={t('dash2.m.passed')}
            value={passed}
            tone="ok"
            icon={<CheckCircle2 aria-hidden className="size-4" />}
          />
        </li>
        <li>
          <MetricCard
            label={t('dash2.m.failed')}
            value={failed}
            tone={failed ? 'bad' : 'neutral'}
            icon={<XCircle aria-hidden className="size-4" />}
          />
        </li>
      </ul>
      {typeRows.length > 1 && (
        <section aria-labelledby="rep-type" className="space-y-2">
          <h2 id="rep-type" className="font-semibold">
            {t('reports.byType')}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-3">
            {typeRows.map((r) => (
              <li
                key={r.kind}
                className="rounded-card border border-border bg-surface p-3 shadow-card"
              >
                <RunKindBadge kind={r.kind} />
                <p className="mt-2 text-2xl font-semibold">
                  {Math.round((r.passed / r.finished) * 100)}%
                </p>
                <p className="text-xs text-muted">
                  {t('dash2.byTypeRow', { passed: String(r.passed), finished: String(r.finished) })}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="rep-exec" className="space-y-2">
        <h2 id="rep-exec" className="font-semibold">
          {t('reports.executions')}
        </h2>
        <p className="text-sm text-muted">{t('reports.executionsHint')}</p>
        {runs.length === 0 && <p className="text-sm text-muted">{t('reports.noFilterMatch')}</p>}
        <ul className="divide-y divide-border rounded-card border border-border bg-surface shadow-card">
          {runs.slice(0, shown).map((r) => (
            <li key={r.id}>
              <Link
                href={`/projects/${projectId}/reports/${r.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-soft"
              >
                <RunStatusBadge status={r.status} />
                <RunKindBadge kind={r.kind} />
                <span className="min-w-0 break-words font-medium">{r.testName}</span>
                <span className="text-muted">
                  {new Date(r.startedAt ?? r.createdAt).toLocaleString()}
                </span>
                <span className="text-muted">
                  {r.kind === 'API' ? '' : `${runsOnLabel(r.browser, r.viewport)} · `}
                  {r.environmentName ?? '-'}
                </span>
                <span className="ml-auto underline">{t('reports.openReport')}</span>
              </Link>
            </li>
          ))}
        </ul>
        {shown < runs.length && (
          <Button variant="secondary" onClick={() => setShown(shown + 10)}>
            {t('reports.showMore')}
          </Button>
        )}
      </section>
      <section aria-labelledby="rep-tests" className="space-y-2">
        <h2 id="rep-tests" className="font-semibold">
          {t('reports.byTest')}
        </h2>
        <DataTable
          caption={t('reports.byTest')}
          rows={rows}
          rowKey={(r) => r.id}
          columns={[
            {
              key: 'name',
              header: t('common.name'),
              primary: true,
              cell: (r) => (
                <Link className="underline" href={`/projects/${projectId}/tests/${r.id}`}>
                  {r.name}
                </Link>
              ),
            },
            {
              key: 'kind',
              header: t('runs.filterKind'),
              hideBelow: 'md',
              cell: (r) => <RunKindBadge kind={r.last.kind} />,
            },
            { key: 'runs', header: t('reports.runs'), cell: (r) => r.runs },
            { key: 'passed', header: t('dash2.m.passed'), cell: (r) => `${r.passed} / ${r.runs}` },
            {
              key: 'last',
              header: t('dash2.lastRun'),
              cell: (r) => <RunStatusBadge status={r.last.status} />,
            },
            {
              key: 'when',
              header: t('exec.when'),
              hideBelow: 'md',
              cell: (r) => timeAgo(r.last.createdAt),
            },
          ]}
        />
      </section>
      {suiteRuns.length > 0 && (
        <section aria-labelledby="rep-suites" className="space-y-2">
          <h2 id="rep-suites" className="font-semibold">
            {t('reports.suiteRuns')}
          </h2>
          <ul className="space-y-2">
            {suiteRuns.map((sr) => (
              <li
                key={sr.id}
                className="relative space-y-1 rounded-card border border-border bg-surface p-3 pr-12 shadow-card"
              >
                <DeleteSuiteRunButton
                  projectId={projectId}
                  suiteRun={sr}
                  disabled={sr.counts.active > 0}
                />
                <Link
                  className="text-sm font-medium underline"
                  href={`/projects/${projectId}/suite-runs/${sr.id}`}
                >
                  {sr.name}
                </Link>
                <p className="text-xs text-muted">
                  {new Date(sr.createdAt).toLocaleString()} ·{' '}
                  {t('runs.suiteRunCounts', {
                    passed: String(sr.counts.passed),
                    failed: String(sr.counts.failed),
                  })}
                </p>
                <ReportLinks kind="suite-runs" id={sr.id} />
              </li>
            ))}
          </ul>
          <Link className="text-sm underline" href={`/projects/${projectId}/suite-runs`}>
            {t('runs.suiteRunsLink')}
          </Link>
        </section>
      )}
    </div>
  );
}
