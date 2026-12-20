'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, ArrowLeftRight, Server, Users, type LucideIcon } from 'lucide-react';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ErrorNote } from '@/components/form';
import { RunHealth } from '@/components/run-health';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

/** One folder-style card, the same look as the suite cards. */
function AdminCard({
  href,
  icon: Icon,
  title,
  help,
  meta,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  help: string;
  meta?: string;
}) {
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-border bg-surface shadow-card">
      <Link
        href={href}
        className="flex min-w-0 flex-1 flex-col gap-2 rounded-card p-4 hover:bg-soft"
      >
        <span className="inline-flex items-center gap-2 break-words font-medium">
          <Icon aria-hidden className="size-4 shrink-0 text-muted" />
          {title}
        </span>
        <span className="text-sm text-muted">{help}</span>
        {meta && <span className="text-sm text-muted">{meta}</span>}
      </Link>
    </li>
  );
}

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
          <AdminCard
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
            <AdminCard
              href="/admin/audit"
              icon={ClipboardList}
              title={t('audit.title')}
              help={t('audit.cardHelp')}
            />
          )}
          <AdminCard
            href="/admin/transfer"
            icon={ArrowLeftRight}
            title={t('transfer.title')}
            help={t('transfer.cardHelp')}
          />
          <AdminCard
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
          <RunHealth orgId={me.organization.id} />
        </div>
      )}
    </div>
  );
}
