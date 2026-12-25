'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileInput, Pencil, Sparkles, Trash2 } from 'lucide-react';
import { Button, Card, ErrorNote, Field, buttonClass } from '@/components/form';
import { RunNowButton } from '@/components/run-now';
import { IconButton, IconLink } from '@/components/ui/icon-button';
import { StatusBadge } from '@/components/ui/status-badge';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { CURRENT_SCHEMA_VERSION } from '@flowtest/test-format';
import { DataTableSelect } from '@/components/data-table-picker';
import { DeleteTestDialog } from '@/components/delete-test';
import { HealedLocators } from '@/components/healed-locators';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { suiteOptions, useProject, useProjectId, useSuites, useTags } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const initialSuite = useSearchParams().get('suite') ?? 'all'; // a link from a suite page
  const projectId = useProjectId();
  const router = useRouter();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string }>();
  const [newTableId, setNewTableId] = useState('');
  const [newSuiteId, setNewSuiteId] = useState(
    initialSuite !== 'all' && initialSuite !== 'none' ? initialSuite : '',
  );
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const suites = useSuites(projectId).data ?? [];
  const tags = useTags(projectId).data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;

  const [suite, setSuite] = useState<string>(initialSuite); // all | none | <suite id>
  const [q, setQ] = useState('');
  const [tagId, setTagId] = useState('');
  const [archived, setArchived] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [newTag, setNewTag] = useState('');
  const [error, setError] = useState<string>();
  const [dragId, setDragId] = useState<string>();

  const filters = { suite, q, tagId, archived };
  const tests = useInfiniteQuery({
    queryKey: ['tests', projectId, filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: {
          path: { projectId },
          query: {
            ...(q && { q }),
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
  const canReorder = canWrite && suite !== 'all' && !q && !tagId && !archived;
  const options = suiteOptions(suites);
  const suiteNames = new Map(suites.map((x) => [x.id, x.name]));

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['tags', projectId] }),
      qc.invalidateQueries({ queryKey: ['data-tables', projectId] }),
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
      body: {
        name: newName,
        suiteId: newSuiteId || null,
        ...(newTableId && {
          definition: {
            schemaVersion: CURRENT_SCHEMA_VERSION,
            steps: [],
            dataTableId: newTableId,
          },
        }),
      },
    });
    if (res.error || !res.data) return setError(errorMessage(res.error));
    await refresh();
    router.push(`/projects/${projectId}/tests/${res.data.id}`);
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
    action: 'delete' | 'unarchive' | 'move' | 'addTag' | 'removeTag' | 'setSignedIn';
    suiteId?: string | null;
    signedIn?: boolean;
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

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <DeleteTestDialog
        projectId={projectId}
        target={deleteTarget}
        onClose={() => {
          setDeleteTarget(undefined);
          setSelected([]);
        }}
      />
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
        {t('lib.deleteWarning')} {t('lib.deleteKeepsTables')}
      </ConfirmationDialog>
      <aside className="space-y-4">
        <Card className="space-y-2 !p-3">
          <h2 className="px-2 text-sm font-medium">{t('lib.tags')}</h2>
          <p className="px-2 text-xs text-muted">{t('lib.tagsHint')}</p>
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
              <Button type="submit" variant="secondary">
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
              <label className="block text-sm font-medium sm:w-56">
                {t('cases.parentSuite')}
                <select
                  className={`${selectClass} mt-1 block w-full`}
                  value={newSuiteId}
                  onChange={(e) => setNewSuiteId(e.target.value)}
                >
                  <option value="">{t('lib.noSuite')}</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <DataTableSelect
                projectId={projectId}
                label={t('link.newTest')}
                noneLabel={t('link.none')}
                value={newTableId}
                onChange={setNewTableId}
                className="sm:w-56"
              />
              <Button type="submit">{t('lib.createTest')}</Button>
              <Link
                href={`/projects/${projectId}/tests/import`}
                className={buttonClass('secondary')}
              >
                <FileInput aria-hidden className="size-4" />
                {t('pwimport.link')}
              </Link>
            </form>
          </Card>
        )}

        <Card className="!p-3">
          <div
            role="search"
            aria-label={t('lib.filterBar')}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-48 flex-1">
              <Field label={t('lib.search')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <label className="block text-sm font-medium">
              {t('cases.suite')}
              <select
                className={`${selectClass} mt-1 block`}
                value={suite}
                onChange={(e) => {
                  setSuite(e.target.value);
                  setSelected([]);
                }}
              >
                <option value="all">{t('lib.allTests')}</option>
                <option value="none">{t('lib.noSuite')}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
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
        </Card>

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
              aria-label={t('signin.bulkLabel')}
              className={selectClass}
              value=""
              onChange={(e) =>
                e.target.value && bulk({ action: 'setSignedIn', signedIn: e.target.value === 'in' })
              }
            >
              <option value="">{t('signin.bulkLabel')}</option>
              <option value="in">{t('signin.bulkOn')}</option>
              <option value="out">{t('signin.bulkOff')}</option>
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
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              {t('lib.deleteSelected')}
            </Button>
            {archived && (
              <Button variant="secondary" onClick={() => bulk({ action: 'unarchive' })}>
                {t('lib.unarchiveSelected')}
              </Button>
            )}
          </Card>
        )}

        {tests.isSuccess && items.length === 0 && (
          <p className="text-muted">
            {q || tagId || archived ? t('lib.emptyFiltered') : t('lib.empty')}
          </p>
        )}
        {items.length > 0 && (
          <Card className="!p-0">
            {canReorder && <p className="px-4 pt-3 text-xs text-muted">{t('lib.dragHint')}</p>}
            <div className="overflow-x-auto">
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
                    <th className="hidden px-4 md:table-cell">{t('cases.id')}</th>
                    <th className="hidden px-4 md:table-cell">{t('cases.suite')}</th>
                    <th className="hidden px-4 md:table-cell">{t('lib.tags')}</th>
                    <th className="hidden px-4 md:table-cell">{t('lib.updated')}</th>
                    <th className="w-32 pr-2 text-right">{t('cases.actions')}</th>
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
                        {i.createdByClaude && (
                          <span className="ml-2 align-middle">
                            <StatusBadge
                              tone={i.reviewNeeded ? 'warn' : 'neutral'}
                              icon={
                                i.reviewNeeded ? (
                                  <Sparkles aria-hidden className="size-3.5" />
                                ) : (
                                  <Check aria-hidden className="size-3.5" />
                                )
                              }
                            >
                              {i.reviewNeeded ? t('test.reviewNeeded') : t('test.reviewedBadge')}
                            </StatusBadge>
                          </span>
                        )}
                        {i.archived && (
                          <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">
                            {t('projects.archivedBadge')}
                          </span>
                        )}
                      </td>
                      <td
                        className="hidden px-4 font-mono text-xs text-muted md:table-cell"
                        title={i.id}
                      >
                        {i.id.slice(0, 8)}
                      </td>
                      <td className="hidden px-4 md:table-cell">
                        {i.suiteId && suiteNames.get(i.suiteId) ? (
                          <Link
                            href={`/projects/${projectId}/suites/${i.suiteId}`}
                            className="hover:underline"
                          >
                            {suiteNames.get(i.suiteId)}
                          </Link>
                        ) : (
                          <span className="text-muted">{t('lib.noSuite')}</span>
                        )}
                      </td>
                      <td className="hidden px-4 md:table-cell">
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
                      <td className="hidden whitespace-nowrap px-4 text-muted md:table-cell">
                        {new Date(i.updatedAt).toLocaleDateString()}
                      </td>
                      <td className="whitespace-nowrap pr-2 text-right">
                        <span className="inline-flex items-center gap-0.5">
                          {!i.archived && (
                            <RunNowButton
                              testId={i.id}
                              projectId={projectId}
                              name={i.name}
                              variant="icon"
                            />
                          )}
                          <IconLink
                            href={`/projects/${projectId}/tests/${i.id}`}
                            label={`${t('common.edit')}: ${i.name}`}
                            tip={t('common.edit')}
                          >
                            <Pencil aria-hidden className="size-4" />
                          </IconLink>
                          {canWrite && (
                            <IconButton
                              tone="danger"
                              label={`${t('common.delete')}: ${i.name}`}
                              tip={t('common.delete')}
                              onClick={() => setDeleteTarget({ id: i.id, name: i.name })}
                            >
                              <Trash2 aria-hidden className="size-4" />
                            </IconButton>
                          )}
                        </span>
                      </td>
                      {canReorder && (
                        <td className="space-x-1 pr-2">
                          <Button
                            variant="secondary"
                            aria-label={`${t('lib.moveUp')}: ${i.name}`}
                            onClick={() => moveBy(i.id, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="secondary"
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
            </div>
          </Card>
        )}
        {tests.hasNextPage && (
          <Button variant="secondary" onClick={() => tests.fetchNextPage()}>
            {t('lib.loadMore')}
          </Button>
        )}
      </div>
    </div>
  );
}
