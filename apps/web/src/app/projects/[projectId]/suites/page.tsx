'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Layers, Play } from 'lucide-react';
import { Button, ErrorNote, Field } from '@/components/form';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { suiteOptions, useProject, useProjectId, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

/** The tests of one suite (or the ones in no suite), loaded when the group is opened. */
function SuiteTests({ projectId, suiteId }: { projectId: string; suiteId: string }) {
  const q = useQuery({
    queryKey: ['suite-tests', projectId, suiteId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { suiteId, archived: 'exclude', limit: 100 } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
  if (q.isPending) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (q.isError) return <ErrorNote>{t('common.tryAgain')}</ErrorNote>;
  if (q.data.length === 0) return <p className="text-sm text-muted">{t('suites.noTests')}</p>;
  return (
    <ul className="divide-y divide-border">
      {q.data.map((x) => (
        <li key={x.id} className="flex items-center justify-between gap-3 py-2">
          <Link
            href={`/projects/${projectId}/tests/${x.id}`}
            className="min-w-0 break-words text-sm font-medium underline"
          >
            {x.name}
          </Link>
          <StatusBadge tone={x.status === 'READY' ? 'ok' : 'neutral'}>
            {t(`status.${x.status}` as MessageKey)}
          </StatusBadge>
        </li>
      ))}
    </ul>
  );
}

/** Suites with their test cases inside: what is in each one, run it, add a new one. Editing tests happens on the Test cases page. */
export default function Page() {
  const projectId = useProjectId();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(projectId).data;
  const suitesQ = useSuites(projectId);
  const suites = suitesQ.data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const canRun = useCan('runs.start') && !project?.archived;
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [doomed, setDoomed] = useState<{ id: string; name: string }>();
  const options = suiteOptions(suites);
  const byId = new Map(suites.map((s) => [s.id, s]));

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/suites', {
      params: { path: { projectId } },
      body: { name, parentId: parentId || null },
    });
    if (res.error) return setError(errorMessage(res.error));
    setName('');
    toast.success(t('suites.added'));
    await qc.invalidateQueries({ queryKey: ['suites', projectId] });
  }
  async function deleteSuite(id: string) {
    setDoomed(undefined);
    setError(undefined);
    const res = await api.DELETE('/api/v1/suites/{suiteId}', { params: { path: { suiteId: id } } });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('lib.suiteDeleted'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
    ]);
  }
  async function runSuite(id: string) {
    setError(undefined);
    setBusy(id);
    const res = await api.POST('/api/v1/suites/{suiteId}/runs', {
      params: { path: { suiteId: id } },
      body: {},
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    router.push(`/projects/${projectId}/suite-runs/${res.data.id}`);
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">{t('suites.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      {suitesQ.isPending && <LoadingSkeleton label={t('common.loading')} />}
      {suitesQ.data && suites.length === 0 && (
        <EmptyState icon={<Layers aria-hidden className="size-5" />} title={t('suites.empty')}>
          {canWrite ? t('suites.emptyHint') : t('suites.emptyViewer')}
        </EmptyState>
      )}
      <ConfirmationDialog
        open={!!doomed}
        danger
        title={t('lib.deleteSuiteTitle', { name: doomed?.name ?? '' })}
        confirmLabel={t('lib.deleteSuiteConfirm')}
        onCancel={() => setDoomed(undefined)}
        onConfirm={() => doomed && deleteSuite(doomed.id)}
      >
        {t('lib.deleteSuiteWarning')}
      </ConfirmationDialog>
      <ul className="space-y-3">
        {[...options, { id: 'none', label: t('suites.unsorted') }].map((o) => {
          const s = byId.get(o.id);
          const count = s?.testCount;
          return (
            <li key={o.id} className="rounded-card border border-border bg-surface shadow-card">
              <details>
                <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 transition-transform [details[open]_&]:rotate-90"
                  />
                  <span className="min-w-0 flex-1 break-words font-medium">{o.label}</span>
                  {count !== undefined && (
                    <span className="text-sm text-muted">
                      {t('dash.testCount', { n: String(count) })}
                    </span>
                  )}
                </summary>
                <div className="space-y-3 border-t border-border px-4 py-3">
                  <SuiteTests projectId={projectId} suiteId={o.id} />
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/projects/${projectId}?suite=${o.id}`}
                      className="inline-flex min-h-10 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
                    >
                      {t('suites.manage')}
                    </Link>
                    {canWrite && s && (
                      <Button
                        variant="danger"
                        onClick={() => setDoomed({ id: s.id, name: s.name })}
                      >
                        {t('lib.deleteSuite')}
                      </Button>
                    )}
                    {canRun && s && (
                      <Button
                        onClick={() => runSuite(o.id)}
                        disabled={busy === o.id || s.testCount === 0}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Play aria-hidden className="size-4" /> {t('runs.suiteRun')}
                        </span>
                      </Button>
                    )}
                  </div>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      {canWrite && (
        <form
          onSubmit={add}
          className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 shadow-card sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <Field
              label={t('suites.newName')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <label className="block text-sm font-medium sm:w-56">
            {t('suites.parent')}
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-2 text-sm"
            >
              <option value="">{t('suites.topLevel')}</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit">{t('suites.add')}</Button>
        </form>
      )}
    </div>
  );
}
