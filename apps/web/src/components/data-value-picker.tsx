'use client';
import { useState } from 'react';
import { Button } from '@/components/form';
import { t } from '@/lib/i18n';

const COLUMN = /^[A-Za-z][A-Za-z0-9_]*$/;
const NEW = '__new__';
const selectClass = 'rounded-md border border-border bg-surface px-2 py-1 text-sm';

/** A column name that is valid and not taken yet, based on a hint such as the field's label. */
export function suggestColumn(hint: string | undefined, taken: string[]): string {
  const base =
    (hint ?? '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^[0-9_]+/, '')
      .replace(/_+$/, '')
      .toLowerCase()
      .slice(0, 40) || 'value';
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}_${n}`;
  return name;
}

/**
 * Lets a step's typed or selected value come from a data table column instead.
 * The value becomes `{{column}}`; "Use a fixed value" puts the typed text back.
 */
export function DataValuePicker({
  value,
  onChange,
  columns,
  hasTable,
  hint,
  disabled,
  onCreateColumn,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Columns of the data table chosen for this test. */
  columns: string[];
  hasTable: boolean;
  /** Helps name a new column, e.g. the element's description. */
  hint?: string;
  disabled?: boolean;
  /** Adds a column holding `sample` in the first row. Returns an error message, or nothing when it worked. */
  onCreateColumn?: (name: string, sample: string) => Promise<string | undefined>;
}) {
  const [naming, setNaming] = useState<string>();
  const [error, setError] = useState<string>();
  const linked = /^\{\{([A-Za-z][A-Za-z0-9_]*)\}\}$/.exec(value)?.[1];
  if (disabled) return null;

  if (linked && columns.includes(linked)) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium">
          {t('data.linked', { name: linked })}
        </span>
        <Button variant="secondary" onClick={() => onChange('')}>
          {t('data.useFixed')}
        </Button>
      </p>
    );
  }

  if (!hasTable) return <p className="text-xs text-muted">{t('data.pickTableFirst')}</p>;

  if (naming !== undefined) {
    const name = naming.trim();
    const bad = !COLUMN.test(name)
      ? t('data.badName')
      : columns.includes(name)
        ? t('data.nameTaken')
        : undefined;
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label={t('data.newColumnName')}
            className={`${selectClass} w-48`}
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
          />
          <Button
            disabled={!!bad}
            onClick={async () => {
              const failed = await onCreateColumn?.(name, value);
              if (failed) return setError(failed);
              setError(undefined);
              setNaming(undefined);
              onChange(`{{${name}}}`);
            }}
          >
            {t('data.createColumn')}
          </Button>
          <Button variant="secondary" onClick={() => setNaming(undefined)}>
            {t('common.cancel')}
          </Button>
        </div>
        <p className="text-xs text-muted">{bad ?? error ?? t('data.createHint')}</p>
      </div>
    );
  }

  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">{t('data.use')}</span>
      <select
        className={selectClass}
        value=""
        onChange={(e) => {
          if (e.target.value === NEW) setNaming(suggestColumn(hint, columns));
          else if (e.target.value) onChange(`{{${e.target.value}}}`);
        }}
      >
        <option value="">{t('data.choose')}</option>
        {columns.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        {onCreateColumn && <option value={NEW}>{t('data.newColumn')}</option>}
      </select>
    </label>
  );
}
