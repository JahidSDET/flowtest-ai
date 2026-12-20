'use client';
import Link from 'next/link';
import { CiSection } from '@/components/ci-templates-section';
import { Card } from '@/components/form';
import { buttonClass } from '@/components/form';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';

export default function Page() {
  const projectId = useProjectId();
  return (
    <div className="max-w-4xl space-y-4">
      <Link href={`/projects/${projectId}/integrations`} className="text-sm underline">
        {t('int.backHub')}
      </Link>
      <h2 className="text-xl font-semibold">{t('int.gitTitle')}</h2>
      <Card>
        <h3 className="mb-1 font-medium">{t('int.gitPushTitle')}</h3>
        <p className="mb-3 text-sm text-muted">{t('int.gitPushHelp')}</p>
        <Link href={`/projects/${projectId}/git`} className={buttonClass('secondary')}>
          {t('int.gitPushOpen')}
        </Link>
      </Card>
      <CiSection projectId={projectId} />
    </div>
  );
}
