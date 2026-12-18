import { t, type MessageKey } from '@/lib/i18n';

/** Download links for a run or suite run report. The server answers with a file, so a plain link works. */
export function ReportLinks({ kind, id }: { kind: 'runs' | 'suite-runs'; id: string }) {
  return (
    <p className="text-sm">
      <span className="text-muted">{t('rep.title')}: </span>
      {(['csv', 'xlsx', 'pdf', 'junit'] as const).map((f, i) => (
        <span key={f}>
          {i > 0 && ' · '}
          <a className="underline" href={`/api/v1/${kind}/${id}/report?format=${f}`} download>
            {t(`rep.${f}` as MessageKey)}
          </a>
        </span>
      ))}
    </p>
  );
}
