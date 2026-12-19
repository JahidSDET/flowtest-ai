'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote } from '@/components/form';
import { ReportLinks } from '@/components/report-links';
import { RunKindBadge, RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

export default function Page() {
  const { projectId, suiteRunId } = useParams<{ projectId: string; suiteRunId: string }>();
  const qc = useQueryClient();
  const canRun = useCan('runs.start');
  const q = useQuery({
    queryKey: ['suite-run', suiteRunId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/suite-runs/{suiteRunId}', {
        params: { path: { suiteRunId } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
    refetchInterval: (s) => (s.state.data && s.state.data.counts.active === 0 ? false : 2000),
  });
  if (q.isError) return <ErrorNote>{(q.error as Error).message}</ErrorNote>;
  const d = q.data;
  if (!d) return <p className="text-sm text-muted">…</p>;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: t('runs.history'), href: `/projects/${projectId}/runs` },
          { label: d.name },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">{t('runs.suiteTitle', { name: d.name })}</h2>
        <RunStatusBadge status={d.status} />
        {canRun && d.counts.active > 0 && (
          <Button
            variant="secondary"
            onClick={async () => {
              await api.POST('/api/v1/suite-runs/{suiteRunId}/cancel', {
                params: { path: { suiteRunId } },
              });
              await qc.invalidateQueries({ queryKey: ['suite-run', suiteRunId] });
            }}
          >
            {t('runs.cancel')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted">
        {t('runs.suiteCounts', {
          passed: String(d.counts.passed),
          failed: String(d.counts.failed),
          active: String(d.counts.active),
          other: String(d.counts.other),
        })}
      </p>
      {d.counts.active === 0 && (
        <div className="space-y-2">
          <a
            href={`/api/v1/suite-runs/${d.id}/report?format=pdf`}
            download
            className="inline-block rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-contrast shadow-sm hover:brightness-90"
          >
            {t('rep.downloadPdf')}
          </a>
          <ReportLinks kind="suite-runs" id={d.id} />
        </div>
      )}
      <Card>
        <ul className="divide-y divide-border">
          {d.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <RunStatusBadge status={r.status} />
              <RunKindBadge kind={r.kind} />
              <span className="font-medium">{r.testName}</span>
              <Link href={`/projects/${projectId}/runs/${r.id}`} className="ml-auto underline">
                {t('runs.open')}
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
