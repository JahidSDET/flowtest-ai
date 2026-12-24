'use client';
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Trash can in the corner of a (relative) suite run card. Deletes the suite run with its test runs after a warning. */
export function DeleteSuiteRunButton({
  projectId,
  suiteRun,
  disabled,
}: {
  projectId: string;
  suiteRun: { id: string; name: string };
  /** True while the suite run is still going. */
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  async function remove() {
    setOpen(false);
    setError(undefined);
    const res = await api.DELETE('/api/v1/suite-runs/{suiteRunId}', {
      params: { path: { suiteRunId: suiteRun.id } },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('runs.suiteRunDeleted'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suite-runs', projectId] }),
      qc.invalidateQueries({ queryKey: ['project-report', projectId] }),
      qc.invalidateQueries({ queryKey: ['runs', projectId] }),
    ]);
  }
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={t('runs.deleteSuiteRunNamed', { name: suiteRun.name })}
        title={disabled ? t('runs.deleteSuiteRunBusy') : t('runs.deleteSuiteRun')}
        onClick={() => setOpen(true)}
        className="absolute right-2 top-2 inline-flex size-8 items-center justify-center rounded-control bg-bad-soft text-bad transition hover:brightness-95 disabled:opacity-40"
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
      <ErrorNote>{error}</ErrorNote>
      <ConfirmationDialog
        open={open}
        danger
        title={t('runs.deleteSuiteRunTitle', { name: suiteRun.name })}
        confirmLabel={t('runs.deleteSuiteRunConfirm')}
        onCancel={() => setOpen(false)}
        onConfirm={remove}
      >
        {t('runs.deleteSuiteRunWarning')}
      </ConfirmationDialog>
    </>
  );
}
