'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Table2 } from 'lucide-react';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useDataTables, useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

/** Two things here: your data tables as cards, and a box to make a new one. Give it a name and that's all. */
export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const tables = useDataTables(projectId);
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    // A table needs at least one key; "value" is a starting point you can rename inside the table.
    const res = await api.POST('/api/v1/projects/{projectId}/data-tables', {
      params: { path: { projectId } },
      body: { name, columns: ['value'], rows: [] },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setName('');
    toast.success(t('tables.created'));
    await qc.invalidateQueries({ queryKey: ['data-tables', projectId] });
  }

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-sm text-muted">{t('tables.intro')}</p>
      {!canWrite && <p className="text-sm text-muted">{t('tables.readOnly')}</p>}
      <ErrorNote>{error}</ErrorNote>
      {canWrite && (
        <Card>
          <form onSubmit={create} className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1">
              <Field
                label={t('tables.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
              />
            </div>
            <Button type="submit">{t('tables.create')}</Button>
          </form>
        </Card>
      )}
      {tables.isPending && <LoadingSkeleton label={t('common.loading')} />}
      {tables.isError && <ErrorNote>{t('common.tryAgain')}</ErrorNote>}
      {tables.data && tables.data.length === 0 && (
        <EmptyState icon={<Table2 aria-hidden className="size-5" />} title={t('tables.empty')}>
          {canWrite ? t('tables.emptyHint') : t('tables.readOnly')}
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tables.data?.map((x) => (
          <li key={x.id}>
            <Link
              href={`/projects/${projectId}/data-tables/${x.id}`}
              className="flex h-full min-w-0 flex-col gap-2 rounded-card border border-border bg-surface p-4 shadow-card hover:bg-soft"
            >
              <span className="inline-flex items-center gap-2 break-words font-medium">
                <Table2 aria-hidden className="size-4 shrink-0 text-muted" />
                {x.name}
              </span>
              <span className="text-sm text-muted">
                {t('tables.keyCount', { n: String(x.columns.length) })} ·{' '}
                {t('tables.rowCount', { n: String(x.rowCount) })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
