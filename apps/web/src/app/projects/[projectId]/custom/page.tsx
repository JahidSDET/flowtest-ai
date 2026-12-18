'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CustomEditor } from '@/components/custom-editor';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCustomItems, useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Kind = 'step' | 'check';

function Section({
  kind,
  projectId,
  canManage,
  selected,
  onSelect,
}: {
  kind: Kind;
  projectId: string;
  canManage: boolean;
  selected?: string | undefined;
  onSelect: (id: string | undefined) => void;
}) {
  const qc = useQueryClient();
  const items = (useCustomItems(projectId, 'include').data ?? []).filter((i) => i.kind === kind);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();

  async function create() {
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/custom-items', {
      params: { path: { projectId } },
      body: { kind, name },
    });
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['custom-items', projectId] });
    setName('');
    setAdding(false);
    onSelect(res.data.id);
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">
          {kind === 'step' ? t('custom.stepsTitle') : t('custom.checksTitle')}
        </h3>
        {canManage && !adding && (
          <Button className="ml-auto" variant="plain" onClick={() => setAdding(true)}>
            {kind === 'step' ? t('custom.newStep') : t('custom.newCheck')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted">
        {kind === 'step' ? t('custom.stepsHint') : t('custom.checksHint')}
      </p>
      <ErrorNote>{error}</ErrorNote>
      {adding && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="block flex-1 text-sm font-medium">
            {t('custom.name')}
            <input
              className="mt-1 w-full rounded-control border border-border bg-surface px-3 py-2 text-sm"
              value={name}
              maxLength={120}
              placeholder={t('custom.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button disabled={!name.trim()} onClick={() => void create()}>
            {t('custom.create')}
          </Button>
          <Button variant="plain" onClick={() => setAdding(false)}>
            {t('common.cancel')}
          </Button>
        </form>
      )}
      {items.length === 0 && !adding && <p className="text-sm text-muted">{t('custom.none')}</p>}
      <ul className="divide-y divide-border">
        {items.map((i) => (
          <li key={i.id}>
            <button
              type="button"
              aria-pressed={selected === i.id}
              onClick={() => onSelect(selected === i.id ? undefined : i.id)}
              className={`flex w-full items-center gap-2 px-2 py-2 text-left text-sm hover:bg-soft ${selected === i.id ? 'bg-soft' : ''}`}
            >
              <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
              <span className="shrink-0 text-xs text-muted">
                {i.archived
                  ? t('custom.archivedBadge')
                  : i.currentVersion > 0
                    ? t('custom.published', { n: String(i.currentVersion) })
                    : t('custom.draftOnly')}
                {i.currentVersion > 0 && i.hasDraft ? ` · ${t('custom.draft')}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Runs > Create steps and checks: write your own steps and checks, test them, and add them for tests to use. */
export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const canManage = useCan('custom.manage') && !project?.archived;
  const [selected, setSelected] = useState<string>();
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">{t('custom.title')}</h2>
      <p className="max-w-3xl text-sm text-muted">{t('custom.intro')}</p>
      {!canManage && <p className="text-sm text-muted">{t('custom.ownersOnly')}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          kind="step"
          projectId={projectId}
          canManage={canManage}
          selected={selected}
          onSelect={setSelected}
        />
        <Section
          kind="check"
          projectId={projectId}
          canManage={canManage}
          selected={selected}
          onSelect={setSelected}
        />
      </div>
      {selected && (
        <CustomEditor
          key={selected}
          itemId={selected}
          projectId={projectId}
          canManage={canManage}
        />
      )}
    </div>
  );
}
