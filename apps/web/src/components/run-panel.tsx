'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isFinishedRun, type BrowserName, type Viewport } from '@flowtest/contracts';
import { BrowserSelect } from '@/components/browser-select';
import { DeviceSelect, runsOnLabel, usePhoneBrowser } from '@/components/device-select';
import { Button, Card, ErrorNote } from '@/components/form';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useEnvironments, useProject } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';

export function useTestRuns(testId: string) {
  return useQuery({
    queryKey: ['runs', testId],
    enabled: !!testId,
    queryFn: async () =>
      (await api.GET('/api/v1/tests/{testId}/runs', { params: { path: { testId } } })).data
        ?.items ?? [],
    // Keep looking while anything is still waiting or running.
    refetchInterval: (q) => (q.state.data?.some((r) => !isFinishedRun(r.status)) ? 2000 : false),
  });
}

/** Run button, with the browser choice, for the top of a test page. */
export function RunButton({
  projectId,
  testId,
  leading,
}: {
  projectId: string;
  testId: string;
  /** Shown first on the same line, such as a test picker. With no testId, Run stays disabled. */
  leading?: ReactNode;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const canRun = useCan('runs.start');
  const project = useProject(projectId).data;
  const environments = useEnvironments(projectId).data ?? [];
  const [browserChoice, setBrowser] = useState<BrowserName>();
  const [viewportChoice, setViewport] = useState<Viewport>();
  const [environmentId, setEnvironmentId] = useState('');
  const isApi = project?.kind === 'API';
  const phoneBrowser = usePhoneBrowser();
  const viewport = viewportChoice ?? project?.defaultViewport ?? 'desktop';
  // A phone brings its own browser along, until a person picks another one.
  const browser =
    browserChoice ??
    (viewportChoice && phoneBrowser(viewportChoice)) ??
    project?.defaultBrowser ??
    'chromium';
  const [busy, setBusy] = useState(false);
  const [watch, setWatch] = useState(false);
  const [retries, setRetries] = useState(0);
  const [stepSeconds, setStepSeconds] = useState('');
  const [minutes, setMinutes] = useState('');
  const [error, setError] = useState<string>();
  if (!canRun) return null;
  async function start() {
    if (!testId) return;
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/tests/{testId}/runs', {
      params: { path: { testId } },
      body: {
        browser,
        viewport,
        ...(environmentId && { environmentId }),
        retries,
        ...(stepSeconds && { stepTimeoutSeconds: Number(stepSeconds) }),
        ...(minutes && { timeoutMinutes: Number(minutes) }),
      },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['runs', testId] });
    router.push(`/projects/${projectId}/runs/${res.data.id}${watch ? '?watch=1' : ''}`);
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {leading}
        {!isApi && (
          <label className="text-sm">
            <span className="sr-only">{t('runs.browser')}</span>
            <BrowserSelect<never>
              className={selectClass}
              value={browser}
              onChange={setBrowser}
              device={viewport}
            />
          </label>
        )}
        {!isApi && (
          <label className="text-sm">
            <span className="sr-only">{t('runs.viewport')}</span>
            <DeviceSelect<never>
              className={selectClass}
              value={viewport}
              onChange={(v) => {
                setViewport(v);
                setBrowser(undefined);
              }}
            />
          </label>
        )}
        <Button onClick={start} disabled={busy || !testId}>
          {busy ? t('runs.starting') : t('runs.runTest')}
        </Button>
        {!isApi && (
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} />
            {t('watch.option')}
          </label>
        )}
        <span className="text-xs text-muted">{t('runs.savedNote')}</span>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">{t('runs.options')}</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="block">
            {t('runs.environment')}
            <select
              className={`${selectClass} mt-1 block`}
              value={environmentId}
              onChange={(e) => setEnvironmentId(e.target.value)}
            >
              <option value="">{t('runs.defaultEnv')}</option>
              {environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('runs.retries')}
            <select
              className={`${selectClass} mt-1 block`}
              value={retries}
              onChange={(e) => setRetries(Number(e.target.value))}
            >
              {[0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? t('runs.retries0') : t('runs.retriesN', { n: String(n) })}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('runs.stepTimeout')}
            <input
              type="number"
              min={1}
              max={120}
              className={`${selectClass} mt-1 block w-28`}
              value={stepSeconds}
              onChange={(e) => setStepSeconds(e.target.value)}
            />
          </label>
          <label className="block">
            {t('runs.timeout')}
            <input
              type="number"
              min={1}
              max={60}
              className={`${selectClass} mt-1 block w-28`}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
        </div>
      </details>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}

export function RunHistory({ projectId, testId }: { projectId: string; testId: string }) {
  const runs = useTestRuns(testId).data ?? [];
  return (
    <Card>
      <h3 className="mb-3 font-medium">{t('runs.recent')}</h3>
      {runs.length === 0 && <p className="text-sm text-muted">{t('runs.empty')}</p>}
      <ul className="divide-y divide-border">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <RunStatusBadge status={r.status} />
            <span>{new Date(r.createdAt).toLocaleString()}</span>
            <span className="text-muted">
              {t('runs.meta', {
                version: String(r.testVersion),
                browser: runsOnLabel(r.browser, r.viewport),
                environment: r.environmentName ?? '-',
              })}
            </span>
            <Link href={`/projects/${projectId}/runs/${r.id}`} className="ml-auto underline">
              {t('runs.open')}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
