'use client';
import { runsOnLabel } from '@/components/device-select';
import { RunVideo, failedMoments } from '@/components/run-video';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isFinishedRun } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote } from '@/components/form';
import { useTestRuns } from '@/components/run-panel';
import { RunWatch } from '@/components/run-watch';
import { FailureHelp } from '@/components/failure-help';
import { ReplayLink } from '@/components/replay-link';
import { ReportLinks } from '@/components/report-links';
import { RunKindBadge, RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { ApiExchange } from '@/components/api-exchange';
import { locatorText } from '@/components/healed-locators';
import { t, type MessageKey } from '@/lib/i18n';
import { useRun } from '@/lib/runs';
import { errorMessage, useCan } from '@/lib/session';

const seconds = (ms: number) => t('runs.duration', { n: (ms / 1000).toFixed(1) });

export default function Page() {
  const { projectId, runId } = useParams<{ projectId: string; runId: string }>();
  const qc = useQueryClient();
  const canRun = useCan('runs.start');
  const [error, setError] = useState<string>();
  const [watching, setWatching] = useState(useSearchParams().get('watch') === '1');
  const run = useRun(runId);
  const testRuns = useTestRuns(run.data?.testId ?? '').data;
  const previous =
    run.data && testRuns
      ? testRuns.find((x) => x.createdAt < run.data!.createdAt && isFinishedRun(x.status))
      : undefined;
  if (run.isError) return <ErrorNote>{(run.error as Error).message}</ErrorNote>;
  const data = run.data;
  if (!data) return <p className="text-sm text-muted">…</p>;

  async function cancel() {
    const res = await api.POST('/api/v1/runs/{runId}/cancel', { params: { path: { runId } } });
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['run', runId] });
  }

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: data.testName, href: `/projects/${projectId}/tests/${data.testId}` },
          { label: t('runs.tab') },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">{t('runs.title', { name: data.testName })}</h2>
        <RunStatusBadge status={data.status} />
        <RunKindBadge kind={data.kind} />
        {run.live && <span className="text-xs text-muted">● {t('runs.live')}</span>}
        {canRun && !isFinishedRun(data.status) && (
          <Button variant="secondary" onClick={cancel}>
            {t('runs.cancel')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted">
        {t(data.kind === 'API' ? 'runs.metaApi' : 'runs.meta', {
          version: String(data.testVersion),
          browser: runsOnLabel(data.browser, data.viewport),
          environment: data.environmentName ?? '-',
        })}
        {data.startedByName && ` · ${t('runs.startedBy', { name: data.startedByName })}`}
      </p>
      <ErrorNote>{error}</ErrorNote>
      {!isFinishedRun(data.status) && data.kind !== 'API' && !watching && (
        <div>
          <Button variant="secondary" onClick={() => setWatching(true)}>
            {t('watch.show')}
          </Button>
        </div>
      )}
      {!isFinishedRun(data.status) && watching && (
        <RunWatch runId={runId} onClose={() => setWatching(false)} />
      )}
      {isFinishedRun(data.status) && <ReportLinks kind="runs" id={data.id} />}
      {data.status === 'QUEUED' && (
        <p role="status" className="text-sm text-muted">
          {t('runs.waiting')}
        </p>
      )}
      {data.status === 'RUNNING' && (
        <p role="status" className="text-sm text-muted">
          {t('runs.running')}
        </p>
      )}
      {data.error && <ErrorNote>{data.error}</ErrorNote>}
      {data.generatedValues.length > 0 && (
        <Card>
          <h3 className="mb-1 font-medium">{t('runs.generated')}</h3>
          <p className="mb-3 text-xs text-muted">{t('runs.generatedHint')}</p>
          <ul className="divide-y divide-border text-sm">
            {data.generatedValues.map((v) => (
              <li
                key={`${v.source}:${v.name}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5"
              >
                <span className="font-mono text-xs">{v.name}</span>
                <span className="break-all font-mono">
                  {v.secret || v.value === null ? '••••' : v.value}
                </span>
                <span className="text-xs text-muted">
                  {t(`runs.generated.${v.source}` as MessageKey)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {data.results.map((r) => (
        <Card key={r.id}>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h3 className="font-medium">
              {[
                data.attempts > 1 || r.attempt > 1
                  ? t('runs.attempt', { n: String(r.attempt) })
                  : '',
                r.rowLabel ?? '',
              ]
                .filter(Boolean)
                .join(' · ') || t('runs.steps')}
            </h3>
            <RunStatusBadge status={r.status} />
            {r.status !== 'RUNNING' && (
              <span className="text-xs text-muted">{seconds(r.durationMs)}</span>
            )}
            <ReplayLink projectId={projectId} runId={runId} result={r} primary />
          </div>
          {r.videoId && <RunVideo videoId={r.videoId} moments={failedMoments(r.steps)} />}
          <ol className="space-y-2">
            {r.steps.map((s) => (
              <li key={s.position} className="rounded-md border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted">{s.position + 1}.</span>
                  <span className="font-medium">{s.description}</span>
                  <span
                    className={
                      s.status === 'FAILED'
                        ? 'text-red-700 dark:text-red-400'
                        : s.status === 'SKIPPED'
                          ? 'text-muted'
                          : 'text-green-700 dark:text-green-400'
                    }
                  >
                    {t(`runs.step.${s.status}` as MessageKey)}
                  </span>
                  {s.status !== 'SKIPPED' && (
                    <span className="text-xs text-muted">{seconds(s.durationMs)}</span>
                  )}
                </div>
                {s.heals.map((h) => (
                  <p
                    key={`${h.stepId}-${h.to.kind}-${h.to.value}`}
                    className="mt-2 text-xs text-muted"
                  >
                    {t(h.applied ? 'heal.stepNote' : 'heal.stepSuggest', {
                      from: locatorText(h.from),
                      to: locatorText(h.to),
                    })}
                  </p>
                ))}
                {s.api && <ApiExchange record={s.api} />}
                {s.error && <p className="mt-2 text-red-700 dark:text-red-400">{s.error}</p>}
                {s.status === 'FAILED' && (
                  <details className="mt-2 rounded border border-border p-2" open>
                    <summary className="cursor-pointer font-medium">{t('runs.debug')}</summary>
                    <FailureHelp
                      testName={data.testName}
                      step={s}
                      position={s.position}
                      logs={r.logs.filter((l) => l.kind !== 'console').slice(-5)}
                    />
                    <dl className="mt-2 space-y-1 text-xs">
                      {s.pageUrl && (
                        <div>
                          <dt className="inline font-medium">{t('runs.debugPage')}: </dt>
                          <dd className="inline break-all">{s.pageUrl}</dd>
                        </div>
                      )}
                      {s.locator && (
                        <div>
                          <dt className="inline font-medium">{t('runs.debugLocator')}: </dt>
                          <dd className="inline">{s.locator}</dd>
                        </div>
                      )}
                      {s.elementId && s.elementVersion != null && (
                        <div>
                          <dt className="inline font-medium">{t('runs.debugElement')}: </dt>
                          <dd className="inline">
                            {t('runs.debugElementVersion', { v: String(s.elementVersion) })}
                          </dd>
                        </div>
                      )}
                    </dl>
                    <p className="mt-2 text-xs font-medium">{t('runs.debugLog')}</p>
                    {(() => {
                      const near = r.logs
                        .filter(
                          (l) =>
                            l.kind !== 'console' &&
                            s.atMs !== null &&
                            l.at <= s.atMs + 500 &&
                            l.at >= s.atMs - 8000,
                        )
                        .slice(-5);
                      return near.length === 0 ? (
                        <p className="text-xs text-muted">{t('runs.debugNone')}</p>
                      ) : (
                        <ul className="font-mono text-xs">
                          {near.map((l, i) => (
                            <li key={i}>
                              [{l.kind}] {l.text}
                            </li>
                          ))}
                        </ul>
                      );
                    })()}
                    <p className="mt-2 text-xs text-muted">{t('runs.debugTip')}</p>
                  </details>
                )}
                {s.screenshotId && (
                  <a
                    href={`/api/v1/artifacts/${s.screenshotId}/content`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 block"
                  >
                    <img
                      src={`/api/v1/artifacts/${s.screenshotId}/content`}
                      alt={t('runs.screenshot')}
                      className="max-h-64 rounded border border-border"
                    />
                  </a>
                )}
              </li>
            ))}
          </ol>
          {r.traceId && (
            <p className="mt-3 text-sm">
              <a href={`/api/v1/artifacts/${r.traceId}/content`} className="underline" download>
                {t('runs.trace')}
              </a>
              <span className="ml-2 text-xs text-muted">{t('runs.traceHint')}</span>
            </p>
          )}
          {r.logs.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer font-medium">
                {t('runs.logs')} ({r.logs.length})
              </summary>
              <ul className="mt-2 max-h-64 overflow-auto rounded border border-border p-2 font-mono text-xs">
                {r.logs.map((l, i) => (
                  <li
                    key={i}
                    className={
                      l.kind === 'error' || l.kind === 'network'
                        ? 'text-red-700 dark:text-red-400'
                        : l.kind === 'warning'
                          ? 'text-amber-700 dark:text-amber-400'
                          : ''
                    }
                  >
                    <span className="text-muted">{(l.at / 1000).toFixed(1)}s</span> [{l.kind}]{' '}
                    {l.text}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      ))}
      {previous && (
        <Link
          href={`/projects/${projectId}/runs/compare?a=${previous.id}&b=${data.id}`}
          className="mr-4 text-sm underline"
        >
          {t('runs.compareWithPrevious')}
        </Link>
      )}
      <Link href={`/projects/${projectId}/tests/${data.testId}`} className="text-sm underline">
        {t('runs.back')}
      </Link>
    </div>
  );
}
