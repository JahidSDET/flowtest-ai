'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NeedsAttention } from '@/components/needs-attention';
import { ProjectHealthBadge } from '@/components/project-health';
import { CreateWithClaude } from '@/components/create-with-claude';
import { DashboardWidgets } from '@/components/dashboard-widgets';
import { Button, Card, ErrorNote } from '@/components/form';
import { API_TESTING_ENABLED } from '@/lib/features';
import { useKnownProjectId } from '@/lib/current-project';
import { RunKindBadge } from '@/components/run-status';
import { StackedBars } from '@/components/ui/bar-chart';
import { ChartCard } from '@/components/ui/chart-card';
import { EmptyState } from '@/components/ui/empty-state';
import { ExecutionCard } from '@/components/ui/execution-card';
import { MetricCard } from '@/components/ui/metric-card';
import { PageHeader } from '@/components/ui/page-header';
import { RightContextPanel } from '@/components/ui/right-context-panel';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { TestTimeline } from '@/components/ui/test-timeline';
import { timeAgo, weekday } from '@/lib/time';
import {
  CheckCircle2,
  FlaskConical,
  FolderKanban,
  List,
  ListChecks,
  PlayCircle,
  Radio,
  Rocket,
  XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan, useMe } from '@/lib/session';

const TOUR_KEY = 'flowtest.tourDismissed';

/** What a new person should do first, ticked off from what really exists. It goes away once a run has passed. */
function GetStarted({
  totals,
}: {
  totals: { projects: number; tests: number; passedLast7Days: number };
}) {
  const canWrite = useCan('projects.write');
  const router = useRouter();
  const qc = useQueryClient();
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => setHidden(localStorage.getItem(TOUR_KEY) === '1'), []);
  const steps = [
    { done: totals.projects > 0, text: t('dash.tour1') },
    { done: totals.tests > 0, text: t('dash.tour2') },
    { done: totals.passedLast7Days > 0, text: t('dash.tour3') },
  ];
  if (hidden || steps.every((s) => s.done)) return null;
  async function addDemo() {
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/projects/sample', {});
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['dashboard'] });
    router.push(`/projects/${res.data.id}`);
  }
  return (
    <Card className="border-primary/40 bg-soft">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium">{t('dash.tourTitle')}</h2>
          <ol className="mt-2 space-y-1 text-sm">
            {steps.map((s, n) => (
              <li key={n} className={`flex items-start gap-2 ${s.done ? 'text-muted' : ''}`}>
                {s.done ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
                ) : (
                  <span
                    aria-hidden
                    className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-border text-[10px]"
                  >
                    {n + 1}
                  </span>
                )}
                <span className={s.done ? 'line-through' : ''}>{s.text}</span>
                {s.done && <span className="sr-only"> {t('dash.tourDone')}</span>}
              </li>
            ))}
          </ol>
          <ErrorNote>{error}</ErrorNote>
          {canWrite && (
            <div className="mt-3 flex flex-wrap gap-2">
              {totals.projects === 0 && (
                <Button onClick={addDemo} disabled={busy}>
                  {busy ? t('dash.tourAdding') : t('dash.tourDemo')}
                </Button>
              )}
              <Link
                href="/projects"
                className="inline-flex min-h-10 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
              >
                <FolderKanban aria-hidden className="size-4" /> {t('dash.tourNewProject')}
              </Link>
              <Link
                href="/recorder"
                className="inline-flex min-h-10 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
              >
                <Radio aria-hidden className="size-4" /> {t('dash.tourRecord')}
              </Link>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">{t('dash.tourKeys')}</p>
        </div>
        <Button
          variant="plain"
          onClick={() => {
            localStorage.setItem(TOUR_KEY, '1');
            setHidden(true);
          }}
        >
          {t('dash.tourDismiss')}
        </Button>
      </div>
    </Card>
  );
}

export default function DashboardPage() {
  const me = useMe().data;
  const canWrite = useCan('projects.write');
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.GET('/api/v1/dashboard')).data,
  });
  const d = q.data;
  const projectId = useKnownProjectId();
  // API projects stay hidden while API testing is switched off, so they must not be counted either.
  const shown = (d?.projects ?? []).filter((p) => API_TESTING_ENABLED || p.kind !== 'API');
  const testsTotal = shown.reduce((n, p) => n + p.testCount, 0);
  const readyTotal = shown.reduce((n, p) => n + p.readyCount, 0);
  const testsHref = projectId ? `/projects/${projectId}` : '/p/cases';
  const runsHref = projectId ? `/projects/${projectId}/runs` : '/p/runs';
  const runs7 = d?.totals.runsLast7Days ?? 0;
  const passRate = runs7 ? Math.round(((d?.totals.passedLast7Days ?? 0) / runs7) * 100) : null;
  const week = d?.runsByDay ?? [];
  const sum = (k: 'passed' | 'failed' | 'other') => week.reduce((n, x) => n + x[k], 0);

  return (
    <>
      <PageHeader
        title={
          me?.organization
            ? t('dash.welcome', { name: me.organization.name })
            : t('dashboard.title')
        }
        description={t('dash2.subtitle')}
        actions={
          canWrite && (
            <>
              <Link
                href="/recorder"
                className="inline-flex min-h-10 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
              >
                <Radio aria-hidden className="size-4" /> {t('dash2.record')}
              </Link>
              <Link
                href="/projects"
                className="inline-flex min-h-10 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
              >
                <List aria-hidden className="size-4" /> {t('dash2.allProjects')}
              </Link>
              <Link
                href="/projects?new=1"
                className="inline-flex min-h-10 items-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-contrast hover:brightness-90"
              >
                <FolderKanban aria-hidden className="size-4" /> {t('dash2.newProject')}
              </Link>
            </>
          )
        }
      />
      {q.isError && <ErrorNote>{t('dash.error')}</ErrorNote>}
      {!d && !q.isError && <LoadingSkeleton label={t('common.loading')} rows={4} />}
      {d && (
        <div className="space-y-6">
          <CreateWithClaude />
          <GetStarted
            totals={{
              projects: shown.length,
              tests: testsTotal,
              passedLast7Days: d.totals.passedLast7Days,
            }}
          />
          <NeedsAttention items={d.needsAttention} />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t('dash.section.overview')}
          </h2>
          <ul className="-mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            <li>
              <MetricCard
                label={t('dash2.m.projects')}
                value={shown.length}
                href="/projects"
                icon={<FolderKanban aria-hidden className="size-4" />}
              />
            </li>
            <li>
              <MetricCard
                label={t('dash2.m.tests')}
                value={testsTotal}
                href={testsHref}
                icon={<ListChecks aria-hidden className="size-4" />}
              />
            </li>
            <li>
              <MetricCard
                label={t('dash2.m.runs')}
                value={runs7}
                href={runsHref}
                icon={<PlayCircle aria-hidden className="size-4" />}
                tone="info"
                hint={runs7 ? undefined : t('dash2.m.noRuns')}
              />
            </li>
            <li>
              <MetricCard
                label={t('dash2.m.passed')}
                value={d.totals.passedLast7Days}
                href={runsHref}
                icon={<CheckCircle2 aria-hidden className="size-4" />}
                tone="ok"
                hint={
                  passRate === null ? undefined : t('dash2.m.passRate', { n: String(passRate) })
                }
              />
            </li>
            <li>
              <MetricCard
                label={t('dash2.m.failed')}
                value={d.totals.failedLast7Days}
                href={runsHref}
                icon={<XCircle aria-hidden className="size-4" />}
                tone={d.totals.failedLast7Days ? 'bad' : 'neutral'}
              />
            </li>
            <li>
              <MetricCard
                label={t('dash2.m.ready')}
                value={readyTotal}
                href={testsHref}
                icon={<FlaskConical aria-hidden className="size-4" />}
                hint={t('dash2.m.readyHint', {
                  n: String(readyTotal),
                  total: String(testsTotal),
                })}
              />
            </li>
          </ul>

          {d.byKind.some((k) => k.finished > 0) && (
            <section aria-labelledby="dash-types" className="-mt-3 space-y-2">
              <h2 id="dash-types" className="text-sm font-semibold">
                {t('dash2.byType')}
              </h2>
              <ul className="grid gap-3 sm:grid-cols-3">
                {d.byKind
                  .filter((k) => k.finished > 0)
                  .map((k) => (
                    <li
                      key={k.kind}
                      className="rounded-card border border-border bg-surface p-3 shadow-card"
                    >
                      <RunKindBadge kind={k.kind} />
                      <p className="mt-2 text-2xl font-semibold">
                        {Math.round((k.passed / k.finished) * 100)}%
                      </p>
                      <p className="text-xs text-muted">
                        {t('dash2.byTypeRow', {
                          passed: String(k.passed),
                          finished: String(k.finished),
                        })}
                      </p>
                    </li>
                  ))}
              </ul>
            </section>
          )}

          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t('dash.section.activity')}
          </h2>
          <div className="-mt-3 grid gap-6 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <ChartCard
                title={t('dash2.overview')}
                summary={t('dash2.overviewSummary', {
                  passed: String(sum('passed')),
                  failed: String(sum('failed')),
                  other: String(sum('other')),
                })}
              >
                <StackedBars
                  data={week.map((x) => ({ ...x, label: weekday(x.date) }))}
                  names={{
                    passed: t('dash2.passed'),
                    failed: t('dash2.failed'),
                    other: t('dash2.other'),
                    caption: t('dash2.overview'),
                  }}
                />
              </ChartCard>
            </div>
            <section aria-labelledby="dash-runs" className="min-w-0 space-y-3 lg:col-span-3">
              <div className="flex items-center justify-between">
                <h2 id="dash-runs" className="font-semibold">
                  {t('dash2.recentRuns')}
                </h2>
              </div>
              {d.recentRuns.length === 0 ? (
                <EmptyState
                  icon={<PlayCircle aria-hidden className="size-5" />}
                  title={t('dash2.noRuns')}
                >
                  {t('dash2.noRunsHint')}
                </EmptyState>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {d.recentRuns.map((r) => (
                    <li key={r.id} className="min-w-0">
                      <ExecutionCard
                        href={`/projects/${r.projectId}/runs/${r.id}`}
                        testName={r.testName}
                        projectName={r.projectName}
                        environment={r.environmentName}
                        browser={r.browser}
                        kind={r.kind}
                        status={r.status}
                        when={timeAgo(r.createdAt)}
                        durationMs={r.durationMs}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {shown.length > 0 && <DashboardWidgets projects={shown} />}

          {shown.length === 0 ? (
            <EmptyState
              icon={<Rocket aria-hidden className="size-5" />}
              title={t('dash.emptyTitle')}
              action={
                canWrite && (
                  <Link
                    href="/projects"
                    className="inline-block rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-contrast"
                  >
                    {t('dash.createProject')}
                  </Link>
                )
              }
            >
              {canWrite ? t('dash.emptyHint') : t('projects.emptyViewer')}
            </EmptyState>
          ) : (
            <section aria-labelledby="dash-projects" className="space-y-3">
              <h2 id="dash-projects" className="font-semibold">
                {t('dash2.projects')}
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="block h-full rounded-card border border-border bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:shadow-pop motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0 break-words font-medium">{p.name}</span>
                        <ProjectHealthBadge health={p.health} passRate={p.passRate} />
                      </span>
                      {p.description && (
                        <span className="mt-1 line-clamp-2 block text-sm text-muted">
                          {p.description}
                        </span>
                      )}
                      <span className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                        <span>{t('dash.testCount', { n: String(p.testCount) })}</span>
                        <span>{t('dash.suiteCount', { n: String(p.suiteCount) })}</span>
                        <span>{t('dash.changed', { when: timeAgo(p.lastActivityAt) })}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {d && (
        <RightContextPanel title={t('dash2.panelTitle')}>
          {d.recentChanges.length === 0 ? (
            <p className="text-sm text-muted">{t('dash2.activityNone')}</p>
          ) : (
            <TestTimeline
              label={t('dash2.activity')}
              items={d.recentChanges.map((c) => ({
                id: `${c.testId}-${c.version}`,
                title: t('dash2.saved', { v: String(c.version), name: c.testName }),
                detail: c.authorName
                  ? t('dash2.by', { project: c.projectName, author: c.authorName })
                  : t('dash2.byUnknown', { project: c.projectName }),
                when: timeAgo(c.at),
              }))}
            />
          )}
        </RightContextPanel>
      )}
    </>
  );
}
