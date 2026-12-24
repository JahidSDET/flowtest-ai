'use client';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, ArrowLeftRight, Server, Users } from 'lucide-react';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ErrorNote } from '@/components/form';
import { FolderCard } from '@/components/folder-card';
import { RunHealth } from '@/components/run-health';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';
import { timeAgo } from '@/lib/time';

export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  const canAudit = useCan('audit.view');
  const orgId = me?.organization?.id;
  const members = useQuery({
    queryKey: ['members', orgId],
    enabled: !!orgId && allowed,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/members', {
          params: { path: { orgId: orgId! } },
        })
      ).data?.items ?? [],
  });
  const invites = useQuery({
    queryKey: ['invitations', orgId],
    enabled: !!orgId && allowed,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/invitations', {
          params: { path: { orgId: orgId! } },
        })
      ).data?.items ?? [],
  });
  const health = useQuery({
    queryKey: ['system-health'],
    enabled: allowed,
    refetchInterval: 30_000,
    queryFn: async () => (await api.GET('/api/v1/admin/health')).data,
  });
  const pending = invites.data?.filter((i) => i.status === 'PENDING').length ?? 0;
  const h = health.data;
  const healthy = h && h.worker.status === 'ok' && h.database.status === 'ok';
  return (
    <div className="max-w-5xl space-y-4">
      <Breadcrumbs items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.admin') }]} />
      <h1 className="text-2xl font-semibold">{t('admin.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      {allowed && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <FolderCard
            href="/admin/members"
            icon={Users}
            title={t('members.title')}
            help={t('members.cardHelp')}
            meta={[
              members.data ? t('members.count', { n: String(members.data.length) }) : '',
              pending ? t('members.pendingCount', { n: String(pending) }) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          {canAudit && (
            <FolderCard
              href="/admin/audit"
              icon={ClipboardList}
              title={t('audit.title')}
              help={t('audit.cardHelp')}
            />
          )}
          <FolderCard
            href="/admin/transfer"
            icon={ArrowLeftRight}
            title={t('transfer.title')}
            help={t('transfer.cardHelp')}
          />
          <FolderCard
            href="/admin/install"
            icon={Server}
            title={t('install.title')}
            help={t('install.cardHelp')}
          />
        </ul>
      )}
      {me?.organization && allowed && (
        <div className="space-y-2">
          {h && (
            <p
              role="status"
              className={`text-sm ${healthy ? 'text-muted' : 'text-amber-800 dark:text-amber-300'}`}
            >
              {healthy ? t('admin.statusOk') : t('admin.statusBad')}
            </p>
          )}
          {h && (
            <p
              role="status"
              data-testid="backup-status"
              className={`text-sm ${h.backup.status === 'ok' ? 'text-muted' : 'text-amber-800 dark:text-amber-300'}`}
            >
              {h.backup.lastBackupAt
                ? t(h.backup.status === 'ok' ? 'admin.backupOk' : 'admin.backupOld', {
                    when: timeAgo(h.backup.lastBackupAt),
                  })
                : t('admin.backupNone')}
            </p>
          )}
          <RunHealth orgId={me.organization.id} />
        </div>
      )}
    </div>
  );
}
