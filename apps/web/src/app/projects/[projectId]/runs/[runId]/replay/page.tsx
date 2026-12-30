'use client';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ReplaySchema } from '@flowtest/contracts';
import { FailureHelp } from '@/components/failure-help';
import { ErrorNote } from '@/components/form';
import { ReplayViewer } from '@/components/replay-viewer';
import { RunStatusBadge } from '@/components/run-status';
import { PageHeader } from '@/components/ui/page-header';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import { useRun } from '@/lib/runs';

/** Replays one pass of a run step by step. `?result=` picks the pass; without it, the last one that has a replay. */
export default function Page() {
  const { projectId, runId } = useParams<{ projectId: string; runId: string }>();
  const wanted = useSearchParams().get('result');
  const run = useRun(runId);
  const result = wanted
    ? run.data?.results.find((r) => r.id === wanted)
    : run.data?.results.findLast((r) => r.replayId);
  const replayId = result?.replayId;
  const replay = useQuery({
    queryKey: ['replay', replayId],
    enabled: !!replayId,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      // A stored file, not an API answer, so it is not part of the typed client.
      const res = await fetch(`/api/v1/artifacts/${encodeURIComponent(replayId!)}/content`);
      const parsed = ReplaySchema.safeParse(res.ok ? await res.json() : null);
      if (!parsed.success) throw new Error(t('replay.unreadable'));
      return parsed.data;
    },
  });
  if (run.isError) return <ErrorNote>{(run.error as Error).message}</ErrorNote>;
  const d = run.data;
  if (!d) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  const which = [
    result && (d.attempts > 1 || result.attempt > 1)
      ? t('runs.attempt', { n: String(result.attempt) })
      : '',
    result?.rowLabel ?? '',
  ].filter(Boolean);
  return (
    <div>
      <PageHeader
        title={t('replay.title', { name: d.testName })}
        description={[...which, t('replay.help')].join(' · ')}
        crumbs={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: d.testName, href: `/projects/${projectId}/tests/${d.testId}` },
          { label: t('runs.tab'), href: `/projects/${projectId}/runs/${runId}` },
          { label: t('replay.crumb') },
        ]}
        actions={result && <RunStatusBadge status={result.status} />}
      />
      {result?.steps.find((s) => s.status === 'FAILED') && (
        <FailureHelp
          testName={d.testName}
          step={result.steps.find((s) => s.status === 'FAILED')!}
          position={result.steps.find((s) => s.status === 'FAILED')!.position}
          logs={result.logs.filter((l) => l.kind !== 'console').slice(-5)}
        />
      )}
      {!replayId ? (
        <p className="text-sm text-muted">{t('replay.none')}</p>
      ) : replay.isError ? (
        <ErrorNote>{(replay.error as Error).message}</ErrorNote>
      ) : replay.data ? (
        <ReplayViewer
          key={replayId}
          replay={replay.data}
          logs={result.logs}
          skipped={result.steps.filter((s) => s.status === 'SKIPPED').length}
        />
      ) : (
        <LoadingSkeleton label={t('common.loading')} rows={3} />
      )}
    </div>
  );
}
