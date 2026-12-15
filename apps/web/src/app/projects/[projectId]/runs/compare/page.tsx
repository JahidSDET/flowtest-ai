'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Card, ErrorNote } from '@/components/form';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

function useRunDetail(runId: string | null) {
  return useQuery({
    queryKey: ['run', runId],
    enabled: !!runId,
    queryFn: async () => {
      const res = await api.GET('/api/v1/runs/{runId}', { params: { path: { runId: runId! } } });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
  });
}

type Step = { description: string; status: string; durationMs: number; error: string | null };

/** The steps of the last attempt, first data row, which is what a person means by "the run". */
function lastSteps(run: NonNullable<ReturnType<typeof useRunDetail>['data']>): Step[] {
  const last = Math.max(0, ...run.results.map((r) => r.attempt));
  return run.results.find((r) => r.attempt === last && r.rowIndex === 0)?.steps ?? [];
}

export default function Page() {
  const { projectId } = useParams<{ projectId: string }>();
  const params = useSearchParams();
  const a = useRunDetail(params.get('a'));
  const b = useRunDetail(params.get('b'));
  if (a.isError || b.isError)
    return <ErrorNote>{((a.error ?? b.error) as Error).message}</ErrorNote>;
  if (!a.data || !b.data) return <p className="text-sm text-muted">…</p>;
  const sa = lastSteps(a.data);
  const sb = lastSteps(b.data);
  const rows = Array.from({ length: Math.max(sa.length, sb.length) }, (_, i) => ({
    i,
    x: sa[i],
    y: sb[i],
  }));
  const differs = (r: (typeof rows)[number]) =>
    r.x?.status !== r.y?.status || r.x?.description !== r.y?.description;
  const first = rows.find(differs);
  const total = (s: Step[]) => s.reduce((n, x) => n + x.durationMs, 0);
  const delta = (total(sb) - total(sa)) / 1000;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('runs.history'), href: `/projects/${projectId}/runs` },
          { label: t('runs.compareTitle') },
        ]}
      />
      <h2 className="text-xl font-semibold">{t('runs.compareTitle')}</h2>
      <p className="text-sm">
        {first ? t('runs.compareFirstDiff', { n: String(first.i + 1) }) : t('runs.compareSame')}
        {Math.abs(delta) >= 0.1 &&
          ` · ${delta > 0 ? t('runs.compareSlower', { n: delta.toFixed(1) }) : t('runs.compareFaster', { n: Math.abs(delta).toFixed(1) })}`}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {[
          { label: t('runs.compareA'), run: a.data },
          { label: t('runs.compareB'), run: b.data },
        ].map(({ label, run }) => (
          <div key={run.id} className="flex flex-wrap items-center gap-2 text-sm">
            <strong>{label}</strong>
            <RunStatusBadge status={run.status} />
            <span className="text-muted">{new Date(run.createdAt).toLocaleString()}</span>
            <Link href={`/projects/${projectId}/runs/${run.id}`} className="underline">
              {t('runs.open')}
            </Link>
          </div>
        ))}
      </div>
      <Card>
        <ol className="space-y-1 text-sm">
          {rows.map((r) => (
            <li
              key={r.i}
              className={`grid gap-4 rounded px-2 py-1 md:grid-cols-2 ${differs(r) ? 'bg-amber-50 dark:bg-amber-950' : ''}`}
            >
              {[r.x, r.y].map((s, k) => (
                <span key={k}>
                  {s ? (
                    <>
                      {r.i + 1}. {s.description} — {s.status}
                      {s.error && (
                        <span className="block text-red-700 dark:text-red-400">{s.error}</span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted">{t('runs.compareMissing')}</span>
                  )}
                </span>
              ))}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
