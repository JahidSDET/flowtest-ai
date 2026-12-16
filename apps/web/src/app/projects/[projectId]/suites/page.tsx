'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Layers, Play } from 'lucide-react';
import { Button, ErrorNote, Field } from '@/components/form';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { suiteOptions, useProject, useProjectId, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

/** Suites on their own: what is in each one, run it, add a new one. Editing tests happens on the Test cases page. */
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
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {options.map((o) => {
          const s = byId.get(o.id)!;
          return (
            <li
              key={s.id}
              className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 shadow-card"
            >
              <div className="min-w-0">
                <p className="break-words font-medium">{o.label}</p>
                <p className="text-sm text-muted">
                  {t('dash.testCount', { n: String(s.testCount) })}
                </p>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <Link
                  href={`/projects/${projectId}?suite=${s.id}`}
                  className="inline-flex min-h-10 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
                >
                  {t('suites.open')}
                </Link>
                {canRun && (
                  <Button
                    onClick={() => runSuite(s.id)}
                    disabled={busy === s.id || s.testCount === 0}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Play aria-hidden className="size-4" /> {t('runs.suiteRun')}
                    </span>
                  </Button>
                )}
              </div>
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
