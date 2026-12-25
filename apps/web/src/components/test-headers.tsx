'use client';
import { Button } from '@/components/form';
import { t } from '@/lib/i18n';

export type TestHeaderRow = {
  name: string;
  action: 'set' | 'remove';
  value: string;
  enabled: boolean;
};

const inputClass =
  'rounded-control border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted';

/** Headers for this one test, on top of its environment's. A header with the same name replaces the environment's. */
export function TestHeaders({
  rows,
  onChange,
  editable,
}: {
  rows: TestHeaderRow[];
  onChange: (rows: TestHeaderRow[]) => void;
  editable: boolean;
}) {
  const change = (i: number, patch: Partial<TestHeaderRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <details className="rounded-md border border-border p-3 text-sm" open={rows.length > 0}>
      <summary className="cursor-pointer font-medium">
        {t('thdr.title')}
        {rows.length > 0 && ` (${String(rows.length)})`}
      </summary>
      <p className="mt-1 text-xs text-muted">{t('thdr.intro')}</p>
      <ul className="mt-2 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              aria-label={t('hdr.enabled')}
              checked={r.enabled}
              disabled={!editable}
              onChange={(e) => change(i, { enabled: e.target.checked })}
            />
            <select
              aria-label={t('hdr.action')}
              className={inputClass}
              value={r.action}
              disabled={!editable}
              onChange={(e) => change(i, { action: e.target.value as TestHeaderRow['action'] })}
            >
              <option value="set">{t('hdr.set')}</option>
              <option value="remove">{t('hdr.remove')}</option>
            </select>
            <input
              aria-label={t('hdr.name')}
              className={`${inputClass} w-48`}
              placeholder={t('hdr.namePlaceholder')}
              value={r.name}
              disabled={!editable}
              onChange={(e) => change(i, { name: e.target.value })}
            />
            {r.action === 'set' && (
              <input
                aria-label={t('hdr.value')}
                className={`${inputClass} w-64 flex-1`}
                placeholder={t('thdr.valuePlaceholder')}
                value={r.value}
                disabled={!editable}
                onChange={(e) => change(i, { value: e.target.value })}
              />
            )}
            {editable && (
              <Button
                variant="ghostDanger"
                aria-label={t('hdr.delete')}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
              >
                {t('common.delete')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <Button
          variant="secondary"
          className="mt-2"
          onClick={() => onChange([...rows, { name: '', action: 'set', value: '', enabled: true }])}
        >
          {t('hdr.add')}
        </Button>
      )}
    </details>
  );
}
