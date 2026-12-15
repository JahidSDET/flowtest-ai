import { t } from '@/lib/i18n';

type Headers = Record<string, string>;
type Record_ = {
  request: { method: string; url: string; headers: Headers; body?: string | undefined };
  response?:
    | { status: number; statusText: string; headers: Headers; body: string; truncated: boolean }
    | undefined;
  durationMs: number;
};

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
          </p>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap">
            {[headerLines(record.response.headers), record.response.body]
              .filter(Boolean)
              .join('\n\n')}
            {record.response.truncated ? `\n… ${t('api.truncated')}` : ''}
          </pre>
        </>
      )}
    </details>
  );
}
