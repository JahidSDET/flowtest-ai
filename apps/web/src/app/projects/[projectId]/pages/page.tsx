'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '@/components/ui/empty-state';
import { OrganizeWizard } from '@/components/organize-wizard';
import { Pencil, Trash2 } from 'lucide-react';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { IconButton } from '@/components/ui/icon-button';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useElements, useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Kind = 'testId' | 'role' | 'label' | 'placeholder' | 'altText' | 'title' | 'text' | 'css';
const KINDS: Kind[] = ['role', 'label', 'text', 'testId', 'placeholder', 'altText', 'title', 'css'];
const selectClass = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const [organizeWide, setOrganizeWide] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [usageOf, setUsageOf] = useState<string>();
  const [error, setError] = useState<string>();
  const [pageName, setPageName] = useState('');
  const [url, setUrl] = useState('');
  const [shared, setShared] = useState(false);
  const [elName, setElName] = useState('');
  const [kind, setKind] = useState<Kind>('role');
  const [value, setValue] = useState('');
  const [accName, setAccName] = useState('');
  const toast = useToast();
  const [editing, setEditing] = useState<string>();
  const [editKind, setEditKind] = useState<Kind>('role');
  const [editValue, setEditValue] = useState('');
  const [editAcc, setEditAcc] = useState('');
  const [deleting, setDeleting] = useState<{ id: string; name: string }>();

  const pages = useQuery({
    queryKey: ['pages', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/pages', {
          params: { path: { projectId }, query: { archived: 'include' } },
        })
      ).data?.items ?? [],
  });
  const open = selected ?? pages.data?.[0]?.id;
  const detail = useQuery({
    queryKey: ['page', open],
    enabled: !!open,
    queryFn: async () =>
      (await api.GET('/api/v1/pages/{pageId}', { params: { path: { pageId: open! } } })).data,
  });
  const used = new Map((useElements(projectId, 'include').data ?? []).map((e) => [e.id, e.usedBy]));
  const usage = useQuery({
    queryKey: ['element-usage', usageOf],
    enabled: !!usageOf,
    queryFn: async () =>
      (
        await api.GET('/api/v1/elements/{elementId}/usage', {
          params: { path: { elementId: usageOf! } },
        })
      ).data,
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['elements', projectId] });
    await qc.invalidateQueries({ queryKey: ['pages', projectId] });
    await qc.invalidateQueries({ queryKey: ['page', open] });
  };

  async function createPage(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/pages', {
      params: { path: { projectId } },
      body: {
        name: pageName,
        kind: shared ? 'COMPONENT' : 'PAGE',
        urlPatterns: url.trim() ? [url.trim()] : [],
      },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setPageName('');
    setUrl('');
    setSelected(res.data.id);
    await refresh();
  }

  async function addElement(e: FormEvent) {
    e.preventDefault();
    if (!open) return;
    setError(undefined);
    const res = await api.POST('/api/v1/pages/{pageId}/elements', {
      params: { path: { pageId: open } },
      body: {
        name: elName,
        target: {
          description: elName,
          locators: [{ kind, value, ...(kind === 'role' && accName ? { name: accName } : {}) }],
        },
      },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setElName('');
    setValue('');
    setAccName('');
    await refresh();
  }

  function startEdit(el: {
    id: string;
    target: { locators: { kind: string; value: string; name?: string }[] };
  }) {
    const first = el.target.locators[0]!;
    setEditing(el.id);
    setEditKind(first.kind as Kind);
    setEditValue(first.value);
    setEditAcc(first.name ?? '');
  }

  async function saveEdit(el: {
    id: string;
    name: string;
    currentVersion: number;
    target: { locators: { kind: string; value: string; name?: string }[] };
  }) {
    setError(undefined);
    const rest = el.target.locators.slice(1);
    const res = await api.POST('/api/v1/elements/{elementId}/versions', {
      params: { path: { elementId: el.id } },
      body: {
        baseVersion: el.currentVersion,
        target: {
          ...el.target,
          locators: [
            {
              kind: editKind,
              value: editValue.trim(),
              ...(editKind === 'role' && editAcc.trim() ? { name: editAcc.trim() } : {}),
            },
            ...rest,
          ],
        } as never, // the loose shape above is the validated Target the server re-checks
      },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setEditing(undefined);
    toast.success(t('pages.locatorSaved'));
    await refresh();
  }

  async function removeElement() {
    if (!deleting) return;
    const res = await api.DELETE('/api/v1/elements/{elementId}', {
      params: { path: { elementId: deleting.id } },
    });
    setDeleting(undefined);
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('pages.locatorDeleted'));
    await refresh();
  }

  async function toggle(path: 'pages' | 'elements', id: string, archived: boolean) {
    setError(undefined);
    const res =
      path === 'pages'
        ? await api.POST(
            archived ? '/api/v1/pages/{pageId}/unarchive' : '/api/v1/pages/{pageId}/archive',
            { params: { path: { pageId: id } } },
          )
        : await api.POST(
            archived
              ? '/api/v1/elements/{elementId}/unarchive'
              : '/api/v1/elements/{elementId}/archive',
            { params: { path: { elementId: id } } },
          );
    if (!res.data) return setError(errorMessage(res.error));
    await refresh();
  }

  return (
    <div className="space-y-4">
      <div
        className={`grid gap-4 ${canWrite && !organizeWide ? 'xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:items-start' : ''}`}
      >
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">{t('pages.title')}</h2>
          <p className="max-w-3xl text-sm text-muted">{t('pages.intro')}</p>
        </div>
        {canWrite && <OrganizeWizard projectId={projectId} onWideChange={setOrganizeWide} />}
      </div>
      <ConfirmationDialog
        open={!!deleting}
        danger
        title={t('pages.deleteTitle', { name: deleting?.name ?? '' })}
        confirmLabel={t('pages.deleteLocator')}
        onCancel={() => setDeleting(undefined)}
        onConfirm={removeElement}
      >
        {deleting && used.get(deleting.id)
          ? t('pages.deleteUsedWarning', { name: deleting.name, n: String(used.get(deleting.id)) })
          : t('pages.deleteWarning')}
      </ConfirmationDialog>
      <ErrorNote>{error}</ErrorNote>
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr_20rem]">
        <Card>
          {pages.data?.length === 0 && (
            <EmptyState title={t('pages.emptyTitle')}>{t('pages.empty')}</EmptyState>
          )}
          <ul className="space-y-1">
            {pages.data?.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setSelected(p.id)}
                  className={`w-full rounded-control px-2 py-1.5 text-left text-sm ${
                    p.id === open ? 'bg-soft font-medium' : 'hover:bg-soft'
                  }`}
                >
                  {p.name}
                  {p.kind === 'COMPONENT' && (
                    <span className="ml-2 text-xs text-muted">{t('pages.sharedBadge')}</span>
                  )}
                  {p.archived && (
                    <span className="ml-2 text-xs text-muted">{t('pages.archivedBadge')}</span>
                  )}
                  <span className="block text-xs text-muted">
                    {t('pages.elementCount', { n: String(p.elementCount) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          {detail.data ? (
            <>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-medium">{detail.data.name}</h3>
                {canWrite && (
                  <Button
                    variant="secondary"
                    onClick={() => toggle('pages', detail.data!.id, detail.data!.archived)}
                  >
                    {detail.data.archived ? t('pages.restore') : t('pages.archive')}
                  </Button>
                )}
              </div>
              {detail.data.urlPatterns.length > 0 && (
                <p className="mb-2 text-sm text-muted">{detail.data.urlPatterns.join(', ')}</p>
              )}
              {detail.data.elements.length === 0 && (
                <p className="text-sm text-muted">{t('pages.noElements')}</p>
              )}
              <ul className="divide-y divide-border">
                {detail.data.elements.map((el) => {
                  const first = el.target.locators[0]!;
                  return (
                    <li key={el.id} className="flex items-center justify-between gap-3 py-2">
                      <span>
                        <span className="font-medium">{el.name}</span>
                        {el.archived && (
                          <span className="ml-2 text-xs text-muted">
                            {t('pages.archivedBadge')}
                          </span>
                        )}
                        <span className="block text-sm text-muted">
                          {t(`step.kind.${first.kind}` as Parameters<typeof t>[0], {})}:{' '}
                          {first.name ? `${first.value} "${first.name}"` : first.value}
                          {' · '}
                          {t('pages.version', { n: String(el.currentVersion) })}
                          {' · '}
                          <button
                            type="button"
                            className="underline"
                            onClick={() => setUsageOf(usageOf === el.id ? undefined : el.id)}
                          >
                            {used.get(el.id)
                              ? t('pages.usedBy', { n: String(used.get(el.id)) })
                              : t('pages.usedByNone')}
                          </button>
                        </span>
                        {usageOf === el.id && usage.data && (
                          <span className="mt-1 block text-sm">
                            {usage.data.tests.length > 0 && (
                              <span className="block">
                                {t('pages.usageTests')}:{' '}
                                {usage.data.tests.map((x) => x.name).join(', ')}
                              </span>
                            )}
                            {usage.data.stepGroups.length > 0 && (
                              <span className="block">
                                {t('pages.usageGroups')}:{' '}
                                {usage.data.stepGroups.map((x) => x.name).join(', ')}
                              </span>
                            )}
                          </span>
                        )}
                        {editing === el.id && (
                          <span className="mt-2 block space-y-2 rounded-control border border-border p-3">
                            <select
                              aria-label={t('pages.findBy')}
                              className={selectClass}
                              value={editKind}
                              onChange={(e) => setEditKind(e.target.value as Kind)}
                            >
                              {KINDS.map((k) => (
                                <option key={k} value={k}>
                                  {t(`step.kind.${k}` as Parameters<typeof t>[0], {})}
                                </option>
                              ))}
                            </select>
                            <Field
                              label={t('pages.value')}
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                            />
                            {editKind === 'role' && (
                              <Field
                                label={t('pages.accessibleName')}
                                value={editAcc}
                                onChange={(e) => setEditAcc(e.target.value)}
                              />
                            )}
                            <span className="flex gap-2">
                              <Button onClick={() => saveEdit(el)} disabled={!editValue.trim()}>
                                {t('pages.saveLocator')}
                              </Button>
                              <Button variant="secondary" onClick={() => setEditing(undefined)}>
                                {t('pages.cancel')}
                              </Button>
                            </span>
                          </span>
                        )}
                      </span>
                      {canWrite && (
                        <span className="flex shrink-0 items-center gap-0.5">
                          <IconButton label={t('pages.editLocator')} onClick={() => startEdit(el)}>
                            <Pencil aria-hidden className="size-4" />
                          </IconButton>
                          <IconButton
                            tone="danger"
                            label={t('pages.deleteLocator')}
                            onClick={() => setDeleting({ id: el.id, name: el.name })}
                          >
                            <Trash2 aria-hidden className="size-4" />
                          </IconButton>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">{t('pages.pick')}</p>
          )}
        </Card>
        {canWrite && (
          <div className="space-y-4">
            <Card>
              <h3 className="mb-3 font-medium">{t('pages.newPage')}</h3>
              <form onSubmit={createPage} className="space-y-3">
                <Field
                  label={t('pages.name')}
                  value={pageName}
                  onChange={(e) => setPageName(e.target.value)}
                  required
                />
                <Field
                  label={t('pages.url')}
                  hint={t('pages.urlHint')}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={shared}
                    onChange={(e) => setShared(e.target.checked)}
                  />
                  {t('pages.shared')}
                </label>
                <Button type="submit">{t('pages.createPage')}</Button>
              </form>
            </Card>
            {open && (
              <Card>
                <h3 className="mb-3 font-medium">{t('pages.newElement')}</h3>
                <form onSubmit={addElement} className="space-y-3">
                  <Field
                    label={t('pages.elementName')}
                    hint={t('pages.elementNameHint')}
                    value={elName}
                    onChange={(e) => setElName(e.target.value)}
                    required
                  />
                  <div className="space-y-1">
                    <label htmlFor="el-kind" className="block text-sm font-medium">
                      {t('pages.findBy')}
                    </label>
                    <select
                      id="el-kind"
                      className={selectClass}
                      value={kind}
                      onChange={(e) => setKind(e.target.value as Kind)}
                    >
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`step.kind.${k}` as Parameters<typeof t>[0], {})}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Field
                    label={t('pages.value')}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    required
                  />
                  {kind === 'role' && (
                    <Field
                      label={t('pages.accessibleName')}
                      hint={t('pages.accessibleNameHint')}
                      value={accName}
                      onChange={(e) => setAccName(e.target.value)}
                    />
                  )}
                  <Button type="submit">{t('pages.createElement')}</Button>
                </form>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
