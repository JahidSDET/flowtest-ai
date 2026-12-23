import { t } from '@/lib/i18n';

type Headers = Record<string, string>;
type Record_ = {
  request: { method: string; url: string; headers: Headers; body?: string | undefined };
  response?:
    | {
        status: number;
        statusText: string;
        headers: Headers;
        body: string;
        truncated: boolean;
        sizeBytes?: number | undefined;
        bodyOmitted?: boolean | undefined;
      }
    | undefined;
  durationMs: number;
  saved?: { variable: string; value: string }[] | undefined;
};

/** 1234 → "1.2 KB". */
export const formatBytes = (n: number) =>
  n < 1024
    ? `${String(n)} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

const headerLines = (h: Headers) =>
  Object.entries(h)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

/** What an API step sent and received. Secrets were hidden by the worker before saving. */
export function ApiExchange({ record }: { record: Record_ }) {
  return (
    <details className="mt-2 rounded border border-border p-2 text-xs">
      <summary className="cursor-pointer font-medium">{t('api.response')}</summary>
      <p className="mt-2 font-medium">
        {t('api.sent')}: {record.request.method} {record.request.url}
      </p>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap">
        {[headerLines(record.request.headers), record.request.body].filter(Boolean).join('\n\n')}
      </pre>
      {record.response && (
        <>
          <p className="mt-2 font-medium">
            {t('api.received')}: {record.response.status} {record.response.statusText} ·{' '}
            {Math.round(record.durationMs)} ms
            {record.response.sizeBytes !== undefined &&
              ` · ${formatBytes(record.response.sizeBytes)}`}
          </p>
          {record.response.bodyOmitted && <p className="text-muted">{t('api.bodyOmitted')}</p>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap">
            {[headerLines(record.response.headers), record.response.body]
              .filter(Boolean)
              .join('\n\n')}
            {record.response.truncated ? `\n… ${t('api.truncated')}` : ''}
          </pre>
        </>
      )}
      {record.saved && record.saved.length > 0 && (
        <>
          <p className="mt-2 font-medium">{t('api.keptValues')}</p>
          <ul className="font-mono">
            {record.saved.map((s) => (
              <li key={s.variable}>
                {'{{'}
                {s.variable}
                {'}}'} = {s.value}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
