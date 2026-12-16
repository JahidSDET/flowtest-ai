'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ErrorNote, Field } from '@/components/form';
import { DeleteTestDialog } from '@/components/delete-test';
import { useToast } from '@/components/ui/toast';
import { StatusBadge } from '@/components/ui/status-badge';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

/** The tests of one suite (or the ones in no suite), loaded when the group is opened. */
export function SuiteTests({ projectId, suiteId }: { projectId: string; suiteId: string }) {
  const canWrite = useCan('tests.write');
  const [target, setTarget] = useState<{ id: string; name: string }>();
  const q = useQuery({
    queryKey: ['suite-tests', projectId, suiteId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { suiteId, archived: 'exclude', limit: 100 } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
  if (q.isPending) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (q.isError) return <ErrorNote>{t('common.tryAgain')}</ErrorNote>;
  if (q.data.length === 0) return <p className="py-2 text-sm text-muted">{t('suites.noTests')}</p>;
  return (
    <>
      <DeleteTestDialog
        projectId={projectId}
        target={target}
        onClose={() => setTarget(undefined)}
      />
      <ul className="divide-y divide-border">
        {q.data.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <Link
              href={`/projects/${projectId}/tests/${x.id}`}
              className="min-w-0 break-words text-sm font-medium underline"
            >
              {x.name}
            </Link>
            <span className="flex items-center gap-2">
              <StatusBadge tone={x.status === 'READY' ? 'ok' : 'neutral'}>
                {t(`status.${x.status}` as MessageKey)}
              </StatusBadge>
              {canWrite && (
                <Button
                  variant="danger"
                  aria-label={`${t('common.delete')}: ${x.name}`}
                  onClick={() => setTarget({ id: x.id, name: x.name })}
                >
                  {t('common.delete')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Adds a new test case straight into this suite, then opens it so steps can be added. */
export function AddSuiteTest({ projectId, suiteId }: { projectId: string; suiteId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/tests', {
      params: { path: { projectId } },
      body: { name, suiteId: suiteId === 'none' ? null : suiteId },
    });
    if (res.error || !res.data) return setError(errorMessage(res.error));
    setName('');
    toast.success(t('suites.caseAdded'));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
    ]);
  }
  return (
    <form onSubmit={add} className="flex flex-wrap items-end gap-3">
      <div className="min-w-64 flex-1">
        <Field
          label={t('suites.newCase')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          required
        />
      </div>
      <Button type="submit">{t('suites.addCase')}</Button>
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}
