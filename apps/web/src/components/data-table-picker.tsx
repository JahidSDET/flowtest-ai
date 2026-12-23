'use client';
import Link from 'next/link';
import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { pickRows, type DataRows } from '@flowtest/test-format';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useDataTables } from '@/lib/library';
import { errorMessage } from '@/lib/session';

const selectClass = 'rounded-control border border-border bg-surface px-3 py-2 text-sm';

export type TableLink = { dataTableId: string; dataRows?: DataRows };

/** The link as a test stores it: nothing at all without a table, and no row choice for "all rows". */
export function linkOf(definition: { dataTableId?: string; dataRows?: DataRows }): TableLink {
  return {
    dataTableId: definition.dataTableId ?? '',
    ...(definition.dataTableId && definition.dataRows && { dataRows: definition.dataRows }),
  };
}
export function linkFields(link: TableLink): Partial<TableLink> {
  if (!link.dataTableId) return {};
  return { dataTableId: link.dataTableId, ...(link.dataRows && { dataRows: link.dataRows }) };
}

/** The dropdown with every data table of the project, for making a test and for editing one. */
export function DataTableSelect({
  projectId,
  label,
  noneLabel,
  value,
  onChange,
  disabled,
  className = '',
}: {
  projectId: string;
  label: string;
  noneLabel: string;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const tables = useDataTables(projectId);
  // A table that was deleted anyway stays visible here, so the person sees why the test fails.
  const missing = !!value && !!tables.data && !tables.data.some((x) => x.id === value);
  return (
    <label className={`block text-sm font-medium ${className}`}>
      {label}
      <select
        className={`${selectClass} mt-1 block w-full`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{noneLabel}</option>
        {missing && <option value={value}>{t('link.deletedOption')}</option>}
        {(tables.data ?? []).map((x) => (
          <option key={x.id} value={x.id}>
            {x.name} ({t('tables.rowCount', { n: String(x.rowCount) })})
          </option>
        ))}
      </select>
    </label>
  );
}

/** How a test is linked to a data table: which table, and which of its rows. */
export function DataTablePicker({
  projectId,
  label,
  noneLabel,
  hint,
  link,
  onChange,
  disabled,
}: {
  projectId: string;
  label: string;
  noneLabel: string;
  hint: string;
  link: TableLink;
  onChange: (link: TableLink) => void;
  disabled?: boolean;
}) {
  const listId = useId();
  const tables = useDataTables(projectId);
  const { dataTableId, dataRows } = link;
  const known = tables.data?.find((x) => x.id === dataTableId);
  const table = useQuery({
    queryKey: ['data-table', dataTableId],
    enabled: !!known,
    queryFn: async () => {
      const res = await api.GET('/api/v1/data-tables/{dataTableId}', {
        params: { path: { dataTableId } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
  }).data;
  const columns = known?.columns ?? [];
  const setRows = (rows?: DataRows) => onChange({ dataTableId, ...(rows && { dataRows: rows }) });
  const picked = table ? pickRows(table.rows, dataRows) : undefined;
  const columnGone = dataRows?.kind === 'match' && !!known && !columns.includes(dataRows.column);
  const values =
    table && dataRows?.kind === 'match'
      ? [...new Set(table.rows.map((r) => (r[dataRows.column] ?? '').trim()))]
          .filter(Boolean)
          .slice(0, 200)
      : [];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <DataTableSelect
          projectId={projectId}
          label={label}
          noneLabel={noneLabel}
          value={dataTableId}
          disabled={disabled}
          // Another table has other columns, so the row choice starts again.
          onChange={(id) => onChange({ dataTableId: id })}
          className="w-full sm:w-72"
        />
        {known && (
          <label className="block w-full text-sm font-medium sm:w-56">
            {t('link.rows')}
            <select
              className={`${selectClass} mt-1 block w-full`}
              value={dataRows?.kind ?? 'all'}
              disabled={disabled}
              onChange={(e) =>
                setRows(
                  e.target.value === 'number'
                    ? { kind: 'number', number: 1 }
                    : e.target.value === 'match'
                      ? { kind: 'match', column: columns[0] ?? '', value: '' }
                      : undefined,
                )
              }
            >
              <option value="all">{t('link.rowsAll')}</option>
              <option value="match">{t('link.rowsMatch')}</option>
              <option value="number">{t('link.rowsNumber')}</option>
            </select>
          </label>
        )}
        {known && dataRows?.kind === 'number' && (
          <label className="block text-sm font-medium">
            {t('link.rowNumber')}
            <input
              type="number"
              min={1}
              max={1000}
              value={dataRows.number}
              readOnly={disabled}
              onChange={(e) =>
                setRows({
                  kind: 'number',
                  number: Math.min(1000, Math.max(1, Math.trunc(Number(e.target.value)) || 1)),
                })
              }
              className="mt-1 block w-28 rounded-control border border-border bg-surface px-3 py-2 text-sm"
            />
          </label>
        )}
        {known && dataRows?.kind === 'match' && (
          <>
            <label className="block text-sm font-medium">
              {t('link.column')}
              <select
                className={`${selectClass} mt-1 block`}
                value={dataRows.column}
                disabled={disabled}
                onChange={(e) => setRows({ kind: 'match', column: e.target.value, value: '' })}
              >
                {columnGone && <option value={dataRows.column}>{dataRows.column}</option>}
                {columns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              {t('link.value')}
              <input
                list={listId}
                value={dataRows.value}
                maxLength={1000}
                readOnly={disabled}
                placeholder={t('link.valuePlaceholder')}
                onChange={(e) => setRows({ ...dataRows, value: e.target.value })}
                className="mt-1 block w-48 rounded-control border border-border bg-surface px-3 py-2 text-sm"
              />
              <datalist id={listId}>
                {values.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </label>
          </>
        )}
      </div>
      {dataTableId && tables.data && !known && (
        <p role="status" className="text-sm text-red-700 dark:text-red-400">
          {t('link.deleted')}
        </p>
      )}
      {columnGone && (
        <p role="status" className="text-sm text-red-700 dark:text-red-400">
          {t('link.columnGone', { name: dataRows.column })}
        </p>
      )}
      {known && picked && !columnGone && (
        <p
          role="status"
          className={`text-sm ${picked.length === 0 ? 'text-red-700 dark:text-red-400' : 'text-muted'}`}
        >
          {picked.length === 0
            ? t(dataRows ? 'link.noMatch' : 'link.empty')
            : picked.length === 1
              ? t('link.runsOnce', { row: String(picked[0]!.number) })
              : t('link.runsMany', { n: String(picked.length) })}{' '}
          <Link href={`/projects/${projectId}/data-tables/${dataTableId}`} className="underline">
            {t('link.open')}
          </Link>
        </p>
      )}
      <p className="text-xs text-muted">{hint}</p>
    </div>
  );
}
