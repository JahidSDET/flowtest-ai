'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { TEST_STATUSES } from '@flowtest/contracts';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useAiStatus } from '@/lib/ai';
import { HealedLocators } from '@/components/healed-locators';
import { downloadZip } from '@/lib/export';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { suiteOptions, useProject, useProjectId, useSuites, useTags } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';
type Status = (typeof TEST_STATUSES)[number];

export default function Page() {
  const initialSuite = useSearchParams().get('suite') ?? 'all'; // from the Suites page
  const projectId = useProjectId();
  const router = useRouter();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmSuite, setConfirmSuite] = useState(false);
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const suites = useSuites(projectId).data ?? [];
  const tags = useTags(projectId).data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const canRun = useCan('runs.start') && !project?.archived;
  const aiStatus = useAiStatus(projectId).data;

  const [suite, setSuite] = useState<string>(initialSuite); // all | none | <suite id>
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [tagId, setTagId] = useState('');
  const [archived, setArchived] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [newSuite, setNewSuite] = useState('');
  const [newTag, setNewTag] = useState('');
  const [error, setError] = useState<string>();
  const [dragId, setDragId] = useState<string>();

  const filters = { suite, q, status, tagId, archived };
  const tests = useInfiniteQuery({
    queryKey: ['tests', projectId, filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: {
          path: { projectId },
          query: {
            ...(q && { q }),
            ...(status && { status }),
            ...(tagId && { tagId }),
            ...(suite !== 'all' && { suiteId: suite }),
            archived: archived ? 'include' : 'exclude',
            ...(pageParam && { cursor: pageParam }),
          },
        },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = tests.data?.pages.flatMap((p) => p.items) ?? [];
  // Drag and drop only makes sense inside one suite with nothing filtered out.
  const canReorder = canWrite && suite !== 'all' && !q && !status && !tagId && !archived;
  const options = suiteOptions(suites);

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['tags', projectId] }),
      qc.invalidateQueries({ queryKey: ['projects'] }),
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
    ]);
  async function run(fn: () => Promise<{ error?: unknown }>) {
    setError(undefined);
    const res = await fn();
    if (res.error) setError(errorMessage(res.error));
    await refresh();
    return !res.error;
  }

  async function createTest(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/tests', {
      params: { path: { projectId } },
      body: { name: newName, suiteId: suite !== 'all' && suite !== 'none' ? suite : null },
    });
    if (res.error || !res.data) return setError(errorMessage(res.error));
    await refresh();
    router.push(`/projects/${projectId}/tests/${res.data.id}`);
  }
  async function addSuite(e: FormEvent) {
    e.preventDefault();
    if (
      await run(() =>
        api.POST('/api/v1/projects/{projectId}/suites', {
          params: { path: { projectId } },
          body: { name: newSuite, parentId: suite !== 'all' && suite !== 'none' ? suite : null },
        }),
      )
    )
      setNewSuite('');
  }
  async function addTag(e: FormEvent) {
    e.preventDefault();
    if (
      await run(() =>
        api.POST('/api/v1/projects/{projectId}/tags', {
          params: { path: { projectId } },
          body: { name: newTag },
        }),
      )
    )
      setNewTag('');
  }
  async function bulk(body: {
    action: 'delete' | 'unarchive' | 'move' | 'setStatus' | 'addTag' | 'removeTag';
    suiteId?: string | null;
    status?: Status;
    tagId?: string;
  }) {
    if (
      await run(() =>
        api.POST('/api/v1/projects/{projectId}/tests/bulk', {
          params: { path: { projectId } },
          body: { testIds: selected, ...body },
        }),
      )
    ) {
      if (body.action === 'delete') toast.success(t('lib.deleted', { n: String(selected.length) }));
      setSelected([]);
    }
  }
  async function reorder(ids: string[]) {
    await run(() =>
      api.POST('/api/v1/projects/{projectId}/tests/reorder', {
        params: { path: { projectId } },
        body: { parentId: suite === 'none' ? null : suite, orderedIds: ids },
      }),
    );
  }
  function moveBy(id: string, d: -1 | 1) {
    const ids = items.map((i) => i.id);
    const i = ids.indexOf(id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void reorder(ids);
  }
  function drop(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const ids = items.map((i) => i.id).filter((x) => x !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setDragId(undefined);
    void reorder(ids);
  }
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const suiteBtn = (id: string, label: string, count?: number, depth = 0) => (
    <li key={id} style={{ paddingLeft: depth * 12 }}>
      <button
        type="button"
        aria-current={suite === id ? 'true' : undefined}
        onClick={() => {
          setSuite(id);
          setSelected([]);
        }}
        className={`flex w-full justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-background ${suite === id ? 'bg-background font-medium' : ''}`}
      >
        <span>{label}</span>
        {count !== undefined && <span className="text-muted">{count}</span>}
      </button>
    </li>
  );
  const tree = (parentId: string | null, depth: number): React.ReactNode[] =>
    suites
      .filter((s) => s.parentId === parentId)
      .flatMap((s) => [suiteBtn(s.id, s.name, s.testCount, depth), ...tree(s.id, depth + 1)]);
  const currentSuite = suites.find((s) => s.id === suite);

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <ConfirmationDialog
        open={confirmSuite}
        danger
        title={t('lib.deleteSuiteTitle', { name: currentSuite?.name ?? '' })}
        confirmLabel={t('lib.deleteSuiteConfirm')}
        onCancel={() => setConfirmSuite(false)}
        onConfirm={async () => {
          setConfirmSuite(false);
          if (!currentSuite) return;
          const ok = await run(() =>
            api.DELETE('/api/v1/suites/{suiteId}', {
              params: { path: { suiteId: currentSuite.id } },
            }),
          );
          if (ok) {
            toast.success(t('lib.suiteDeleted'));
            setSuite('all');
          }
        }}
      >
        {t('lib.deleteSuiteWarning')}
      </ConfirmationDialog>
      <ConfirmationDialog
        open={confirmDelete}
        danger
        title={t('lib.deleteTitle', { n: String(selected.length) })}
        confirmLabel={t('lib.deleteConfirm')}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false);
          await bulk({ action: 'delete' });
        }}
      >
        {t('lib.deleteWarning')}
      </ConfirmationDialog>
      <aside className="space-y-4">
        <Card className="space-y-2 !p-3">
          <h2 className="px-2 text-sm font-medium">{t('lib.suites')}</h2>
          <ul>
            {suiteBtn('all', t('lib.allTests'))}
            {suiteBtn('none', t('lib.noSuite'))}
            {tree(null, 0)}
          </ul>
          {canRun && currentSuite && (
            <div className="px-2">
              <Button
                onClick={async () => {
                  const res = await api.POST('/api/v1/suites/{suiteId}/runs', {
                    params: { path: { suiteId: currentSuite.id } },
                    body: {},
                  });
                  if (!res.data) return setError(errorMessage(res.error));
                  router.push(`/projects/${projectId}/suite-runs/${res.data.id}`);
                }}
              >
                {t('runs.suiteRun')}
              </Button>
            </div>
          )}
          {canWrite && currentSuite && (
            <div className="flex flex-wrap gap-2 px-2">
              <Button
                variant="plain"
                onClick={() => {
                  const name = prompt(t('lib.renameSuite'), currentSuite.name);
                  if (name)
                    run(() =>
                      api.PATCH('/api/v1/suites/{suiteId}', {
                        params: { path: { suiteId: currentSuite.id } },
                        body: { name },
                      }),
                    );
                }}
              >
                {t('lib.renameSuite')}
              </Button>
              <Button
                variant="plain"
                onClick={async () => {
                  const msg = await downloadZip(`/api/v1/suites/${currentSuite.id}/export`, {});
                  if (msg) alert(msg);
                }}
              >
                {t('lib.exportSuite')}
              </Button>
              <Button variant="danger" onClick={() => setConfirmSuite(true)}>
                {t('common.delete')}
              </Button>
            </div>
          )}
          {canWrite && (
            <form onSubmit={addSuite} className="space-y-2 px-2 pt-2">
              <Field
                label={t('lib.newSuite')}
                value={newSuite}
                onChange={(e) => setNewSuite(e.target.value)}
                required
              />
              <Button type="submit" variant="plain">
                {t('lib.addSuite')}
              </Button>
            </form>
          )}
        </Card>

        <Card className="space-y-2 !p-3">
          <h2 className="px-2 text-sm font-medium">{t('lib.tags')}</h2>
          <ul className="flex flex-wrap gap-2 px-2">
            {tags.map((tag) => (
              <li
                key={tag.id}
                className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"
              >
                <span aria-hidden style={{ color: tag.color }}>
                  ●
                </span>
                {tag.name}
                {canWrite && (
                  <button
                    type="button"
                    aria-label={`${t('common.delete')} ${tag.name}`}
                    className="text-muted hover:text-foreground"
                    onClick={() => {
                      if (confirm(t('lib.removeTagConfirm', { name: tag.name })))
                        run(() =>
                          api.DELETE('/api/v1/tags/{tagId}', {
                            params: { path: { tagId: tag.id } },
                          }),
                        );
                    }}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
          {canWrite && (
            <form onSubmit={addTag} className="space-y-2 px-2 pt-2">
              <Field
                label={t('lib.newTag')}
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                maxLength={40}
                required
              />
              <Button type="submit" variant="plain">
                {t('lib.addTagButton')}
              </Button>
            </form>
          )}
        </Card>
      </aside>

      <div className="space-y-3">
        <ErrorNote>{error}</ErrorNote>
        <HealedLocators projectId={projectId} />
        {canWrite && (
          <Link
            href={`/projects/${projectId}/import`}
            className="mr-2 inline-block rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-background"
          >
            {t('openapi.link')}
          </Link>
        )}
        {canWrite && aiStatus?.available && (
          <Link
            href={`/projects/${projectId}/ai/new-test`}
            className="inline-block rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-background"
          >
            {t('aiTest.link')}
          </Link>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field label={t('lib.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="block text-sm font-medium">
            {t('lib.status')}
            <select
              className={`${selectClass} mt-1 block`}
              value={status}
              onChange={(e) => setStatus(e.target.value as Status | '')}
            >
              <option value="">{t('lib.anyStatus')}</option>
              {TEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t('lib.tag')}
            <select
              className={`${selectClass} mt-1 block`}
              value={tagId}
              onChange={(e) => setTagId(e.target.value)}
            >
              <option value="">{t('lib.anyTag')}</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />
            {t('lib.showArchived')}
          </label>
        </div>

        {canWrite && (
          <Card className="!p-3">
            <form onSubmit={createTest} className="flex flex-wrap items-end gap-3">
              <div className="min-w-64 flex-1">
                <Field
                  label={t('lib.testName')}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  maxLength={120}
                  required
                />
              </div>
              <Button type="submit">{t('lib.createTest')}</Button>
            </form>
          </Card>
        )}

        {selected.length > 0 && canWrite && (
          <Card className="flex flex-wrap items-center gap-2 !p-3" aria-live="polite">
            <span className="text-sm font-medium">
              {t('lib.selected', { count: String(selected.length) })}
            </span>
            <select
              aria-label={t('lib.moveTo')}
              className={selectClass}
              value=""
              onChange={(e) =>
                e.target.value &&
                bulk({ action: 'move', suiteId: e.target.value === 'none' ? null : e.target.value })
              }
            >
              <option value="">{t('lib.moveTo')}</option>
              <option value="none">{t('lib.noSuite')}</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('lib.setStatus')}
              className={selectClass}
              value=""
              onChange={(e) =>
                e.target.value && bulk({ action: 'setStatus', status: e.target.value as Status })
              }
            >
              <option value="">{t('lib.setStatus')}</option>
              {TEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}` as MessageKey)}
                </option>
              ))}
            </select>
            {tags.length > 0 && (
              <>
                <select
                  aria-label={t('lib.addTag')}
                  className={selectClass}
                  value=""
                  onChange={(e) =>
                    e.target.value && bulk({ action: 'addTag', tagId: e.target.value })
                  }
                >
                  <option value="">{t('lib.addTag')}</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('lib.removeTag')}
                  className={selectClass}
                  value=""
                  onChange={(e) =>
                    e.target.value && bulk({ action: 'removeTag', tagId: e.target.value })
                  }
                >
                  <option value="">{t('lib.removeTag')}</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              {t('lib.deleteSelected')}
            </Button>
            {archived && (
              <Button variant="plain" onClick={() => bulk({ action: 'unarchive' })}>
                {t('lib.unarchiveSelected')}
              </Button>
            )}
          </Card>
        )}

        {tests.isSuccess && items.length === 0 && (
          <p className="text-muted">
            {q || status || tagId || archived ? t('lib.emptyFiltered') : t('lib.empty')}
          </p>
        )}
        {items.length > 0 && (
          <Card className="!p-0">
            {canReorder && <p className="px-4 pt-3 text-xs text-muted">{t('lib.dragHint')}</p>}
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-muted">
                  {canWrite && (
                    <th className="w-10 px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label={t('lib.selectAll')}
                        checked={selected.length === items.length}
                        onChange={(e) =>
                          setSelected(e.target.checked ? items.map((i) => i.id) : [])
                        }
                      />
                    </th>
                  )}
                  <th className="px-2 py-2">{t('common.name')}</th>
                  <th>{t('lib.status')}</th>
                  <th>{t('lib.tags')}</th>
                  <th>{t('lib.updated')}</th>
                  {canReorder && <th className="w-24" />}
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr
                    key={i.id}
                    draggable={canReorder}
                    onDragStart={() => setDragId(i.id)}
                    onDragOver={(e) => canReorder && e.preventDefault()}
                    onDrop={() => drop(i.id)}
                    className={`border-t border-border ${dragId === i.id ? 'opacity-50' : ''}`}
                  >
                    {canWrite && (
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          aria-label={t('lib.selectOne', { name: i.name })}
                          checked={selected.includes(i.id)}
                          onChange={() => toggle(i.id)}
                        />
                      </td>
                    )}
                    <td className="px-2 py-2">
                      <Link
                        href={`/projects/${projectId}/tests/${i.id}`}
                        className="font-medium hover:underline"
                      >
                        {i.name}
                      </Link>
                      {i.archived && (
                        <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">
                          {t('projects.archivedBadge')}
                        </span>
                      )}
                    </td>
                    <td>{t(`status.${i.status}` as MessageKey)}</td>
                    <td>
                      <span className="flex flex-wrap gap-1">
                        {i.tags.map((tag) => (
                          <span
                            key={tag.id}
                            className="rounded-full border border-border px-2 py-0.5 text-xs"
                          >
                            {tag.name}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="text-muted">{new Date(i.updatedAt).toLocaleDateString()}</td>
                    {canReorder && (
                      <td className="space-x-1 pr-2">
                        <Button
                          variant="plain"
                          aria-label={`${t('lib.moveUp')}: ${i.name}`}
                          onClick={() => moveBy(i.id, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="plain"
                          aria-label={`${t('lib.moveDown')}: ${i.name}`}
                          onClick={() => moveBy(i.id, 1)}
                        >
                          ↓
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {tests.hasNextPage && (
          <Button variant="plain" onClick={() => tests.fetchNextPage()}>
            {t('lib.loadMore')}
          </Button>
        )}
      </div>
    </div>
  );
}
