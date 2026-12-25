'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { SignInSettings } from '@/components/sign-in-settings';
import { BrowserSelect } from '@/components/browser-select';
import { DeviceSelect, usePhoneBrowser } from '@/components/device-select';
import { t, type MessageKey } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const qc = useQueryClient();
  const phoneBrowser = usePhoneBrowser();
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCan('projects.delete');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canWrite = useCan('projects.write');
  const canArchive = useCan('projects.archive');
  const canAdmin = useCan('projects.video');
  const [name, setName] = useState<string>();
  const [description, setDescription] = useState<string>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  if (!project) return null;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
      qc.invalidateQueries({ queryKey: ['projects'] }),
    ]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setSaved(false);
    const res = await api.PATCH('/api/v1/projects/{projectId}', {
      params: { path: { projectId } },
      body: {
        name: name ?? project?.name,
        description: (description ?? project?.description ?? '') || null,
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setSaved(true);
    await refresh();
  }
  async function toggleArchive() {
    if (!project?.archived && !confirm(t('projects.confirmArchive'))) return;
    setError(undefined);
    const res = project?.archived
      ? await api.POST('/api/v1/projects/{projectId}/unarchive', {
          params: { path: { projectId } },
        })
      : await api.POST('/api/v1/projects/{projectId}/archive', { params: { path: { projectId } } });
    if (res.error) return setError(errorMessage(res.error));
    await refresh();
  }

  async function deleteProject() {
    setConfirmDelete(false);
    setError(undefined);
    const res = await api.DELETE('/api/v1/projects/{projectId}', {
      params: { path: { projectId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('projects.deleted'));
    await qc.invalidateQueries({ queryKey: ['projects'] });
    router.push('/projects');
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="space-y-2 lg:col-span-2 empty:hidden">
        <ErrorNote>{error}</ErrorNote>
        {saved && (
          <p role="status" className="text-sm text-muted">
            {t('settings.saved')}
          </p>
        )}
      </div>
      <Card>
        <h2 className="mb-3 font-medium">{t('projects.rename')}</h2>
        <form onSubmit={save} className="space-y-3">
          <Field
            label={t('projects.name')}
            value={name ?? project.name}
            onChange={(e) => setName(e.target.value)}
            readOnly={!canWrite || project.archived}
            required
          />
          <Field
            label={t('projects.description')}
            value={description ?? project.description ?? ''}
            onChange={(e) => setDescription(e.target.value)}
            readOnly={!canWrite || project.archived}
          />
          {canWrite && !project.archived && <Button type="submit">{t('common.save')}</Button>}
        </form>
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('rec.shotsTitle')}</h2>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={project.captureScreenshots}
            disabled={!canWrite || project.archived}
            onChange={async (e) => {
              const res = await api.PATCH('/api/v1/projects/{projectId}', {
                params: { path: { projectId } },
                body: { captureScreenshots: e.target.checked },
              });
              if (res.error) return setError(errorMessage(res.error));
              await refresh();
            }}
          />
          <span>
            {t('rec.shotsLabel')}
            <span className="block text-xs text-muted">{t('rec.shotsHelp')}</span>
          </span>
        </label>
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('video.settingTitle')}</h2>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={project.recordPassedVideo}
            disabled={!canAdmin || project.archived}
            onChange={async (e) => {
              const res = await api.PATCH('/api/v1/projects/{projectId}', {
                params: { path: { projectId } },
                body: { recordPassedVideo: e.target.checked },
              });
              if (res.error) return setError(errorMessage(res.error));
              await refresh();
            }}
          />
          <span>
            {t('video.settingLabel')}
            <span className="block text-xs text-muted">{t('video.settingHelp')}</span>
          </span>
        </label>
      </Card>
      <Card>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={project.storeApiBodies}
            disabled={!canAdmin || project.archived}
            onChange={async (e) => {
              const res = await api.PATCH('/api/v1/projects/{projectId}', {
                params: { path: { projectId } },
                body: { storeApiBodies: e.target.checked },
              });
              if (res.error) return setError(errorMessage(res.error));
              await refresh();
            }}
          />
          <span>
            {t('storeBodies.setting')}
            <span className="block text-xs text-muted">{t('storeBodies.help')}</span>
          </span>
        </label>
      </Card>
      <SignInSettings
        projectId={projectId}
        signInTestId={project.signInTestId}
        canWrite={canWrite && !project.archived}
      />
      <Card>
        <h2 className="mb-1 font-medium">{t('runs.defaults')}</h2>
        <p className="mb-3 text-sm text-muted">{t('runs.defaultsHelp')}</p>
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm">
            {t('runs.browser')}
            <BrowserSelect
              className="mt-1 block rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={project.defaultBrowser}
              device={project.defaultViewport}
              disabled={!canWrite || project.archived}
              onChange={async (defaultBrowser) => {
                const res = await api.PATCH('/api/v1/projects/{projectId}', {
                  params: { path: { projectId } },
                  body: { defaultBrowser },
                });
                if (res.error) return setError(errorMessage(res.error));
                await refresh();
              }}
            />
          </label>
          <label className="block text-sm">
            {t('runs.viewport')}
            <DeviceSelect<never>
              className="mt-1 block rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={project.defaultViewport}
              disabled={!canWrite || project.archived}
              onChange={async (defaultViewport) => {
                const defaultBrowser = phoneBrowser(defaultViewport);
                const res = await api.PATCH('/api/v1/projects/{projectId}', {
                  params: { path: { projectId } },
                  body: { defaultViewport, ...(defaultBrowser && { defaultBrowser }) },
                });
                if (res.error) return setError(errorMessage(res.error));
                await refresh();
              }}
            />
          </label>
        </div>
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('heal.setting')}</h2>
        <p className="mb-3 text-sm text-muted">{t('heal.settingHelp')}</p>
        <select
          aria-label={t('heal.setting')}
          className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
          value={project.selfHealing}
          disabled={!canWrite || project.archived}
          onChange={async (e) => {
            const res = await api.PATCH('/api/v1/projects/{projectId}', {
              params: { path: { projectId } },
              body: { selfHealing: e.target.value as 'off' | 'suggest' | 'heal' },
            });
            if (res.error) return setError(errorMessage(res.error));
            await refresh();
          }}
        >
          {(['heal', 'suggest', 'off'] as const).map((m) => (
            <option key={m} value={m}>
              {t(`heal.mode.${m}` as MessageKey)}
            </option>
          ))}
        </select>
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('testid.setting')}</h2>
        <p className="mb-3 text-sm text-muted">{t('testid.settingHelp')}</p>
        <input
          aria-label={t('testid.setting')}
          list="test-id-attributes"
          className="w-64 rounded-md border border-border bg-surface px-3 py-2 text-sm"
          defaultValue={project.testIdAttribute}
          key={project.testIdAttribute}
          disabled={!canWrite || project.archived}
          onBlur={async (e) => {
            const value = e.target.value.trim();
            if (!value || value === project.testIdAttribute) return;
            setError(undefined);
            const res = await api.PATCH('/api/v1/projects/{projectId}', {
              params: { path: { projectId } },
              body: { testIdAttribute: value },
            });
            if (res.error) {
              e.target.value = project.testIdAttribute;
              return setError(errorMessage(res.error));
            }
            await refresh();
          }}
        />
        <datalist id="test-id-attributes">
          {['data-testid', 'data-cy', 'data-qa', 'data-test'].map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('projects.archiveTitle')}</h2>
        <p className="mb-3 text-sm text-muted">{t('projects.archiveHelp')}</p>
        {canArchive ? (
          <Button variant="destructive" onClick={toggleArchive}>
            {project.archived ? t('projects.unarchive') : t('projects.archive')}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t('projects.archiveOnlyAdmin')}</p>
        )}
      </Card>
      <Card>
        <h2 className="mb-1 font-medium">{t('projects.deleteTitle')}</h2>
        <p className="mb-3 text-sm text-muted">{t('projects.deleteHelp')}</p>
        {canDelete ? (
          <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
            {t('projects.delete')}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t('projects.deleteOnlyAdmin')}</p>
        )}
        <ConfirmationDialog
          open={confirmDelete}
          danger
          title={t('projects.deleteConfirmTitle', { name: project.name })}
          confirmLabel={t('projects.deleteConfirm')}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={deleteProject}
        >
          {t('projects.deleteWarning')}
        </ConfirmationDialog>
      </Card>
    </div>
  );
}
