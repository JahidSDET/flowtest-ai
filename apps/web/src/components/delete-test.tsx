'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useDataTables } from '@/lib/library';
import { errorMessage } from '@/lib/session';

/** Asks before deleting one test case, then refreshes every list that shows it. */
export function DeleteTestDialog({
  projectId,
  target,
  onClose,
  onDeleted,
}: {
  projectId: string;
  target?: { id: string; name: string };
  onClose: () => void;
  /** Runs after the test is gone, for a page that must move away from it. */
  onDeleted?: () => void | Promise<void>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const [alsoTable, setAlsoTable] = useState(false);
  // Data tables belong to the project, not to one test, so they stay unless the person says otherwise,
  // and only a table that no other test uses is offered.
  const table = useDataTables(projectId).data?.find((x) =>
    x.usedBy.some((u) => u.id === target?.id),
  );
  const onlyHere = table?.usedBy.length === 1;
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
    // Without force: if another test started using the table meanwhile, the server keeps it and says so.
    let kept: string | undefined;
    if (table && onlyHere && alsoTable) {
      const gone = await api.DELETE('/api/v1/data-tables/{dataTableId}', {
        params: { path: { dataTableId: table.id } },
      });
      if (gone.error && gone.response.status !== 404) kept = errorMessage(gone.error);
    }
    setAlsoTable(false);
    if (kept) toast.error(t('test.deletedTableKept', { reason: kept }));
    else toast.success(t('test.deleted'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
      qc.invalidateQueries({ queryKey: ['data-tables', projectId] }),
    ]);
    onClose();
    await onDeleted?.();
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
        onCancel={() => {
          setAlsoTable(false);
          onClose();
        }}
        onConfirm={remove}
      >
        <p>{t('lib.deleteWarning')}</p>
        {table && onlyHere && (
          <label className="mt-3 flex items-start gap-2 text-text">
            <input
              type="checkbox"
              className="mt-1"
              checked={alsoTable}
              onChange={(e) => setAlsoTable(e.target.checked)}
            />
            {t('test.deleteTableToo', { name: table.name })}
          </label>
        )}
        {table && !onlyHere && (
          <p className="mt-3">{t('test.deleteTableStays', { name: table.name })}</p>
        )}
      </ConfirmationDialog>
    </>
  );
}
