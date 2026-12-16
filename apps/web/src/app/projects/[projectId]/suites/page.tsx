'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Layers } from 'lucide-react';
import { Button, ErrorNote, Field } from '@/components/form';
import { DeleteSuiteButton } from '@/components/delete-suite';
import { RenameSuite } from '@/components/rename-suite';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { suiteOptions, useProject, useProjectId, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

/** Suites as cards. Open one to see its test cases. Running tests happens under Execution. */
export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(projectId).data;
  const suitesQ = useSuites(projectId);
  const suites = suitesQ.data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState<string>();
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
        {[...options, { id: 'none', label: t('suites.unsorted') }].map((o) => {
          const s = byId.get(o.id);
          return (
            <li
              key={o.id}
              className="flex min-w-0 flex-col rounded-card border border-border bg-surface shadow-card"
            >
              <Link
                href={`/projects/${projectId}/suites/${o.id}`}
                className="flex min-w-0 flex-1 flex-col gap-2 rounded-card p-4 hover:bg-soft"
              >
                <span className="inline-flex items-center gap-2 break-words font-medium">
                  <Layers aria-hidden className="size-4 shrink-0 text-muted" />
                  {o.label}
                </span>
                {s && (
                  <span className="inline-flex items-center gap-1.5 text-sm text-muted">
                    <FileText aria-hidden className="size-4" />
                    {t('dash.testCount', { n: String(s.testCount) })}
                  </span>
                )}
              </Link>
              {canWrite && s && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-2">
                  <RenameSuite projectId={projectId} suite={s} />
                  <DeleteSuiteButton projectId={projectId} suite={s} />
                </div>
              )}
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
