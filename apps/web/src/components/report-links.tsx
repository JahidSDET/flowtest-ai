import { t, type MessageKey } from '@/lib/i18n';

/** Download links for a run or suite run report. The server answers with a file, so a plain link works. */
export function ReportLinks({ kind, id }: { kind: 'runs' | 'suite-runs'; id: string }) {
  return (
    <p className="text-sm">
      <span className="text-muted">{t('rep.title')}: </span>
      {(['html', 'pdf', 'xlsx', 'csv', 'junit'] as const).map((f, i) => (
        <span key={f}>
          {i > 0 && ' · '}
          <a className="underline" href={`/api/v1/${kind}/${id}/report?format=${f}`} download>
            {t(`rep.${f}` as MessageKey)}
          </a>
        </span>
      ))}
      {' · '}
      <a
        className="underline"
        href={`/api/v1/${kind}/${id}/report?format=html&view=1`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('rep.view')}
      </a>
    </p>
  );
}
