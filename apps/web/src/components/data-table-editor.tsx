'use client';
import Link from 'next/link';
import { Check, Download, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { api } from '@/lib/api';
import { RandomValuePicker } from '@/components/random-value-picker';
import { t } from '@/lib/i18n';
import { csvFileName, tableToCsv } from '@/lib/table-csv';
import { errorMessage } from '@/lib/session';
import { useRouter } from 'next/navigation';

/** One line of the editor: a key (the variable name) and its values, one per line of text. */
type Pair = { key: string; values: string };

// Every control in a row is h-9 so Key, Value, Random value and the trash button line up.
const inputClass =
  'block w-full min-h-9 rounded border border-border px-2 py-1.5 text-sm leading-5';
// Soft tints from the theme colour, so they follow light and dark themes and any client branding.
const nameTint = 'bg-[color-mix(in_srgb,var(--color-primary)_10%,var(--color-surface))]';
const keyTint = 'bg-[color-mix(in_srgb,var(--color-primary)_5%,var(--color-surface))]';
const valueTint = 'bg-[color-mix(in_srgb,var(--color-primary)_10%,var(--color-surface))]';

/** Turns the stored columns and rows into Key / Values lines. Nothing is lost for existing tables. */
export function toPairs(columns: string[], rows: Record<string, string>[]): Pair[] {
  return columns.map((key) => {
    const list = rows.map((r) => (r[key] ?? '').replace(/\s*[\r\n]+\s*/g, ' '));
    while (list.length > 0 && list[list.length - 1] === '') list.pop();
    return { key, values: list.join('\n') };
  });
}

/**
 * The other way: key i becomes column i, and line n of every key makes row n. An empty line is an
 * empty value, so the other values stay in their rows; a row with nothing in it is left out.
 */
export function fromPairs(pairs: Pair[]): { columns: string[]; rows: Record<string, string>[] } {
  const used = pairs.filter((p) => p.key.trim() !== '');
  const columns = used.map((p) => p.key.trim());
  const lists = used.map((p) => p.values.split('\n').map((v) => v.trim()));
  const count = Math.max(0, ...lists.map((l) => l.length));
  const rows = Array.from({ length: count }, (_, i) =>
    Object.fromEntries(columns.map((c, ci) => [c, lists[ci]![i] ?? ''])),
  ).filter((r) => Object.values(r).some((v) => v !== ''));
  return { columns, rows };
}

/** The tests that use a table, each a link to its editor. */
function TestLinks({
  projectId,
  tests,
}: {
  projectId: string;
  tests: { id: string; name: string; archived: boolean }[];
}) {
  return (
    <ul className="max-h-48 list-disc space-y-1 overflow-auto pl-5">
      {tests.map((x) => (
        <li key={x.id}>
          <Link href={`/projects/${projectId}/tests/${x.id}`} className="underline">
            {x.name}
          </Link>
          {x.archived && ` (${t('tables.archivedTest')})`}
        </li>
      ))}
    </ul>
  );
}

/** A simple grid: Key on the left, its values on the right. One Save button. */
export function TableEditor({
  id,
  canWrite,
  onError,
  onNote,
  onChanged,
  onDeleted,
}: {
  id: string;
  canWrite: boolean;
  onError: (m?: string) => void;
  onNote: (m?: string) => void;
  onChanged: () => Promise<unknown>;
  onDeleted: () => void;
}) {
  const table = useQuery({
    queryKey: ['data-table', id],
    queryFn: async () => {
      const res = await api.GET('/api/v1/data-tables/{dataTableId}', {
        params: { path: { dataTableId: id } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });
  const router = useRouter();
  const [name, setName] = useState('');
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [dirty, setDirty] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draft, setDraft] = useState('');
  const [leaveTo, setLeaveTo] = useState<string>();
  const loadedKey = useRef('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const data = table.data;
  const usedBy = data?.usedBy ?? [];
  useEffect(() => {
    if (!data) return;
    setName(data.name);
    // A name-only save must not throw away key edits that are still unsaved.
    const key = JSON.stringify([data.columns, data.rows]);
    if (key === loadedKey.current) return;
    loadedKey.current = key;
    setPairs(toPairs(data.columns, data.rows));
    setDirty(false);
  }, [data]);

  const nameChanged = editingName && draft.trim() !== name;
  const unsaved = dirty || nameChanged;
  const unsavedRef = useRef(false);
  unsavedRef.current = unsaved;
  useEffect(() => {
    // Warn on reload or tab close, and ask before in-app links leave the page.
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (unsavedRef.current) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (!unsavedRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.origin !== window.location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(a.pathname + a.search + a.hash);
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  function startEditName() {
    setDraft(name);
    setEditingName(true);
  }
  function cancelEditName() {
    setEditingName(false);
    setDraft('');
  }
  async function saveName(): Promise<boolean> {
    onError(undefined);
    const next = draft.trim();
    if (!next) {
      onError(t('tables.nameEmpty'));
      return false;
    }
    if (next === name) {
      cancelEditName();
      return true;
    }
    const res = await api.PATCH('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
      body: { name: next },
    });
    if (!res.data) {
      onError(errorMessage(res.error));
      return false;
    }
    setName(next);
    setEditingName(false);
    onNote(t('tables.nameSaved'));
    await Promise.all([table.refetch(), onChanged()]);
    return true;
  }
  async function leaveSave() {
    const target = leaveTo;
    if (nameChanged && !(await saveName())) return setLeaveTo(undefined);
    if (dirty && !(await save())) return setLeaveTo(undefined);
    setLeaveTo(undefined);
    if (target) router.push(target);
  }
  function leaveDiscard() {
    const target = leaveTo;
    unsavedRef.current = false;
    setLeaveTo(undefined);
    if (target) router.push(target);
  }

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    onNote(undefined);
  };
  const change = (i: number, patch: Partial<Pair>) =>
    edit(() => setPairs(pairs.map((p, pi) => (pi === i ? { ...p, ...patch } : p))));

  async function save(): Promise<boolean> {
    onError(undefined);
    const { columns, rows } = fromPairs(pairs);
    if (columns.length === 0) {
      onError(t('tables.needKey'));
      return false;
    }
    const res = await api.PATCH('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
      body: { name, columns, rows },
    });
    if (!res.data) {
      onError(errorMessage(res.error));
      return false;
    }
    onNote(t('tables.saved'));
    await Promise.all([table.refetch(), onChanged()]);
    return true;
  }
  /** The saved table, so the file never holds half-finished edits. */
  function download() {
    if (!data) return;
    const href = URL.createObjectURL(
      new Blob([tableToCsv(data.columns, data.rows)], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = href;
    a.download = csvFileName(data.name);
    a.click();
    URL.revokeObjectURL(href);
  }
  async function remove() {
    setConfirmDelete(false);
    const res = await api.DELETE('/api/v1/data-tables/{dataTableId}', {
      // The dialog named the tests that break, so this is the person's own decision.
      params: { path: { dataTableId: id }, query: usedBy.length > 0 ? { force: 'true' } : {} },
    });
    if (res.error) return onError(errorMessage(res.error));
    await onChanged();
    onDeleted();
  }

  if (table.isError)
    return <p className="text-sm text-red-700">{(table.error as Error).message}</p>;
  if (!data) return <LoadingSkeleton label={t('common.loading')} rows={2} />;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <label htmlFor="table-name" className="block text-sm font-medium">
          {t('tables.name')}
        </label>
        {editingName ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="table-name"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveName();
                if (e.key === 'Escape') cancelEditName();
              }}
              className={`min-w-[14rem] flex-1 rounded-control border border-border px-3 py-2 text-sm ${nameTint}`}
            />
            <Button onClick={() => void saveName()} disabled={!nameChanged}>
              <Check className="mr-1 inline h-4 w-4" aria-hidden="true" />
              {t('tables.nameSave')}
            </Button>
            <Button variant="secondary" onClick={cancelEditName}>
              <X className="mr-1 inline h-4 w-4" aria-hidden="true" />
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <p id="table-name" className="text-base font-semibold">
              {name}
            </p>
            {canWrite && (
              <Button
                variant="ghost"
                onClick={startEditName}
                aria-label={t('tables.nameEdit')}
                title={t('tables.nameEdit')}
                className="h-8 w-8 !p-0 inline-flex items-center justify-center"
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="w-1/4 p-1 font-medium">{t('tables.keyHeading')}</th>
              <th className="p-1 font-medium">{t('tables.valuesHeading')}</th>
              {canWrite && <th className="w-44" />}
              {canWrite && <th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {pairs.map((p, i) => (
              <tr key={i} className="align-top">
                <td className="p-1">
                  <input
                    aria-label={t('tables.keyLabel', { n: String(i + 1) })}
                    className={`${inputClass} ${keyTint} h-9`}
                    value={p.key}
                    placeholder={t('tables.keyPlaceholder')}
                    readOnly={!canWrite}
                    onChange={(e) => change(i, { key: e.target.value })}
                  />
                </td>
                <td className="p-1">
                  <textarea
                    aria-label={t('tables.valuesLabel', { key: p.key || String(i + 1) })}
                    className={`${inputClass} ${valueTint} resize-none`}
                    rows={Math.min(6, Math.max(1, p.values.split('\n').length))}
                    value={p.values}
                    placeholder={t('tables.valuesPlaceholder')}
                    readOnly={!canWrite}
                    onChange={(e) => change(i, { values: e.target.value })}
                  />
                </td>
                {canWrite && (
                  <td className="p-1">
                    <RandomValuePicker
                      compact
                      onPick={(token) =>
                        change(i, { values: p.values ? `${p.values}\n${token}` : token })
                      }
                    />
                  </td>
                )}
                {canWrite && (
                  <td className="p-1">
                    <Button
                      variant="destructive"
                      aria-label={t('tables.removeKey', { n: String(i + 1) })}
                      className="h-9 w-9 !p-0 inline-flex items-center justify-center"
                      disabled={pairs.length === 1}
                      onClick={() => edit(() => setPairs(pairs.filter((_, pi) => pi !== i)))}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">{t('tables.valuesHint')}</p>
      </div>
      {pairs.some((p) => p.key.trim()) && (
        <div className="rounded-control border border-border bg-soft p-3">
          <p className="mb-2 text-xs font-medium text-muted">{t('tables.previewTitle')}</p>
          <ul className="flex flex-wrap gap-2">
            {pairs
              .filter((p) => p.key.trim())
              .map((p, i) => (
                <li
                  key={i}
                  className="rounded-control border border-border bg-surface px-2 py-1 text-xs"
                >
                  <code>{`{{${p.key.trim()}}}`}</code>{' '}
                  <span className="text-muted">
                    {t('tables.previewValues', {
                      n: String(p.values.split('\n').filter((v) => v.trim()).length),
                    })}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
      {canWrite && (
        <Button
          variant="secondary"
          onClick={() => edit(() => setPairs([...pairs, { key: '', values: '' }]))}
        >
          {t('tables.addKey')}
        </Button>
      )}
      <section aria-label={t('tables.usedBy')} className="space-y-1 text-sm">
        <h3 className="font-medium">{t('tables.usedBy')}</h3>
        {usedBy.length === 0 ? (
          <p className="text-muted">{t('tables.unusedHint')}</p>
        ) : (
          <TestLinks projectId={data.projectId} tests={usedBy} />
        )}
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={download} disabled={dirty}>
          <Download className="mr-1 inline h-4 w-4" aria-hidden="true" />
          {t('tables.download')}
        </Button>
        <span className="text-xs text-muted">
          {t(dirty ? 'tables.downloadSaveFirst' : 'tables.downloadHint')}
        </span>
      </div>
      {canWrite && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button onClick={() => void save()} disabled={!dirty}>
            {t('tables.save')}
          </Button>
          {dirty && <span className="text-sm text-muted">{t('tables.unsaved')}</span>}
          <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
            {t('tables.delete')}
          </Button>
          <ConfirmationDialog
            open={confirmDelete}
            danger
            title={t('tables.deleteTitle', { name })}
            confirmLabel={t(usedBy.length > 0 ? 'tables.deleteAnyway' : 'tables.deleteConfirm')}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={remove}
          >
            {usedBy.length > 0 ? (
              <div className="space-y-2">
                <p>
                  {usedBy.length === 1
                    ? t('tables.deleteBreaksOne')
                    : t('tables.deleteBreaks', { n: String(usedBy.length) })}
                </p>
                <TestLinks projectId={data.projectId} tests={usedBy} />
                <p>{t('tables.deleteBreaksFix')}</p>
              </div>
            ) : (
              t('tables.confirmDelete')
            )}
          </ConfirmationDialog>
        </div>
      )}
      <ConfirmationDialog
        open={leaveTo !== undefined}
        title={t('tables.leaveTitle')}
        confirmLabel={t('tables.leaveSave')}
        secondaryLabel={t('tables.leaveDiscard')}
        onSecondary={leaveDiscard}
        onConfirm={() => void leaveSave()}
        onCancel={() => setLeaveTo(undefined)}
      >
        {t('tables.leaveBody')}
      </ConfirmationDialog>
    </div>
  );
}
