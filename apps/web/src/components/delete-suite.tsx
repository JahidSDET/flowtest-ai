'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Delete a suite after a warning. Its test cases are kept and move up one level. */
export function DeleteSuiteButton({
  projectId,
  suite,
  onDeleted,
}: {
  projectId: string;
  suite: { id: string; name: string };
  onDeleted?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  async function remove() {
    setOpen(false);
    setError(undefined);
    const res = await api.DELETE('/api/v1/suites/{suiteId}', {
      params: { path: { suiteId: suite.id } },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('lib.suiteDeleted'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
    ]);
    onDeleted?.();
  }
  return (
    <>
      <ErrorNote>{error}</ErrorNote>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        {t('lib.deleteSuite')}
      </Button>
      <ConfirmationDialog
        open={open}
        danger
        title={t('lib.deleteSuiteTitle', { name: suite.name })}
        confirmLabel={t('lib.deleteSuiteConfirm')}
        onCancel={() => setOpen(false)}
        onConfirm={remove}
      >
        {t('lib.deleteSuiteWarning')}
      </ConfirmationDialog>
    </>
  );
}
