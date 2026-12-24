import { t, type MessageKey } from '@/lib/i18n';

/** Download buttons for a run or suite run report. The server answers with a file, so a plain link works. */
export function ReportLinks({ kind, id }: { kind: 'runs' | 'suite-runs'; id: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">{t('rep.title')}:</span>
      {(['html', 'pdf', 'xlsx', 'csv', 'junit'] as const).map((f) => (
        <a
          key={f}
          className="ft-btn-soft inline-flex items-center rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          href={`/api/v1/${kind}/${id}/report?format=${f}`}
          download
        >
          {t(`rep.${f}` as MessageKey)}
        </a>
      ))}
    </div>
  );
}
