'use client';
import { useState } from 'react';
import { CustomEditor } from '@/components/custom-editor';
import { Button, Card } from '@/components/form';
import { t } from '@/lib/i18n';
import { useCustomItems, useProject, useProjectId } from '@/lib/library';
import { useCan } from '@/lib/session';

type Kind = 'step' | 'check';

function Section({
  kind,
  projectId,
  canManage,
  selected,
  onSelect,
  creating,
  onNew,
}: {
  kind: Kind;
  projectId: string;
  canManage: boolean;
  selected?: string | undefined;
  onSelect: (id: string | undefined) => void;
  creating: Kind | undefined;
  onNew: () => void;
}) {
  const items = (useCustomItems(projectId, 'include').data ?? []).filter((i) => i.kind === kind);

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">
          {kind === 'step' ? t('custom.stepsTitle') : t('custom.checksTitle')}
        </h3>
        {canManage && creating !== kind && (
          <Button className="ml-auto" variant="plain" onClick={onNew}>
            {kind === 'step' ? t('custom.newStep') : t('custom.newCheck')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted">
        {kind === 'step' ? t('custom.stepsHint') : t('custom.checksHint')}
      </p>
      {items.length === 0 && creating !== kind && (
        <p className="text-sm text-muted">{t('custom.none')}</p>
      )}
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
                {i.archived ? `${t('custom.archivedBadge')} · ` : ''}
                {i.currentVersion > 0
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

/** Steps and checks (main menu): write your own steps and checks, test them, and add them for tests to use. */
export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const canManage = useCan('custom.manage') && !project?.archived;
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState<Kind>();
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
          onSelect={(id) => {
            setCreating(undefined);
            setSelected(id);
          }}
          creating={creating}
          onNew={() => {
            setSelected(undefined);
            setCreating('step');
          }}
        />
        <Section
          kind="check"
          projectId={projectId}
          canManage={canManage}
          selected={selected}
          onSelect={(id) => {
            setCreating(undefined);
            setSelected(id);
          }}
          creating={creating}
          onNew={() => {
            setSelected(undefined);
            setCreating('check');
          }}
        />
      </div>
      {creating && (
        <CustomEditor
          key={`new-${creating}`}
          newKind={creating}
          projectId={projectId}
          canManage={canManage}
          onClose={() => setCreating(undefined)}
          onCreated={(id) => {
            setCreating(undefined);
            setSelected(id);
          }}
        />
      )}
      {selected && !creating && (
        <CustomEditor
          key={selected}
          itemId={selected}
          projectId={projectId}
          canManage={canManage}
          onClose={() => setSelected(undefined)}
        />
      )}
    </div>
  );
}
