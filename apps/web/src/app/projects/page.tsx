'use client';
import { useSearchParams } from 'next/navigation';
import { ProjectHealthBadge } from '@/components/project-health';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { API_TESTING_ENABLED } from '@/lib/features';
import { errorMessage, useCan } from '@/lib/session';

export default function Page() {
  const qc = useQueryClient();
  const canWrite = useCan('projects.write');
  const canDelete = useCan('projects.delete');
  const toast = useToast();
  const [doomed, setDoomed] = useState<{ id: string; name: string }>();
  const [showArchived, setShowArchived] = useState(false);
  const newProject = useSearchParams().get('new') === '1';
  const [kind, setKind] = useState<'UI' | 'API'>('UI');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string>();
  const projects = useQuery({
    queryKey: ['projects', showArchived],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects', {
          params: { query: { status: showArchived ? 'all' : 'active' } },
        })
      ).data?.items ?? [],
  });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects', {
      body: { name, description: description || null, kind: API_TESTING_ENABLED ? kind : 'UI' },
    });
    if (res.error) return setError(errorMessage(res.error));
    setName('');
    setDescription('');
    setKind('UI');
    await qc.invalidateQueries({ queryKey: ['projects'] });
  }

  return (
    <div className="max-w-6xl space-y-4">
      <Breadcrumbs
        items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.projects') }]}
      />
      <h1 className="text-2xl font-semibold">{t('projects.title')}</h1>
      <p className="text-sm text-muted">{t('projects.intro')}</p>
      <ErrorNote>{error}</ErrorNote>

      <div className={canWrite ? 'grid items-start gap-6 lg:grid-cols-[20rem_1fr]' : ''}>
        {canWrite && (
          <Card className="lg:sticky lg:top-4">
            <h2 className="mb-4 font-medium">{t('projects.new')}</h2>
            <form onSubmit={create} className="space-y-4">
              <Field
                label={t('projects.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                // "New project" on the dashboard lands here ready to type.
                autoFocus={newProject}
                required
                maxLength={120}
              />
              <Field
                label={t('projects.description')}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              {API_TESTING_ENABLED && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{t('projects.kind')}</legend>
                  {(['UI', 'API'] as const).map((k) => (
                    <label
                      key={k}
                      className={`flex cursor-pointer items-start gap-2 rounded-control border p-2 text-sm ${kind === k ? 'border-primary bg-soft' : 'border-border'}`}
                    >
                      <input
                        type="radio"
                        name="project-kind"
                        className="mt-1"
                        checked={kind === k}
                        onChange={() => setKind(k)}
                      />
                      <span>
                        <span className="block font-medium">
                          {t(k === 'UI' ? 'projects.kind.ui' : 'projects.kind.api')}
                        </span>
                        <span className="block text-xs text-muted">
                          {t(k === 'UI' ? 'projects.kind.uiHint' : 'projects.kind.apiHint')}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              <Button type="submit">{t('projects.create')}</Button>
            </form>
          </Card>
        )}

        <div className="min-w-0 space-y-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            {t('projects.showArchived')}
          </label>

          {projects.data &&
            projects.data.filter((p) => API_TESTING_ENABLED || p.kind !== 'API').length === 0 && (
              <p className="text-muted">
                {canWrite ? t('projects.empty') : t('projects.emptyViewer')}
              </p>
            )}
          <ConfirmationDialog
            open={!!doomed}
            danger
            title={t('projects.deleteConfirmTitle', { name: doomed?.name ?? '' })}
            confirmLabel={t('projects.deleteConfirm')}
            onCancel={() => setDoomed(undefined)}
            onConfirm={async () => {
              const id = doomed?.id;
              setDoomed(undefined);
              if (!id) return;
              setError(undefined);
              const res = await api.DELETE('/api/v1/projects/{projectId}', {
                params: { path: { projectId: id } },
              });
              if (res.error) return setError(errorMessage(res.error));
              toast.success(t('projects.deleted'));
              await qc.invalidateQueries({ queryKey: ['projects'] });
            }}
          >
            {t('projects.deleteWarning')}
          </ConfirmationDialog>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-2">
            {projects.data
              ?.filter((p) => API_TESTING_ENABLED || p.kind !== 'API')
              .map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/projects/${p.id}`}
                    className="block rounded-lg border border-border bg-surface p-4 hover:border-primary"
                  >
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="min-w-0 break-words">{p.name}</span>
                      <span className="rounded-full border border-border px-2 py-0.5 text-xs font-normal">
                        {p.kind === 'API' ? t('projects.badge.api') : t('projects.badge.ui')}
                      </span>
                      <ProjectHealthBadge health={p.health} passRate={p.passRate} />
                      {p.archived && (
                        <span className="rounded-full border border-border px-2 py-0.5 text-xs font-normal">
                          {t('projects.archivedBadge')}
                        </span>
                      )}
                    </span>
                    {p.description && (
                      <span className="mt-1 block text-sm text-muted">{p.description}</span>
                    )}
                    <span className="mt-2 block text-xs text-muted">
                      {t('projects.counts', {
                        tests: String(p.testCount),
                        envs: String(p.environmentCount),
                      })}
                    </span>
                  </Link>
                  {canDelete && (
                    <div className="mt-1 text-right">
                      <Button
                        variant="ghostDanger"
                        onClick={() => setDoomed({ id: p.id, name: p.name })}
                      >
                        {t('projects.delete')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
