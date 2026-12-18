'use client';
import { useState } from 'react';
import { JsonViewer, type ValueCheck } from '@/components/json-viewer';
import { t } from '@/lib/i18n';

export type ResponseRecord = {
  request?: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string | undefined;
  };
  response?:
    | {
        status: number;
        statusText: string;
        headers: Record<string, string>;
        body: string;
        truncated: boolean;
      }
    | undefined;
  durationMs: number;
};

const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

export const statusTone = (s: number) =>
  s < 300
    ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
    : s < 400
      ? 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200'
      : s < 500
        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
        : 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200';

/** The answer to a request: status, time and size on top, then the body or the headers. */
export function ResponsePanel({
  record,
  error,
  onCheck,
}: {
  record: ResponseRecord | null | undefined;
  error?: string | null | undefined;
  onCheck?: ((c: ValueCheck) => void) | undefined;
}) {
  const [tab, setTab] = useState<'body' | 'headers'>('body');
  const res = record?.response;
  if (!res)
    return (
      <div className="space-y-2 text-sm">
        {error && (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        {!error && <p className="text-muted">{t('apiw.noResponse')}</p>}
      </div>
    );
  const headers = Object.entries(res.headers);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className={`rounded px-2 py-0.5 font-medium ${statusTone(res.status)}`}>
          {res.status} {res.statusText}
        </span>
        <span className="text-muted">
          {t('resp.time')}: {Math.round(record.durationMs)} ms
        </span>
        <span className="text-muted">
          {t('resp.size')}: {size(new TextEncoder().encode(res.body).length)}
          {res.truncated ? '+' : ''}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div role="tablist" className="flex gap-1 border-b border-border text-sm">
        {(['body', 'headers'] as const).map((id) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-3 py-1.5 ${tab === id ? 'border-primary font-medium' : 'border-transparent text-muted'}`}
          >
            {id === 'body' ? t('resp.body') : t('resp.headers', { n: String(headers.length) })}
          </button>
        ))}
      </div>
      {tab === 'body' ? (
        <JsonViewer text={res.body} truncated={res.truncated} onCheck={onCheck} />
      ) : (
        <table className="w-full text-xs">
          <tbody>
            {headers.map(([k, v]) => (
              <tr key={k} className="border-b border-border align-top">
                <th scope="row" className="w-1/3 break-all py-1 pr-2 text-left font-medium">
                  {k}
                </th>
                <td className="break-all py-1 font-mono">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
