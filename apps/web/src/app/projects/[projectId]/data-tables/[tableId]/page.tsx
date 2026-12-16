'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Card, ErrorNote } from '@/components/form';
import { TableEditor } from '@/components/data-table-editor';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { useCan } from '@/lib/session';
import { useState } from 'react';

/** Inside one data table: add keys (columns) and key values (rows), then save. */
export default function Page() {
  const projectId = useProjectId();
  const tableId = String(useParams<{ tableId: string }>().tableId);
  const router = useRouter();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const base = `/projects/${projectId}/data-tables`;
  return (
    <div className="space-y-4">
      <Link href={base} className="text-sm underline">
        ← {t('tables.back')}
      </Link>
      <p className="max-w-3xl text-sm text-muted">{t('tables.insideHint')}</p>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      <Card>
        <TableEditor
          id={tableId}
          canWrite={canWrite}
          onError={setError}
          onNote={setNote}
          onChanged={() =>
            Promise.all([
              qc.invalidateQueries({ queryKey: ['data-tables', projectId] }),
              qc.invalidateQueries({ queryKey: ['data-table', tableId] }),
            ])
          }
          onDeleted={() => router.push(base)}
        />
      </Card>
    </div>
  );
}
