'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '@/components/ui/empty-state';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProject, useProjectId, useStepGroups } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

export default function Page() {
  const projectId = useProjectId();
  const router = useRouter();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const groups = useStepGroups(projectId, 'include');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string>();

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/step-groups', {
      params: { path: { projectId } },
      body: { name, description: description || null },
    });
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['step-groups', projectId] });
    router.push(`/projects/${projectId}/step-groups/${res.data.id}`);
  }

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t('groups.title')}</h2>
      <p className="max-w-3xl text-sm text-muted">{t('groups.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Card>
          {groups.data?.length === 0 && (
            <EmptyState
              title={t('groups.emptyTitle')}
              action={
                canWrite && (
                  <a
                    href="#groups-new"
                    className="inline-block rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-contrast"
                  >
                    {t('groups.emptyAction')}
                  </a>
                )
              }
            >
              {t('groups.empty')} {t('groups.emptyExample')}
            </EmptyState>
          )}
          <ul className="divide-y divide-border">
            {groups.data?.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <Link
                    href={`/projects/${projectId}/step-groups/${g.id}`}
                    className="font-medium underline"
                  >
                    {g.name}
                  </Link>
                  {g.archived && (
                    <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">
                      {t('groups.archivedBadge')}
                    </span>
                  )}
                  {g.description && (
                    <span className="block text-sm text-muted">{g.description}</span>
                  )}
                </span>
                <span className="text-sm text-muted">
                  {t('groups.stepCount', { n: String(g.stepCount) })}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        {canWrite && (
          <Card id="groups-new" className="scroll-mt-16">
            <h3 className="mb-3 font-medium">{t('groups.new')}</h3>
            <form onSubmit={create} className="space-y-3">
              <Field
                label={t('groups.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <Field
                label={t('groups.description')}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Button type="submit">{t('groups.create')}</Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
