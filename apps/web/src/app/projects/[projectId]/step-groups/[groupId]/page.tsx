'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canonicalJson, type Step } from '@flowtest/test-format';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { StepEditor } from '@/components/step-editor';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCustomItems, useProject, useStepGroups } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

export default function Page() {
  const { projectId, groupId } = useParams<{ projectId: string; groupId: string }>();
  const qc = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const project = useProject(projectId).data;
  const others = useStepGroups(projectId, 'exclude').data ?? [];
  const customItems = useCustomItems(projectId, 'include').data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [versionNote, setVersionNote] = useState('');
  const [details, setDetails] = useState({ name: '', description: '' });

  const group = useQuery({
    queryKey: ['step-group', groupId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/step-groups/{stepGroupId}', {
        params: { path: { stepGroupId: groupId } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });
  const versions = useQuery({
    queryKey: ['step-group-versions', groupId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/step-groups/{stepGroupId}/versions', {
          params: { path: { stepGroupId: groupId } },
        })
      ).data?.items ?? [],
  });
  const data = group.data;
  useEffect(() => {
    if (!data) return;
    setSteps(data.definition.steps as Step[]);
    setDetails({ name: data.name, description: data.description ?? '' });
    // Only when the saved version or the record itself changes.
  }, [data?.currentVersion, data?.updatedAt]);

  const dirty = useMemo(
    () => !!data && canonicalJson(steps) !== canonicalJson(data.definition.steps),
    [steps, data],
  );
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['step-group', groupId] }),
      qc.invalidateQueries({ queryKey: ['step-group-versions', groupId] }),
      qc.invalidateQueries({ queryKey: ['step-groups', projectId] }),
    ]);

  async function saveDetails(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.PATCH('/api/v1/step-groups/{stepGroupId}', {
      params: { path: { stepGroupId: groupId } },
      body: { name: details.name, description: details.description || null },
    });
    if (res.error) return setError(errorMessage(res.error));
    setNote(t('settings.saved'));
    await refresh();
  }
  async function saveSteps() {
    if (!data) return;
    setError(undefined);
    const res = await api.POST('/api/v1/step-groups/{stepGroupId}/versions', {
      params: { path: { stepGroupId: groupId } },
      body: {
        definition: { schemaVersion: data.definition.schemaVersion, steps },
        note: versionNote || undefined,
        baseVersion: data.currentVersion,
      },
    });
    if (res.error || !res.data) return setError(errorMessage(res.error));
    setVersionNote('');
    setNote(
      res.data.changed
        ? t('test.saved', { n: String(res.data.version.version) })
        : t('test.unchanged'),
    );
    await refresh();
  }
  async function restore(version: number) {
    if (!confirm(t('groups.confirmRestore', { n: String(version) }))) return;
    setError(undefined);
    const res = await api.POST('/api/v1/step-groups/{stepGroupId}/versions/{version}/restore', {
      params: { path: { stepGroupId: groupId, version: String(version) } },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setNote(t('test.restored', { n: String(res.data.version.version) }));
    await refresh();
  }
  async function deleteGroup() {
    setConfirmDelete(false);
    setError(undefined);
    const res = await api.DELETE('/api/v1/step-groups/{stepGroupId}', {
      params: { path: { stepGroupId: groupId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('groups.deleted'));
    await qc.invalidateQueries({ queryKey: ['step-groups', projectId] });
    router.push(`/projects/${projectId}/step-groups`);
  }
  // Archiving is no longer offered. A group that was archived earlier can still be brought back.
  async function unarchive() {
    const res = await api.POST('/api/v1/step-groups/{stepGroupId}/unarchive', {
      params: { path: { stepGroupId: groupId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    await refresh();
  }

  if (group.isError) return <ErrorNote>{t('groups.missing')}</ErrorNote>;
  if (!data) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  const editable = canWrite && !data.archived;

  return (
    <div className="max-w-4xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.projects'), href: '/projects' },
          { label: project?.name ?? '…', href: `/projects/${projectId}` },
          { label: t('groups.title'), href: `/projects/${projectId}/step-groups` },
          { label: data.name },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{data.name}</h2>
        <span className="text-sm text-muted">
          {t('lib.version', { n: String(data.currentVersion) })}
          {data.archived ? ` · ${t('groups.archivedBadge')}` : ''}
        </span>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      {!canWrite && <p className="text-sm text-muted">{t('groups.readOnly')}</p>}

      <Card>
        <form onSubmit={saveDetails} className="space-y-3">
          <Field
            label={t('groups.name')}
            value={details.name}
            onChange={(e) => setDetails({ ...details, name: e.target.value })}
            readOnly={!editable}
            required
          />
          <Field
            label={t('groups.description')}
            value={details.description}
            onChange={(e) => setDetails({ ...details, description: e.target.value })}
            readOnly={!editable}
          />
          {editable && <Button type="submit">{t('groups.saveDetails')}</Button>}
        </form>
      </Card>

      <Card>
        <h3 className="mb-1 font-medium">{t('test.steps')}</h3>
        <p className="mb-3 text-sm text-muted">{t('groups.newestNote')}</p>
        <StepEditor
          customItems={customItems}
          projectId={projectId}
          steps={steps}
          onChange={setSteps}
          readOnly={!editable}
          stepGroups={others.filter((g) => g.id !== groupId)}
          groupHref={(id) => `/projects/${projectId}/step-groups/${id}`}
        />
        {editable && (
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-4">
            <div className="min-w-64 flex-1">
              <Field
                label={t('test.versionNote')}
                value={versionNote}
                onChange={(e) => setVersionNote(e.target.value)}
                maxLength={300}
              />
            </div>
            <Button onClick={saveSteps} disabled={!dirty}>
              {t('groups.saveSteps')}
            </Button>
            {dirty && <span className="pb-2 text-sm text-muted">{t('test.unsaved')}</span>}
          </div>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 font-medium">{t('groups.historyTitle')}</h3>
        <ul className="divide-y divide-border text-sm">
          {versions.data?.map((v) => (
            <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{t('lib.version', { n: String(v.version) })}</span>
                {v.version === data.currentVersion && (
                  <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">
                    {t('test.current')}
                  </span>
                )}
                <span className="block text-muted">
                  {new Date(v.createdAt).toLocaleString()}
                  {v.createdByName ? ` ${t('test.by', { name: v.createdByName })}` : ''}
                  {v.note ? ` · ${v.note}` : ''}
                </span>
              </span>
              {editable && v.version !== data.currentVersion && (
                <Button variant="secondary" onClick={() => restore(v.version)}>
                  {t('test.restore')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <div>
        {canWrite && data.archived && (
          <Button variant="secondary" onClick={unarchive}>
            {t('groups.unarchive')}
          </Button>
        )}{' '}
        {canWrite && (
          <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
            {t('groups.delete')}
          </Button>
        )}{' '}
        <ConfirmationDialog
          open={confirmDelete}
          danger
          title={t('groups.deleteTitle', { name: data.name })}
          confirmLabel={t('groups.deleteConfirm')}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={deleteGroup}
        >
          {t('groups.deleteWarning')}
        </ConfirmationDialog>{' '}
        <Link href={`/projects/${projectId}/step-groups`} className="text-sm underline">
          {t('groups.back')}
        </Link>
      </div>
    </div>
  );
}
