'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Card, ErrorNote } from '@/components/form';
import { AuditCard } from '@/components/audit-card';
import { MembersCard } from '@/components/members-card';
import { RunHealth } from '@/components/run-health';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';

type Light = 'ok' | 'warning' | 'problem' | 'unknown';
const TONE: Record<Light, string> = {
  ok: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200',
  warning: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  problem: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
  unknown: 'bg-background text-muted',
};

/** Colour and a word, never colour alone. */
function Status({ light }: { light: Light }) {
  return (
    <span
      className={`rounded-full border border-border px-2 py-0.5 text-xs font-medium ${TONE[light]}`}
    >
      {t(`health.light.${light}` as MessageKey)}
    </span>
  );
}

function Row({
  label,
  light,
  children,
}: {
  label: string;
  light?: Light;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div>
        <div className="font-medium">{label}</div>
        {children && <div className="text-sm text-muted">{children}</div>}
      </div>
      {light && <Status light={light} />}
    </li>
  );
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;

export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  const canAudit = useCan('audit.view');
  const q = useQuery({
    queryKey: ['system-health'],
    enabled: allowed,
    refetchInterval: 30_000,
    queryFn: async () => (await api.GET('/api/v1/admin/health')).data,
  });
  const h = q.data;
  return (
    <div className="max-w-3xl space-y-4">
      <Breadcrumbs items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.admin') }]} />
      <h1 className="text-2xl font-semibold">{t('health.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      <nav aria-label={t('nav.admin')} className="flex gap-4 text-sm">
        <Link href="#audit" className="underline">
          {t('nav.audit')}
        </Link>
        <Link href="/admin/transfer" className="underline">
          {t('transfer.title')}
        </Link>
        <Link href="#members" className="underline">
          {t('members.title')}
        </Link>
      </nav>
      {q.isError && <ErrorNote>{t('health.error')}</ErrorNote>}
      {h && (
        <Card>
          <ul className="divide-y divide-border">
            <Row label={t('health.version')}>
              {t('health.versionText', { version: h.version, name: h.instanceName })}
            </Row>
            <Row label={t('health.database')} light={h.database.status}>
              {t('health.migrations', { n: String(h.database.appliedMigrations) })}
              {h.database.pendingMigrations
                ? ` ${t('health.pending', { n: String(h.database.pendingMigrations) })}`
                : ''}
            </Row>
            <Row label={t('health.storage')} light={h.storage.status}>
              {h.storage.writable ? t('health.writable') : t('health.notWritable')}
              {h.storage.diskFreeBytes !== null && h.storage.diskTotalBytes !== null
                ? ` · ${t('health.disk', { free: gb(h.storage.diskFreeBytes), total: gb(h.storage.diskTotalBytes) })}`
                : ''}
            </Row>
            <Row label={t('health.worker')} light={h.worker.status}>
              {h.worker.status === 'ok' ? t('health.workerOk') : t('health.workerDown')}
            </Row>
            <Row label={t('health.encryption')} light={h.encryption.status}>
              {t('health.keyVersion', { n: String(h.encryption.keyVersion) })}
              {h.encryption.valuesOnOlderKey > 0
                ? ` · ${t('health.olderKey', { n: String(h.encryption.valuesOnOlderKey) })}`
                : ''}
            </Row>
            <Row label={t('health.email')}>
              {h.email.configured ? t('health.emailOn') : t('health.emailOff')}
            </Row>
            <Row label={t('health.license')}>
              {h.license.status === 'set' ? t('health.licenseSet') : t('health.licenseNone')}
            </Row>
          </ul>
        </Card>
      )}
      {me?.organization && allowed && <RunHealth orgId={me.organization.id} />}
      {me?.organization && allowed && (
        <div id="members" className="scroll-mt-16">
          <MembersCard />
        </div>
      )}
      {me?.organization && canAudit && (
        <div id="audit" className="scroll-mt-16">
          <AuditCard />
        </div>
      )}
    </div>
  );
}
