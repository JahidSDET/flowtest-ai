'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DashboardWidgets } from '@/components/dashboard-widgets';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote } from '@/components/form';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

const TOUR_KEY = 'flowtest.tourDismissed';

function GetStarted() {
  const [hidden, setHidden] = useState(true);
  useEffect(() => setHidden(localStorage.getItem(TOUR_KEY) === '1'), []);
  if (hidden) return null;
  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium">{t('dash.tourTitle')}</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>{t('dash.tour1')}</li>
            <li>{t('dash.tour2')}</li>
            <li>{t('dash.tour3')}</li>
          </ol>
          <p className="mt-2 text-xs text-muted">{t('dash.tourKeys')}</p>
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

  return (
    <div className="max-w-5xl space-y-5">
      <Breadcrumbs items={[{ label: t('nav.dashboard') }]} />
      <h1 className="text-2xl font-semibold">
        {me?.organization
          ? t('dash.welcome', { name: me.organization.name })
          : t('dashboard.title')}
      </h1>
      {q.isError && <ErrorNote>{t('dash.error')}</ErrorNote>}
      {!d && !q.isError && <p className="text-muted">{t('common.loading')}</p>}
      {d && (
        <>
          <GetStarted />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['dash.projects', d.totals.projects],
                ['dash.tests', d.totals.tests],
                ['dash.runs7', d.totals.runsLast7Days],
                ['dash.passed7', d.totals.passedLast7Days],
              ] as const
            ).map(([label, n]) => (
              <li key={label}>
                <Card className="!p-4">
                  <dl>
                    <dt className="text-xs text-muted">{t(label)}</dt>
                    <dd className="text-2xl font-semibold">{n}</dd>
                  </dl>
                </Card>
              </li>
            ))}
          </ul>

          {d.projects.length > 0 && <DashboardWidgets projects={d.projects} />}

          {d.projects.length === 0 ? (
            <Card>
              <h2 className="font-medium">{t('dash.emptyTitle')}</h2>
              <p className="mt-1 text-sm text-muted">
                {canWrite ? t('dash.emptyHint') : t('projects.emptyViewer')}
              </p>
              {canWrite && (
                <Link
                  href="/projects"
                  className="mt-3 inline-block rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-contrast"
                >
                  {t('dash.createProject')}
                </Link>
              )}
            </Card>
          ) : (
            <section aria-labelledby="dash-projects" className="space-y-2">
              <h2 id="dash-projects" className="font-medium">
                {t('nav.projects')}
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.projects.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="block h-full rounded-lg border border-border bg-surface p-4 hover:bg-background"
                    >
                      <span className="block font-medium">{p.name}</span>
                      {p.description && (
                        <span className="mt-1 line-clamp-2 block text-sm text-muted">
                          {p.description}
                        </span>
                      )}
                      <span className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span>{t('dash.testCount', { n: String(p.testCount) })}</span>
                        <span>{t('dash.suiteCount', { n: String(p.suiteCount) })}</span>
                        {p.lastRunStatus && <RunStatusBadge status={p.lastRunStatus} />}
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        {t('dash.changed', {
                          when: new Date(p.lastActivityAt).toLocaleString(),
                        })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.recentChanges.length > 0 && (
            <Card>
              <h2 className="mb-2 font-medium">{t('dash.recent')}</h2>
              <ul className="divide-y divide-border text-sm">
                {d.recentChanges.map((c) => (
                  <li
                    key={`${c.testId}-${c.version}`}
                    className="flex flex-wrap justify-between gap-2 py-2"
                  >
                    <span>
                      <Link
                        href={`/projects/${c.projectId}/tests/${c.testId}`}
                        className="font-medium underline"
                      >
                        {c.testName}
                      </Link>{' '}
                      <span className="text-muted">
                        {t('dash.recentIn', { project: c.projectName, version: String(c.version) })}
                      </span>
                    </span>
                    <span className="text-xs text-muted">
                      {c.authorName ? `${c.authorName} · ` : ''}
                      {new Date(c.at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
