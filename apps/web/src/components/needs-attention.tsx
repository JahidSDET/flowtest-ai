'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Dashboard } from '@flowtest/contracts';
import { Card, buttonClass } from '@/components/form';
import { RunNowButton } from '@/components/run-now';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';
import { useToast } from '@/components/ui/toast';
import { timeAgo } from '@/lib/time';

/** Tests whose newest run failed: what broke, and a Rerun and an Edit button right there. */
export function NeedsAttention({ items }: { items: Dashboard['needsAttention'] }) {
  const canRun = useCan('runs.start');
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  /** Hides one test (or all) until it fails again; the runs stay in the history. */
  async function dismiss(testId?: string) {
    setBusy(true);
    const res = await api.POST('/api/v1/dashboard/attention/dismiss', { body: { testId } });
    setBusy(false);
    if (!res.data) return void toast.error(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['dashboard'] });
    toast.success(t(testId ? 'attn.dismissed' : 'attn.dismissedAll'));
  }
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
      <div className="flex items-center justify-between gap-3">
        <h2 id="attn" className="flex items-center gap-2 font-semibold">
          <AlertTriangle aria-hidden className="size-4 text-bad" /> {t('attn.title')}
        </h2>
        {canRun && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void dismiss()}
            className={buttonClass('secondary')}
          >
            {t('attn.dismissAll')}
          </button>
        )}
      </div>
      <Card className="!p-0">
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.testId} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-[1_1_16rem] space-y-1">
                <p className="break-words font-medium">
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
              <div className="flex shrink-0 flex-wrap gap-2">
                <RunNowButton testId={i.testId} projectId={i.projectId} label={t('attn.rerun')} />
                <Link
                  href={`/projects/${i.projectId}/tests/${i.testId}`}
                  className={buttonClass('secondary')}
                >
                  {t('attn.edit')}
                </Link>
                {canRun && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void dismiss(i.testId)}
                    aria-label={`${t('attn.dismiss')}: ${i.testName}`}
                    className={buttonClass('secondary')}
                  >
                    {t('attn.dismiss')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
