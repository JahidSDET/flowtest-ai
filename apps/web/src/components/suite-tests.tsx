'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ErrorNote, Field } from '@/components/form';
import { DeleteTestDialog } from '@/components/delete-test';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

/** The tests of one suite (or the ones in no suite), in the order they run. */
export function useSuiteTests(projectId: string, suiteId: string) {
  return useQuery({
    queryKey: ['suite-tests', projectId, suiteId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { suiteId, archived: 'exclude', limit: 100 } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
}

/** The tests of one suite (or the ones in no suite), loaded when the group is opened. */
export function SuiteTests({ projectId, suiteId }: { projectId: string; suiteId: string }) {
  const canWrite = useCan('tests.write');
  const [target, setTarget] = useState<{ id: string; name: string }>();
  const q = useSuiteTests(projectId, suiteId);
  const qc = useQueryClient();
  const toast = useToast();
  async function move(index: number, by: -1 | 1) {
    const ids = (q.data ?? []).map((x) => x.id);
    const other = index + by;
    if (other < 0 || other >= ids.length) return;
    [ids[index], ids[other]] = [ids[other]!, ids[index]!];
    const res = await api.POST('/api/v1/projects/{projectId}/tests/reorder', {
      params: { path: { projectId } },
      body: { parentId: suiteId, orderedIds: ids },
    });
    if (res.error) return toast.error(errorMessage(res.error));
    toast.success(t('suites.moved'));
    await qc.invalidateQueries({ queryKey: ['suite-tests', projectId] });
  }
  if (q.isPending) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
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
        {q.data.map((x, i) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <Link
              href={`/projects/${projectId}/tests/${x.id}`}
              className="min-w-0 break-words text-sm font-medium underline"
            >
              {x.name}
            </Link>
            <span className="flex items-center gap-2">
              {canWrite && suiteId !== 'none' && (
                <>
                  <Button
                    variant="ghost"
                    aria-label={`${t('suites.moveUp')}: ${x.name}`}
                    disabled={i === 0}
                    onClick={() => void move(i, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`${t('suites.moveDown')}: ${x.name}`}
                    disabled={i === q.data.length - 1}
                    onClick={() => void move(i, 1)}
                  >
                    ↓
                  </Button>
                </>
              )}
              {canWrite && (
                <Button
                  variant="destructive"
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

/** Pick existing test cases (several, or all) and put them in this suite. Cases in another suite are moved. */
export function AddExistingTests({
  projectId,
  suiteId,
  suiteNames,
}: {
  projectId: string;
  suiteId: string;
  suiteNames: Map<string, string>;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const list = useQuery({
    enabled: open,
    queryKey: ['tests', projectId, 'picker', q],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: {
          path: { projectId },
          query: { ...(q && { q }), archived: 'exclude', limit: 100 },
        },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
  const candidates = (list.data ?? []).filter((x) => x.suiteId !== suiteId);
  const allPicked = candidates.length > 0 && candidates.every((x) => picked.includes(x.id));
  async function add() {
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/tests/bulk', {
      params: { path: { projectId } },
      body: { testIds: picked, action: 'move', suiteId },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('suites.addedMany', { n: String(picked.length) }));
    setPicked([]);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
    ]);
  }
  if (!open)
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('suites.addExisting')}
      </Button>
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label={t('lib.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {list.isPending && <LoadingSkeleton label={t('common.loading')} rows={2} />}
      {list.isError && <ErrorNote>{t('common.tryAgain')}</ErrorNote>}
      {list.isSuccess && candidates.length === 0 && (
        <p className="text-sm text-muted">{t('suites.nothingToAdd')}</p>
      )}
      {candidates.length > 0 && (
        <>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={(e) => setPicked(e.target.checked ? candidates.map((x) => x.id) : [])}
            />
            {t('lib.selectAll')}
          </label>
          <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-control border border-border">
            {candidates.map((x) => (
              <li key={x.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  aria-label={t('lib.selectOne', { name: x.name })}
                  checked={picked.includes(x.id)}
                  onChange={() =>
                    setPicked((p) =>
                      p.includes(x.id) ? p.filter((i) => i !== x.id) : [...p, x.id],
                    )
                  }
                />
                <span className="min-w-0 flex-1 break-words">{x.name}</span>
                <span className="text-xs text-muted">
                  {x.suiteId ? (suiteNames.get(x.suiteId) ?? '') : t('lib.noSuite')}
                </span>
              </li>
            ))}
          </ul>
          <Button disabled={picked.length === 0} onClick={add}>
            {t('suites.addSelected', { n: String(picked.length) })}
          </Button>
        </>
      )}
    </div>
  );
}
