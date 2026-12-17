import Link from 'next/link';
import { Clock, Globe, Layers } from 'lucide-react';
import type { RunKind, RunStatus } from '@flowtest/contracts';
import { RunKindBadge, RunStatusBadge } from '@/components/run-status';
import { t } from '@/lib/i18n';

function formatDuration(ms: number | null): string {
  if (ms === null) return '–';
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** One run as a white card: what ran, where, how it went. Only fields the API really has. */
export function ExecutionCard({
  href,
  testName,
  projectName,
  environment,
  browser,
  kind,
  status,
  when,
  durationMs,
}: {
  href: string;
  testName: string;
  projectName: string;
  environment: string | null;
  browser: string;
  kind: RunKind;
  status: RunStatus;
  when: string;
  durationMs: number | null;
}) {
  return (
    <Link
      href={href}
      className="block min-w-0 rounded-card border border-border bg-surface p-4 shadow-card transition hover:-translate-y-0.5 hover:shadow-pop motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-2 break-words font-medium">{testName}</p>
          <p className="truncate text-sm text-muted">{projectName}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <RunStatusBadge status={status} />
          <RunKindBadge kind={kind} />
        </div>
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <div className="flex items-center gap-1">
          <dt className="sr-only">{t('exec.environment')}</dt>
          <Layers aria-hidden className="size-3.5" />
          <dd>{environment ?? t('exec.noEnvironment')}</dd>
        </div>
        {kind !== 'API' && (
          <div className="flex items-center gap-1">
            <dt className="sr-only">{t('exec.browser')}</dt>
            <Globe aria-hidden className="size-3.5" />
            <dd className="capitalize">{browser}</dd>
          </div>
        )}
        <div className="flex items-center gap-1">
          <dt className="sr-only">{t('exec.duration')}</dt>
          <Clock aria-hidden className="size-3.5" />
          <dd>{formatDuration(durationMs)}</dd>
        </div>
        <div className="ml-auto">
          <dt className="sr-only">{t('exec.when')}</dt>
          <dd>{when}</dd>
        </div>
      </dl>
    </Link>
  );
}
