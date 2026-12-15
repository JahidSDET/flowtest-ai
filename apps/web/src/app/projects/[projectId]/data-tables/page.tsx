'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useDataTables, useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Row = Record<string, string>;
const cellClass = 'w-full min-w-28 rounded border border-border bg-surface px-2 py-1 text-sm';

export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const tables = useDataTables(projectId);
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [newName, setNewName] = useState('');
  const [newColumns, setNewColumns] = useState('');

  const refresh = () => qc.invalidateQueries({ queryKey: ['data-tables', projectId] });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const columns = newColumns
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    const res = await api.POST('/api/v1/projects/{projectId}/data-tables', {
      params: { path: { projectId } },
      body: { name: newName, columns, rows: [] },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setNewName('');
    setNewColumns('');
    setSelected(res.data.id);
    await refresh();
  }

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t('tables.title')}</h2>
      <p className="max-w-3xl text-sm text-muted">{t('tables.intro')}</p>
      {!canWrite && <p className="text-sm text-muted">{t('tables.readOnly')}</p>}
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <div className="space-y-4">
          <Card>
            {tables.data?.length === 0 && <p className="text-sm text-muted">{t('tables.empty')}</p>}
            <ul className="space-y-1">
              {tables.data?.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    aria-current={selected === x.id ? 'true' : undefined}
                    onClick={() => {
                      setSelected(x.id);
                      setNote(undefined);
                      setError(undefined);
                    }}
                    className={`flex w-full justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-background ${selected === x.id ? 'bg-background font-medium' : ''}`}
                  >
                    <span>{x.name}</span>
                    <span className="text-muted">
                      {t('tables.rowCount', { n: String(x.rowCount) })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {canWrite && (
            <Card>
              <h3 className="mb-3 font-medium">{t('tables.new')}</h3>
              <form onSubmit={create} className="space-y-3">
                <Field
                  label={t('tables.name')}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  required
                />
                <Field
                  label={t('tables.columns')}
                  hint={t('tables.columnsHint')}
                  value={newColumns}
                  onChange={(e) => setNewColumns(e.target.value)}
                  required
                />
                <Button type="submit">{t('tables.create')}</Button>
              </form>
            </Card>
          )}
        </div>
        <Card>
          {selected ? (
            <TableEditor
              key={selected}
              id={selected}
              canWrite={canWrite}
              onError={setError}
              onNote={setNote}
              onChanged={refresh}
              onDeleted={() => setSelected(undefined)}
            />
          ) : (
            <p className="text-sm text-muted">{t('tables.pick')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function TableEditor({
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
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [newColumn, setNewColumn] = useState('');
  const [dirty, setDirty] = useState(false);
  const data = table.data;
  useEffect(() => {
    if (!data) return;
    setName(data.name);
    setColumns(data.columns);
    setRows(data.rows);
    setDirty(false);
  }, [data]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    onNote(undefined);
  };

  async function save() {
    onError(undefined);
    const res = await api.PATCH('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
      body: { name, columns, rows },
    });
    if (!res.data) return onError(errorMessage(res.error));
    onNote(t('tables.saved'));
    await Promise.all([table.refetch(), onChanged()]);
  }
  async function remove() {
    if (!confirm(t('tables.confirmDelete', { name }))) return;
    const res = await api.DELETE('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId: id } },
    });
    if (res.error) return onError(errorMessage(res.error));
    await onChanged();
    onDeleted();
  }

  if (table.isError)
    return <p className="text-sm text-red-700">{(table.error as Error).message}</p>;
  if (!data) return <p className="text-muted">{t('common.loading')}</p>;

  return (
    <div className="space-y-4">
      <Field
        label={t('tables.name')}
        value={name}
        onChange={(e) => edit(() => setName(e.target.value))}
        readOnly={!canWrite}
      />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {columns.map((c, ci) => (
                <th key={ci} className="p-1 text-left align-bottom">
                  <div className="flex items-center gap-1">
                    <input
                      aria-label={t('tables.columns')}
                      className={`${cellClass} font-medium`}
                      value={c}
                      readOnly={!canWrite}
                      onChange={(e) =>
                        edit(() => {
                          const next = e.target.value;
                          setColumns(columns.map((x, i) => (i === ci ? next : x)));
                          setRows(rows.map((r) => renameKey(r, c, next)));
                        })
                      }
                    />
                    {canWrite && (
                      <Button
                        variant="danger"
                        aria-label={t('tables.removeColumn', { name: c })}
                        disabled={columns.length === 1}
                        onClick={() =>
                          edit(() => {
                            setColumns(columns.filter((_, i) => i !== ci));
                            setRows(rows.map((r) => dropKey(r, c)));
                          })
                        }
                      >
                        ×
                      </Button>
                    )}
                  </div>
                </th>
              ))}
              {canWrite && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {columns.map((c, ci) => (
                  <td key={ci} className="p-1">
                    <input
                      aria-label={t('tables.cell', { column: c, n: String(ri + 1) })}
                      className={cellClass}
                      value={r[c] ?? ''}
                      readOnly={!canWrite}
                      onChange={(e) =>
                        edit(() =>
                          setRows(
                            rows.map((x, i) => (i === ri ? { ...x, [c]: e.target.value } : x)),
                          ),
                        )
                      }
                    />
                  </td>
                ))}
                {canWrite && (
                  <td className="p-1">
                    <Button
                      variant="danger"
                      aria-label={t('tables.removeRow', { n: String(ri + 1) })}
                      onClick={() => edit(() => setRows(rows.filter((_, i) => i !== ri)))}
                    >
                      ×
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="mt-2 text-sm text-muted">{t('tables.noRows')}</p>}
      </div>
      {canWrite && (
        <div className="flex flex-wrap items-end gap-3">
          <Button
            variant="plain"
            onClick={() =>
              edit(() => setRows([...rows, Object.fromEntries(columns.map((c) => [c, '']))]))
            }
          >
            {t('tables.addRow')}
          </Button>
          <div className="flex items-end gap-2">
            <Field
              label={t('tables.newColumnName')}
              value={newColumn}
              onChange={(e) => setNewColumn(e.target.value)}
            />
            <Button
              variant="plain"
              disabled={!newColumn.trim()}
              onClick={() =>
                edit(() => {
                  const c = newColumn.trim();
                  setColumns([...columns, c]);
                  setRows(rows.map((r) => ({ ...r, [c]: '' })));
                  setNewColumn('');
                })
              }
            >
              {t('tables.addColumn')}
            </Button>
          </div>
        </div>
      )}
      {canWrite && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button onClick={save} disabled={!dirty}>
            {t('tables.save')}
          </Button>
          {dirty && <span className="text-sm text-muted">{t('tables.unsaved')}</span>}
          <Button variant="danger" onClick={remove}>
            {t('tables.delete')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Renames one key of a row without changing the order of the others. */
function renameKey(row: Row, from: string, to: string): Row {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k === from ? to : k, v]));
}
function dropKey(row: Row, key: string): Row {
  return Object.fromEntries(Object.entries(row).filter(([k]) => k !== key));
}
