'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Table2 } from 'lucide-react';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { FilePicker } from '@/components/file-picker';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useDataTables, useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const nameFromFile = (file: File) => file.name.replace(/\.[^.]+$/, '');

/** Two things here: your data tables as cards, and a box to make a new one. Give it a name and that's all. */
export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const tables = useDataTables(projectId);
  const [name, setName] = useState('');
  // A table belongs to one project. The one you are in is picked, and you can choose another.
  const [chosen, setChosen] = useState<string>();
  const target = chosen ?? projectId;
  const projects = useQuery({
    queryKey: ['projects', false],
    queryFn: async () =>
      (await api.GET('/api/v1/projects', { params: { query: { status: 'active' } } })).data
        ?.items ?? [],
  });
  const [error, setError] = useState<string>();
  const [file, setFile] = useState<File>();
  const [sheet, setSheet] = useState('');
  const [importName, setImportName] = useState('');
  const [busy, setBusy] = useState(false);

  async function importFile(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    if (!file) return setError(t('tables.importNeedFile'));
    const ext = file.name.toLowerCase().split('.').pop();
    const format = ext === 'csv' ? 'csv' : ext === 'xlsx' ? 'xlsx' : ext === 'json' ? 'json' : null;
    if (!format) return setError(t('tables.importBadType'));
    setBusy(true);
    try {
      let content: string;
      if (format === 'xlsx') {
        // Excel files are binary: send them as base64 text.
        const bytes = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000)
          bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        content = btoa(bin);
      } else content = await file.text();
      const res = await api.POST('/api/v1/projects/{projectId}/data-tables/import', {
        params: { path: { projectId: target } },
        body: {
          name: importName.trim() || nameFromFile(file),
          format,
          content,
          ...(sheet.trim() && { sheet: sheet.trim() }),
        },
      });
      if (!res.data) return setError(errorMessage(res.error));
      const rows = String(res.data.rowCount);
      toast.success(
        res.data.notes.length > 0
          ? t('tables.importedNote', { rows, note: res.data.notes.join(' ') })
          : t('tables.imported', { rows }),
      );
      setFile(undefined);
      setSheet('');
      setImportName('');
      await qc.invalidateQueries({ queryKey: ['data-tables', target] });
    } finally {
      setBusy(false);
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    // A table needs at least one key; "key" is a starting point you can rename inside the table.
    const res = await api.POST('/api/v1/projects/{projectId}/data-tables', {
      params: { path: { projectId: target } },
      body: { name, columns: ['key'], rows: [] },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setName('');
    const where = projects.data?.find((p) => p.id === target)?.name;
    toast.success(
      target === projectId || !where
        ? t('tables.created')
        : t('tables.createdIn', { project: where }),
    );
    await qc.invalidateQueries({ queryKey: ['data-tables', target] });
  }

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-sm text-muted">{t('tables.intro')}</p>
      {!canWrite && <p className="text-sm text-muted">{t('tables.readOnly')}</p>}
      <ErrorNote>{error}</ErrorNote>
      {canWrite && (
        <Card>
          <form
            onSubmit={create}
            className="flex flex-wrap items-end gap-3 [&_input]:h-10 [&_select]:h-10"
          >
            <div className="min-w-64 flex-1">
              <Field
                label={t('tables.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
              />
            </div>
            <label className="block text-sm font-medium sm:w-56">
              {t('tables.project')}
              <select
                value={target}
                onChange={(e) => setChosen(e.target.value)}
                className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-2 text-sm"
              >
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {!projects.data?.some((p) => p.id === projectId) && (
                  <option value={projectId}>{project?.name ?? ''}</option>
                )}
              </select>
            </label>
            <Button type="submit">{t('tables.create')}</Button>
          </form>
        </Card>
      )}
      {canWrite && (
        <Card>
          <form onSubmit={importFile} className="space-y-4">
            <div className="space-y-1">
              <h2 className="font-medium">{t('tables.importTitle')}</h2>
              <p className="max-w-3xl text-sm text-muted">{t('tables.importHint')}</p>
            </div>
            {/* One row of equal-height controls; it folds to two columns, then one, as space runs out. */}
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] [&_input]:h-10">
              <FilePicker
                label={t('tables.importFile')}
                accept=".csv,.xlsx,.json"
                file={file}
                onPick={setFile}
              />
              <Field
                id="import-table-name"
                label={t('tables.importName')}
                placeholder={file ? nameFromFile(file) : t('tables.importNamePlaceholder')}
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                maxLength={120}
              />
              <Field
                id="import-sheet"
                label={t('tables.importSheet')}
                placeholder={t('tables.importSheetPlaceholder')}
                value={sheet}
                onChange={(e) => setSheet(e.target.value)}
                maxLength={100}
              />
              <Button type="submit" disabled={busy}>
                {t('tables.importButton')}
              </Button>
            </div>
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
              <span className="text-sm text-muted">
                {x.usedBy.length === 0
                  ? t('tables.unused')
                  : x.usedBy.length === 1
                    ? t('tables.usedByOne')
                    : t('tables.usedByCount', { n: String(x.usedBy.length) })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
