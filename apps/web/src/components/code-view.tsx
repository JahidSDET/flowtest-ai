'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, ErrorNote } from '@/components/form';
import { downloadZip } from '@/lib/export';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useEnvironments } from '@/lib/library';
import { errorMessage } from '@/lib/session';

const TOKEN =
  /(\/\/.*$)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|\b(import|from|export|const|let|async|await|function|for|of|return|type|new|if)\b/g;

/** A small TypeScript highlighter: comments, strings and keywords. Output is plain React nodes, never HTML. */
export function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const cls = m[1]
      ? 'text-muted italic'
      : m[2]
        ? 'text-green-700 dark:text-green-400'
        : 'text-blue-700 dark:text-blue-400';
    out.push(
      <span key={m.index} className={cls}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

type Target = { kind: 'test' | 'suite'; id: string };
const base = (x: Target) =>
  x.kind === 'test' ? `/api/v1/tests/${x.id}` : `/api/v1/suites/${x.id}`;

/** Read-only view of the Playwright project FlowTest builds from saved steps, with a zip download. */
export default function CodeView({
  target,
  projectId,
  unsaved,
}: {
  target: Target;
  projectId: string;
  unsaved?: boolean;
}) {
  const envs = useEnvironments(projectId).data ?? [];
  const [environmentId, setEnvironmentId] = useState('');
  const [file, setFile] = useState<string>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const body = environmentId ? { environmentId } : {};

  const preview = useQuery({
    queryKey: ['export-preview', target.kind, target.id, environmentId],
    queryFn: async () => {
      const res =
        target.kind === 'test'
          ? await api.POST('/api/v1/tests/{testId}/export/preview', {
              params: { path: { testId: target.id } },
              body,
            })
          : await api.POST('/api/v1/suites/{suiteId}/export/preview', {
              params: { path: { suiteId: target.id } },
              body,
            });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });

  const files = preview.data?.files ?? [];
  // Show the test itself first; the supporting files follow.
  const ordered = [...files].sort(
    (a, b) => Number(!a.path.startsWith('tests/')) - Number(!b.path.startsWith('tests/')),
  );
  const current = ordered.find((f) => f.path === file) ?? ordered[0];

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('code.intro')}</p>
      {unsaved && <p className="text-sm text-muted">{t('code.unsaved')}</p>}
      <ErrorNote>
        {error ?? (preview.isError ? (preview.error as Error).message : undefined)}
      </ErrorNote>
      <div className="flex flex-wrap items-end gap-3">
        {envs.length > 0 && (
          <label className="block text-sm font-medium">
            {t('code.environment')}
            <select
              className="mt-1 block rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={environmentId}
              onChange={(e) => setEnvironmentId(e.target.value)}
            >
              <option value="">{t('code.defaultEnvironment')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          disabled={!preview.data}
          onClick={async () => {
            setError(await downloadZip(`${base(target)}/export`, body));
          }}
        >
          {t('code.download')}
        </Button>
      </div>
      {preview.isLoading && <LoadingSkeleton label={t('code.loading')} rows={2} />}
      {(preview.data?.warnings.length ?? 0) > 0 && (
        <div className="rounded-md border border-border bg-background p-3 text-sm">
          <h4 className="font-medium">{t('code.warnings')}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {preview.data!.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {current && (
        <div className="grid gap-3 md:grid-cols-[14rem_1fr]">
          <nav aria-label={t('code.filesLabel')}>
            <h4 className="mb-1 text-sm font-medium">{t('code.files')}</h4>
            <ul className="space-y-0.5 text-sm">
              {ordered.map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    aria-current={f.path === current.path ? 'true' : undefined}
                    onClick={() => setFile(f.path)}
                    className={`w-full break-all rounded px-2 py-1 text-left hover:bg-background ${f.path === current.path ? 'bg-background font-medium' : ''}`}
                  >
                    {f.path}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <code className="text-sm">{current.path}</code>
              <Button
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard.writeText(current.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? t('code.copied') : t('code.copyFile')}
              </Button>
            </div>
            <pre
              tabIndex={0}
              aria-label={current.path}
              className="max-h-[32rem] overflow-auto rounded-md border border-border bg-background p-3 text-xs leading-5"
            >
              <code>
                {current.content.split('\n').map((line, i) => (
                  <div key={i}>
                    {current.path.endsWith('.ts') ? highlight(line) : line}
                    {'\n'}
                  </div>
                ))}
              </code>
            </pre>
          </div>
        </div>
      )}
      <p className="text-xs text-muted">{t('code.howToRun')}</p>
    </div>
  );
}
