'use client';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { PlaywrightImport } from '@/components/playwright-import';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { useCan } from '@/lib/session';

export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: t('pwimport.title') },
        ]}
      />
      <h2 className="text-xl font-semibold">{t('pwimport.title')}</h2>
      {project?.kind === 'API' ? (
        <p className="text-sm text-muted">{t('pwimport.apiProject')}</p>
      ) : canWrite ? (
        <PlaywrightImport projectId={projectId} />
      ) : (
        <p className="text-sm text-muted">{t('pwimport.readOnly')}</p>
      )}
    </div>
  );
}
