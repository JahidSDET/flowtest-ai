'use client';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { Button, Field } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { api } from '@/lib/api';
import { RandomValuePicker } from '@/components/random-value-picker';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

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
    const list = rows.map((r) => r[key] ?? '');
    while (list.length > 0 && list[list.length - 1] === '') list.pop();
    return { key, values: list.join('\n') };
  });
}

/** The other way: key i becomes column i, and the nth value of every key makes row n. */
export function fromPairs(pairs: Pair[]): { columns: string[]; rows: Record<string, string>[] } {
  const used = pairs.filter((p) => p.key.trim() !== '');
  const columns = used.map((p) => p.key.trim());
  const lists = used.map((p) =>
    p.values
      .split('\n')
      .map((v) => v.trim())
      .filter((v) => v !== ''),
  );
  const count = Math.max(0, ...lists.map((l) => l.length));
  const rows = Array.from({ length: count }, (_, i) =>
    Object.fromEntries(columns.map((c, ci) => [c, lists[ci]![i] ?? ''])),
  );
  return { columns, rows };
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
  const [name, setName] = useState('');
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const data = table.data;
  useEffect(() => {
    if (!data) return;
    setName(data.name);
    setPairs(toPairs(data.columns, data.rows));
    setDirty(false);
  }, [data]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    onNote(undefined);
  };
  const change = (i: number, patch: Partial<Pair>) =>
    edit(() => setPairs(pairs.map((p, pi) => (pi === i ? { ...p, ...patch } : p))));

  async function save() {
    onError(undefined);
    const { columns, rows } = fromPairs(pairs);
    if (columns.length === 0) return onError(t('tables.needKey'));
    const res = await api.PATCH('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
      body: { name, columns, rows },
    });
    if (!res.data) return onError(errorMessage(res.error));
    onNote(t('tables.saved'));
    await Promise.all([table.refetch(), onChanged()]);
  }
  async function remove() {
    setConfirmDelete(false);
    const res = await api.DELETE('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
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
      <Field
        label={t('tables.name')}
        value={name}
        onChange={(e) => edit(() => setName(e.target.value))}
        readOnly={!canWrite}
        className={`w-full rounded-control border border-border px-3 py-2 text-sm ${nameTint}`}
      />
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
      {canWrite && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button onClick={save} disabled={!dirty}>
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
            confirmLabel={t('tables.deleteConfirm')}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={remove}
          >
            {t('tables.confirmDelete', { name })}
          </ConfirmationDialog>
        </div>
      )}
    </div>
  );
}
