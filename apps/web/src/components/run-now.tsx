'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Play } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';
import { useToast } from '@/components/ui/toast';
import { IconButton } from '@/components/ui/icon-button';

/**
 * Starts one run of a test with the project's defaults and opens it. Used for the big Run button on a
 * test row and the Rerun buttons on the dashboard and on a failed run.
 */
export function RunNowButton({
  testId,
  projectId,
  label,
  name,
  variant = 'primary',
}: {
  testId: string;
  projectId: string;
  label?: string;
  /** The test's name, so a screen reader hears which test the button runs. */
  name?: string;
  variant?: 'primary' | 'plain' | 'icon';
}) {
  const canRun = useCan('runs.start');
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!canRun) return null;
  async function start() {
    setBusy(true);
    const res = await api.POST('/api/v1/tests/{testId}/runs', {
      params: { path: { testId } },
      body: {},
    });
    setBusy(false);
    if (!res.data) return void toast.error(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['runs', testId] });
    await qc.invalidateQueries({ queryKey: ['dashboard'] });
    router.push(`/projects/${projectId}/runs/${res.data.id}`);
  }
  if (variant === 'icon') {
    const text = name ? `${label ?? t('run.now')}: ${name}` : (label ?? t('run.now'));
    return (
      <IconButton label={text} onClick={start} disabled={busy}>
        <Play aria-hidden className="size-4" />
      </IconButton>
    );
  }
  return (
    <button
      type="button"
      onClick={start}
      disabled={busy}
      aria-label={name ? `${label ?? t('run.now')}: ${name}` : undefined}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-control px-3 text-sm font-medium disabled:opacity-60 ${
        variant === 'primary'
          ? 'bg-primary text-primary-contrast hover:brightness-90'
          : 'border border-border bg-surface hover:bg-soft'
      }`}
    >
      <Play aria-hidden className="size-4" />
      {busy ? t('run.starting') : (label ?? t('run.now'))}
    </button>
  );
}
