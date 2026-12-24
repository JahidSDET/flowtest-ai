'use client';
import { DeleteSuiteRunButton } from '@/components/delete-suite-run';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Card, ErrorNote } from '@/components/form';
import { ReportLinks } from '@/components/report-links';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

/** Every suite run of the project, newest first, so a report is easy to find. */
export default function Page() {
  const { projectId } = useParams<{ projectId: string }>();
  const q = useQuery({
    queryKey: ['suite-runs', projectId, 100],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/suite-runs', {
          params: { path: { projectId }, query: { limit: 100 } },
        })
      ).data,
  });
  if (q.isError) return <ErrorNote>{(q.error as Error).message}</ErrorNote>;
  const items = q.data?.items;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: t('runs.history'), href: `/projects/${projectId}/runs` },
          { label: t('runs.suiteRunsTitle') },
        ]}
      />
      <h2 className="text-xl font-semibold">{t('runs.suiteRunsTitle')}</h2>
      <p className="text-sm text-muted">{t('runs.suiteRunsIntro')}</p>
      {items && items.length === 0 && <p className="text-sm">{t('runs.suiteRunsEmpty')}</p>}
      {items && items.length > 0 && (
        <Card>
          <ul className="divide-y divide-border">
            {items.map((sr) => (
              <li key={sr.id} className="relative space-y-1 py-3 pr-12 text-sm">
                <DeleteSuiteRunButton
                  projectId={projectId}
                  suiteRun={sr}
                  disabled={sr.counts.active > 0}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <RunStatusBadge status={sr.status} />
                  <Link
                    href={`/projects/${projectId}/suite-runs/${sr.id}`}
                    className="font-medium underline"
                  >
                    {sr.name}
                  </Link>
                  <span className="text-muted">{new Date(sr.createdAt).toLocaleString()}</span>
                  <span className="ml-auto text-muted">
                    {t('runs.suiteRunTests', { n: String(sr.counts.total) })} ·{' '}
                    {t('runs.suiteRunCounts', {
                      passed: String(sr.counts.passed),
                      failed: String(sr.counts.failed),
                    })}
                  </span>
                </div>
                {sr.counts.active === 0 && <ReportLinks kind="suite-runs" id={sr.id} />}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
