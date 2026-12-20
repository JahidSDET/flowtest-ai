'use client';
import Link from 'next/link';
import { can } from '@flowtest/contracts';
import { Card } from '@/components/form';
import { ConnectToClaude } from '@/components/connect-claude';
import { ConnectedApps } from '@/components/connected-apps';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';
import { useMe } from '@/lib/session';

export default function Page() {
  const projectId = useProjectId();
  const me = useMe().data;
  const isAdmin = !!me?.organization && me.role !== null && can(me.role, 'audit.view');
  return (
    <div className="max-w-4xl space-y-4">
      <Link href={`/projects/${projectId}/integrations`} className="text-sm underline">
        {t('int.backHub')}
      </Link>
      <h2 className="text-xl font-semibold">{t('int.claudeTitle')}</h2>
      <p className="text-sm text-muted">{t('int.claudeIntro')}</p>
      {me?.organization && isAdmin && <ConnectToClaude orgId={me.organization.id} />}
      {me && !isAdmin && me.role !== null && (
        <Card>
          <ConnectedApps canManageOthers={false} />
        </Card>
      )}
    </div>
  );
}
