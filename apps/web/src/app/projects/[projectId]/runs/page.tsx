'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { RUN_STATUSES, type BrowserName, type RunStatus, type Viewport } from '@flowtest/contracts';
import { Button, Card, ErrorNote } from '@/components/form';
import { EmptyState } from '@/components/ui/empty-state';
import { RunButton } from '@/components/run-panel';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import {
  KindFilterChips,
  RunKindBadge,
  RunStatusBadge,
  type KindFilter,
} from '@/components/run-status';
import { BrowserSelect, browserLabel } from '@/components/browser-select';
import { DeviceSelect, runsOnLabel, usePhoneBrowser } from '@/components/device-select';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { useProject, useProjectId, useSuites, useTags } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';

/** The one place to start runs: a whole suite, or a single test case. */
function StartRun({ projectId }: { projectId: string }) {
  const router = useRouter();
  const project = useProject(projectId).data;
  const canRun = useCan('runs.start') && !project?.archived;
  const suites = (useSuites(projectId).data ?? []).filter((s) => s.testCount > 0);
  const tags = useTags(projectId).data ?? [];
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [browser, setBrowser] = useState<BrowserName | ''>('');
  const [viewport, setViewport] = useState<Viewport | ''>('');
  const phoneBrowser = usePhoneBrowser();
  // The server picks this one when a phone is chosen and a browser is not.
  const phoneEngine = viewport === project?.defaultViewport ? undefined : phoneBrowser(viewport);
  const [testId, setTestId] = useState('');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const tests = useQuery({
    queryKey: ['exec-tests', projectId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { archived: 'exclude', limit: 100 } },
      });
      return res.data?.items ?? [];
    },
  });
  if (!canRun) return null;
  async function runSuite(id: string) {
    setError(undefined);
    setBusy(id);
    const res = await api.POST('/api/v1/suites/{suiteId}/runs', {
      params: { path: { suiteId: id } },
      body: { ...(browser && { browser }), ...(viewport && { viewport }) },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    router.push(`/projects/${projectId}/suite-runs/${res.data.id}`);
  }
  async function runTags() {
    setError(undefined);
    setBusy('tags');
    const res = await api.POST('/api/v1/projects/{projectId}/tag-runs', {
      params: { path: { projectId } },
      body: { tagIds, ...(browser && { browser }), ...(viewport && { viewport }) },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    router.push(`/projects/${projectId}/suite-runs/${res.data.id}`);
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{t('exec.intro')}</p>
        {project?.kind === 'UI' && (suites.length > 0 || tags.length > 0) && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              {t('exec.browser')}
              <BrowserSelect<''>
                className={selectClass}
                value={browser}
                onChange={setBrowser}
                emptyLabel={
                  phoneEngine
                    ? t('exec.browserPhone', { browser: browserLabel(phoneEngine) })
                    : t('exec.browserDefault', { browser: browserLabel(project.defaultBrowser) })
                }
                device={viewport}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              {t('runs.viewport')}
              <DeviceSelect<''>
                className={selectClass}
                value={viewport}
                onChange={(v) => {
                  setViewport(v);
                  if (browser === 'firefox') setBrowser('');
                }}
                emptyLabel={t('exec.deviceDefault')}
              />
            </label>
          </div>
        )}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <Card className="space-y-3">
        <h2 className="font-medium">{t('exec.suitesTitle')}</h2>
        {suites.length === 0 ? (
          <p className="text-sm text-muted">{t('exec.noSuites')}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {suites.map((s) => (
              <li
                key={s.id}
                className="flex items-center justify-between gap-2 rounded-card border border-border p-3"
              >
                <span className="min-w-0 break-words text-sm">
                  <span className="font-medium">{s.name}</span>
                  <span className="block text-muted">
                    {t('dash.testCount', { n: String(s.testCount) })}
                  </span>
                </span>
                <Button onClick={() => runSuite(s.id)} disabled={busy === s.id}>
                  <span className="inline-flex items-center gap-1.5">
                    <Play aria-hidden className="size-4" /> {t('runs.suiteRun')}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-medium">{t('exec.tagTitle')}</h2>
        {tags.length === 0 ? (
          <p className="text-sm text-muted">{t('exec.noTags')}</p>
        ) : (
          <>
            <p className="text-sm text-muted">{t('exec.tagHelp')}</p>
            <div className="flex flex-wrap items-center gap-2">
              {tags.map((g) => {
                const on = tagIds.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setTagIds(on ? tagIds.filter((x) => x !== g.id) : [...tagIds, g.id])
                    }
                    className={`rounded-full border px-3 py-1 text-sm ${
                      on ? 'border-primary bg-primary/10 font-medium' : 'border-border'
                    }`}
                  >
                    {g.name}
                  </button>
                );
              })}
              <Button onClick={runTags} disabled={tagIds.length === 0 || busy === 'tags'}>
                <span className="inline-flex items-center gap-1.5">
                  <Play aria-hidden className="size-4" /> {t('exec.runTag')}
                </span>
              </Button>
            </div>
          </>
        )}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-medium">{t('exec.testTitle')}</h2>
        <RunButton
          projectId={projectId}
          testId={testId}
          leading={
            <select
              aria-label={t('exec.pickTest')}
              className={`${selectClass} min-w-48 max-w-full`}
              value={testId}
              onChange={(e) => setTestId(e.target.value)}
            >
              <option value="">{t('exec.pickTest')}</option>
              {(tests.data ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          }
        />
      </Card>
    </div>
  );
}

export default function Page() {
  const projectId = useProjectId();
  const router = useRouter();
  const [status, setStatus] = useState<RunStatus | ''>('');
  const [kind, setKind] = useState<KindFilter>('ALL');
  const [picked, setPicked] = useState<string[]>([]);
  const qc = useQueryClient();
  const toast = useToast();
  const canDelete = useCan('tests.write');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const q = useInfiniteQuery({
    queryKey: ['project-runs', projectId, status, kind],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await api.GET('/api/v1/projects/{projectId}/runs', {
        params: {
          path: { projectId },
          query: {
            ...(status && { status }),
            ...(kind !== 'ALL' && { kind }),
            ...(pageParam && { cursor: pageParam }),
            limit: 25,
          },
        },
      });
      return res.data ?? { items: [], nextCursor: null };
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Keep fresh while anything is still going.
    refetchInterval: (s) =>
      s.state.data?.pages.some((p) =>
        p.items.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING'),
      )
        ? 3000
        : false,
  });
  const runs = q.data?.pages.flatMap((p) => p.items) ?? [];
  async function deleteSelected() {
    setConfirmDelete(false);
    setDeleteError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/runs/delete', {
      params: { path: { projectId } },
      body: { runIds: picked },
    });
    if (!res.data) return setDeleteError(errorMessage(res.error));
    toast.success(t('runs.deleted', { n: String(res.data.deleted) }));
    setPicked([]);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['project-runs', projectId] }),
      qc.invalidateQueries({ queryKey: ['runs'] }),
      qc.invalidateQueries({ queryKey: ['project-report', projectId] }),
      qc.invalidateQueries({ queryKey: ['run-report'] }),
      qc.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  }
  return (
    <div className="space-y-4">
      <StartRun projectId={projectId} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5">
        <h2 className="font-medium">{t('exec.pastTitle')}</h2>
        <div className="flex gap-4">
          <Link
            href={`/projects/${projectId}/suite-runs`}
            className="text-sm font-medium underline"
          >
            {t('runs.suiteRunsLink')}
          </Link>
          {runs[0] && (
            <Link
              href={`/projects/${projectId}/reports/${runs[0].id}`}
              className="text-sm font-medium underline"
            >
              {t('exec.latestReport')}
            </Link>
          )}
        </div>
      </div>
      <KindFilterChips value={kind} onChange={setKind} />
      <label className="block text-sm font-medium">
        {t('runs.filterStatus')}{' '}
        <select
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as RunStatus | '')}
        >
          <option value="">{t('runs.filterAll')}</option>
          {RUN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`runs.status.${s}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <Button
          variant="secondary"
          disabled={picked.length !== 2}
          onClick={() => {
            const [x, y] = picked.map((id) => runs.find((r) => r.id === id)!);
            const [a, b] = x!.createdAt <= y!.createdAt ? [x!, y!] : [y!, x!];
            router.push(`/projects/${projectId}/runs/compare?a=${a.id}&b=${b.id}`);
          }}
        >
          {t('runs.compare')}
        </Button>
        {picked.length !== 2 && (
          <span className="text-xs text-muted">{t('runs.compareNeedTwo')}</span>
        )}
        {canDelete && picked.length > 0 && (
          <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
            {t('runs.deleteSelected', { n: String(picked.length) })}
          </Button>
        )}
      </div>
      <ErrorNote>{deleteError}</ErrorNote>
      <ConfirmationDialog
        open={confirmDelete}
        danger
        title={t('runs.deleteTitle', { n: String(picked.length) })}
        confirmLabel={t('runs.deleteConfirm')}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={deleteSelected}
      >
        {t('runs.deleteWarning')}
      </ConfirmationDialog>
      <Card>
        {!q.isLoading && runs.length === 0 && (
          <EmptyState
            icon={<Play aria-hidden className="size-5" />}
            title={t('runs.historyEmptyTitle')}
            action={
              <Link
                href={`/projects/${projectId}`}
                className="inline-block rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-contrast"
              >
                {t('runs.historyEmptyAction')}
              </Link>
            }
          >
            {t('runs.historyEmpty')}
          </EmptyState>
        )}
        <ul className="divide-y divide-border">
          {runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <input
                type="checkbox"
                aria-label={t('runs.pickOne', { name: r.testName })}
                checked={picked.includes(r.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))
                }
              />
              <RunStatusBadge status={r.status} />
              <RunKindBadge kind={r.kind} />
              <Link
                href={`/projects/${projectId}/tests/${r.testId}`}
                className="font-medium hover:underline"
              >
                {r.testName}
              </Link>
              <span className="text-muted">{new Date(r.createdAt).toLocaleString()}</span>
              <span className="text-muted">
                {r.kind === 'API' ? '' : `${runsOnLabel(r.browser, r.viewport)} · `}
                {r.environmentName ?? '-'}
                {r.startedByName ? ` · ${r.startedByName}` : ''}
              </span>
              <Link href={`/projects/${projectId}/runs/${r.id}`} className="ml-auto underline">
                {t('runs.open')}
              </Link>
            </li>
          ))}
        </ul>
        {q.hasNextPage && (
          <Button variant="secondary" className="mt-3" onClick={() => q.fetchNextPage()}>
            {t('runs.loadMore')}
          </Button>
        )}
      </Card>
    </div>
  );
}
