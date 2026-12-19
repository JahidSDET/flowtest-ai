'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Asks before deleting one test case, then refreshes every list that shows it. */
export function DeleteTestDialog({
  projectId,
  target,
  onClose,
}: {
  projectId: string;
  target?: { id: string; name: string };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  async function remove() {
    // A double click must not send the delete twice.
    if (!target || busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      await send(target);
    } finally {
      busy.current = false;
      setSending(false);
    }
  }
  async function send(target: { id: string; name: string }) {
    setError(undefined);
    const res = await api.DELETE('/api/v1/tests/{testId}', {
      params: { path: { testId: target.id } },
    });
    // 404 means it is already gone (for example a second click), which is what was asked for.
    if (res.error && res.response.status !== 404) {
      setError(errorMessage(res.error));
      return onClose();
    }
    toast.success(t('test.deleted'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
    ]);
    onClose();
  }
  return (
    <>
      <ErrorNote>{error}</ErrorNote>
      <ConfirmationDialog
        open={!!target}
        danger
        busy={sending}
        title={t('test.deleteTitle', { name: target?.name ?? '' })}
        confirmLabel={t('lib.deleteConfirm')}
        onCancel={onClose}
        onConfirm={remove}
      >
        {t('lib.deleteWarning')}
      </ConfirmationDialog>
    </>
  );
}
