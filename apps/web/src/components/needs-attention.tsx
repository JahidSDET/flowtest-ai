'use client';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Dashboard } from '@flowtest/contracts';
import { Card } from '@/components/form';
import { RunNowButton } from '@/components/run-now';
import { t } from '@/lib/i18n';
import { timeAgo } from '@/lib/time';

/** Tests whose newest run failed: what broke, and a Rerun and an Edit button right there. */
export function NeedsAttention({ items }: { items: Dashboard['needsAttention'] }) {
  if (items.length === 0) {
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-card border border-border bg-surface px-4 py-3 text-sm text-muted"
      >
        <CheckCircle2 aria-hidden className="size-4 text-ok" /> {t('attn.none')}
      </p>
    );
  }
  return (
    <section aria-labelledby="attn" className="space-y-3">
      <h2 id="attn" className="flex items-center gap-2 font-semibold">
        <AlertTriangle aria-hidden className="size-4 text-bad" /> {t('attn.title')}
      </h2>
      <Card className="!p-0">
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.testId} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">
                  <Link
                    href={`/projects/${i.projectId}/reports/${i.runId}`}
                    className="hover:underline"
                  >
                    {i.testName}
                  </Link>
                  <span className="ml-2 text-xs font-normal text-muted">
                    {i.projectName} · {timeAgo(i.finishedAt)}
                  </span>
                </p>
                {i.failedStep && <p className="text-sm">{i.failedStep}</p>}
                {i.error && (
                  <p className="line-clamp-2 break-words font-mono text-xs text-bad">{i.error}</p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <RunNowButton testId={i.testId} projectId={i.projectId} label={t('attn.rerun')} />
                <Link
                  href={`/projects/${i.projectId}/tests/${i.testId}`}
                  className="inline-flex min-h-10 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
                >
                  {t('attn.edit')}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
