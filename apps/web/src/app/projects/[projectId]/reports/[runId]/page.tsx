'use client';
import { runsOnLabel } from '@/components/device-select';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CheckCircle2, CircleDashed, XCircle } from 'lucide-react';
import { isFinishedRun } from '@flowtest/contracts';
import { ApiExchange, formatBytes } from '@/components/api-exchange';
import { ErrorNote, buttonClass } from '@/components/form';
import { RunNowButton } from '@/components/run-now';
import { RunVideo, failedMoments } from '@/components/run-video';
import { ReplayLink } from '@/components/replay-link';
import { ReportLinks } from '@/components/report-links';
import { RunKindBadge, RunStatusBadge } from '@/components/run-status';
import { t, type MessageKey } from '@/lib/i18n';
import { useRun } from '@/lib/runs';

type Filter = 'ALL' | 'PASSED' | 'FAILED' | 'SKIPPED';
/** A locator in a few plain words, for example: button "Sign in". */
const describeLocator = (l: { kind: string; value: string; name?: string | undefined }) =>
  l.kind === 'role' && l.name ? `${l.value} "${l.name}"` : `${l.kind} "${l.value}"`;
const seconds = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

function StepIcon({ status }: { status: 'PASSED' | 'FAILED' | 'SKIPPED' }) {
  const cls = 'size-4 shrink-0';
  if (status === 'PASSED') return <CheckCircle2 aria-hidden className={`${cls} text-ok`} />;
  if (status === 'FAILED') return <XCircle aria-hidden className={`${cls} text-bad`} />;
  return <CircleDashed aria-hidden className={`${cls} text-muted`} />;
}

/**
 * The report of one execution, laid out like Playwright's HTML report: a summary bar, filter chips
 * (All / Passed / Failed / Skipped), then each attempt with its steps, errors, screenshots and trace.
 * Built in the app from the stored results, so it works behind the strict CSP and with no extra files.
 */
export default function Page() {
  const { projectId, runId } = useParams<{ projectId: string; runId: string }>();
  const run = useRun(runId);
  const [filter, setFilter] = useState<Filter>('ALL');
  if (run.isError) return <ErrorNote>{(run.error as Error).message}</ErrorNote>;
  const d = run.data;
  if (!d) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  const steps = d.results.flatMap((r) => r.steps);
  // The first step that failed in the last attempt: the one place to start looking.
  const lastPass = d.results[d.results.length - 1];
  const failedStep = lastPass?.steps.find((s) => s.status === 'FAILED');
  const failed = failedStep && lastPass ? { step: failedStep, traceId: lastPass.traceId } : null;
  const apiCalls = (d.results[0]?.steps ?? []).flatMap((s) =>
    s.api ? [{ position: s.position, api: s.api }] : [],
  );
  const count = (s: Filter) =>
    s === 'ALL' ? steps.length : steps.filter((x) => x.status === s).length;
  const started = d.startedAt ?? d.createdAt;
  const total = d.finishedAt ? new Date(d.finishedAt).getTime() - new Date(started).getTime() : 0;
  const chip = (f: Filter, label: string) => (
    <button
      key={f}
      type="button"
      aria-pressed={filter === f}
      onClick={() => setFilter(f)}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-control border px-3 text-sm ${filter === f ? 'border-primary bg-soft font-medium' : 'border-border bg-surface hover:bg-soft'}`}
    >
      {label}
      <span className="rounded-full bg-soft px-2 text-xs">{count(f)}</span>
    </button>
  );
  return (
    <div className="space-y-4">
      <Link href={`/projects/${projectId}/reports`} className="text-sm underline">
        ← {t('reports.back')}
      </Link>
      <header className="space-y-2 rounded-card border border-border bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="break-words text-xl font-semibold">{d.testName}</h2>
          <RunStatusBadge status={d.status} />
          <RunKindBadge kind={d.kind} />
        </div>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-muted">{t('reports.startedAt')}</dt>
            <dd className="font-medium">{new Date(started).toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-muted">{t('reports.duration')}</dt>
            <dd className="font-medium">{d.finishedAt ? seconds(total) : '-'}</dd>
          </div>
          <div>
            <dt className="text-muted">
              {d.kind === 'API' ? t('reports.whereApi') : t('reports.where')}
            </dt>
            <dd className="font-medium">
              {d.kind === 'API' ? '' : `${runsOnLabel(d.browser, d.viewport)} · `}
              {d.environmentName ?? '-'}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t('reports.version')}</dt>
            <dd className="font-medium">
              {d.testVersion}
              {d.startedByName && ` · ${t('runs.startedBy', { name: d.startedByName })}`}
            </dd>
          </div>
        </dl>
        {d.kind !== 'UI' && apiCalls.length > 0 && (
          <div className="space-y-1 border-t border-border pt-2">
            <p className="text-sm text-muted">{t('reports.apiCalls')}</p>
            <ul className="space-y-1 text-sm">
              {apiCalls.map((a) => (
                <li
                  key={a.position}
                  className="flex flex-wrap items-baseline gap-x-2 font-mono text-xs"
                >
                  <span className="font-semibold">{a.api.request.method}</span>
                  <span className="min-w-0 break-all">{a.api.request.url}</span>
                  <span
                    className={
                      a.api.response && a.api.response.status < 400 ? 'text-ok' : 'text-bad'
                    }
                  >
                    {a.api.response ? a.api.response.status : t('reports.noResponse')}
                  </span>
                  <span className="text-muted">{seconds(Math.round(a.api.durationMs))}</span>
                  {a.api.response?.sizeBytes !== undefined && (
                    <span className="text-muted">{formatBytes(a.api.response.sizeBytes)}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {isFinishedRun(d.status) && <ReportLinks kind="runs" id={d.id} />}
      </header>
      {failed && (
        <section
          aria-label={t('fail.title', { n: String(failed.step.position + 1) })}
          className="space-y-2 rounded-card border border-bad bg-bad-soft p-4"
        >
          <h3 className="font-semibold text-bad">
            {t('fail.title', { n: String(failed.step.position + 1) })}
          </h3>
          <p className="text-sm font-medium">{failed.step.description}</p>
          {failed.step.error && (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs">
              {failed.step.error}
            </pre>
          )}
          <dl className="space-y-1 text-sm">
            {failed.step.locator && (
              <div>
                <dt className="inline text-muted">{t('fail.looked')}: </dt>
                <dd className="inline break-all font-mono text-xs">{failed.step.locator}</dd>
              </div>
            )}
            {failed.step.heals.map((h, n) => (
              <div key={n}>
                <dt className="inline text-muted">{t('fail.tried')}: </dt>
                <dd className="inline break-all font-mono text-xs">
                  {describeLocator(h.from)} → {describeLocator(h.to)}
                </dd>
              </div>
            ))}
            {failed.step.pageUrl && (
              <div>
                <dt className="inline text-muted">{t('fail.page')}: </dt>
                <dd className="inline break-all text-xs">{failed.step.pageUrl}</dd>
              </div>
            )}
          </dl>
          {failed.step.screenshotId && (
            <img
              src={`/api/v1/artifacts/${failed.step.screenshotId}/content`}
              alt={t('runs.screenshot')}
              className="max-h-64 rounded border border-border"
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <ReplayLink projectId={projectId} runId={d.id} result={lastPass} />
            <RunNowButton testId={d.testId} projectId={projectId} label={t('fail.rerun')} />
            <Link
              href={`/projects/${projectId}/tests/${d.testId}`}
              className={buttonClass('secondary')}
            >
              {t('fail.edit')}
            </Link>
            {failed.traceId && (
              <a
                href={`/api/v1/artifacts/${failed.traceId}/content`}
                download
                className="text-sm underline"
              >
                {t('fail.trace')}
              </a>
            )}
          </div>
        </section>
      )}
      {d.error && !failed && <ErrorNote>{d.error}</ErrorNote>}
      {!isFinishedRun(d.status) && (
        <p role="status" className="text-sm text-muted">
          {t('reports.notFinished')}
        </p>
      )}
      <div role="group" aria-label={t('reports.filter')} className="flex flex-wrap gap-2">
        {chip('ALL', t('reports.all'))}
        {chip('PASSED', t('runs.step.PASSED'))}
        {chip('FAILED', t('runs.step.FAILED'))}
        {chip('SKIPPED', t('runs.step.SKIPPED'))}
      </div>
      {d.results.map((r) => {
        const shown = r.steps.filter((s) => filter === 'ALL' || s.status === filter);
        const title =
          [
            d.attempts > 1 || r.attempt > 1 ? t('runs.attempt', { n: String(r.attempt) }) : '',
            r.rowLabel ?? '',
          ]
            .filter(Boolean)
            .join(' · ') || t('runs.steps');
        return (
          <details
            key={r.id}
            open={r.status !== 'PASSED' || d.results.length === 1}
            className="rounded-card border border-border bg-surface shadow-card"
          >
            <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-3 px-4 py-3">
              <span className="font-medium">{title}</span>
              <RunStatusBadge status={r.status} />
              <span className="ml-auto text-xs text-muted">{seconds(r.durationMs)}</span>
            </summary>
            <div className="space-y-2 border-t border-border px-4 py-3">
              {r.error && <ErrorNote>{r.error}</ErrorNote>}
              {r.videoId && <RunVideo videoId={r.videoId} moments={failedMoments(r.steps)} />}
              {shown.length === 0 && <p className="text-sm text-muted">{t('reports.noSteps')}</p>}
              <ol className="divide-y divide-border">
                {shown.map((s) => (
                  <li key={s.position} className="space-y-2 py-2 text-sm">
                    <div className="flex items-start gap-2">
                      <StepIcon status={s.status} />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="text-muted">{s.position + 1}. </span>
                        <span className="font-medium" title={s.rawDescription ?? undefined}>
                          {s.description}
                        </span>
                        <span className="sr-only"> {t(`runs.step.${s.status}` as MessageKey)}</span>
                      </span>
                      {s.status !== 'SKIPPED' && (
                        <span className="shrink-0 text-xs text-muted">{seconds(s.durationMs)}</span>
                      )}
                    </div>
                    {s.error && (
                      <pre className="whitespace-pre-wrap break-words rounded-control border border-bad bg-bad-soft p-3 font-mono text-xs text-bad">
                        {s.error}
                      </pre>
                    )}
                    {s.pageUrl && s.status === 'FAILED' && (
                      <p className="break-all text-xs text-muted">
                        {t('runs.debugPage')}: {s.pageUrl}
                      </p>
                    )}
                    {s.api && <ApiExchange record={s.api} />}
                    {s.screenshotId && (
                      <a
                        href={`/api/v1/artifacts/${s.screenshotId}/content`}
                        target="_blank"
                        rel="noreferrer"
                        className="block"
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
              {r.id !== lastPass?.id && (
                <ReplayLink projectId={projectId} runId={d.id} result={r} />
              )}
              {r.traceId && (
                <p className="text-sm">
                  <a href={`/api/v1/artifacts/${r.traceId}/content`} className="underline" download>
                    {t('runs.trace')}
                  </a>
                  <span className="ml-2 text-xs text-muted">{t('runs.traceHint')}</span>
                </p>
              )}
            </div>
          </details>
        );
      })}
      <p className="text-sm">
        <Link href={`/projects/${projectId}/runs/${d.id}`} className="underline">
          {t('reports.fullDetail')}
        </Link>
      </p>
    </div>
  );
}
