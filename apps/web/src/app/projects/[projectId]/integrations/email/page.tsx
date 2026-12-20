'use client';
import Link from 'next/link';
import { NotificationChannels } from '@/components/notification-channels';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';

export default function Page() {
  const projectId = useProjectId();
  return (
    <div className="max-w-4xl space-y-4">
      <Link href={`/projects/${projectId}/integrations`} className="text-sm underline">
        {t('int.backHub')}
      </Link>
      <h2 className="text-xl font-semibold">{t('int.emailTitle')}</h2>
      <NotificationChannels projectId={projectId} only="email" />
    </div>
  );
}
