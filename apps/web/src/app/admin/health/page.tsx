'use client';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Card, ErrorNote } from '@/components/form';
import { useSystemHealth } from '@/components/system-health';
import { t } from '@/lib/i18n';
import { useCan, useMe } from '@/lib/session';
import { timeAgo } from '@/lib/time';

const warn = 'text-amber-800 dark:text-amber-300';

/** Whether the test worker, database, backups and test queue are all fine. */
export default function Page() {
  const me = useMe().data;
  const allowed = useCan('org.settings');
  const { h, s, servicesBad, backupBad, stuck } = useSystemHealth(me?.organization?.id, allowed);
  return (
    <div className="max-w-3xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.admin'), href: '/admin' },
          { label: t('health.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('health.title')}</h1>
      {me && !allowed && <ErrorNote>{t('admin.denied')}</ErrorNote>}
      {allowed && h && (
        <>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('health.services')}</h2>
            <p role="status" className={`text-sm ${servicesBad ? warn : 'text-muted'}`}>
              {servicesBad ? t('admin.statusBad') : t('admin.statusOk')}
            </p>
          </Card>
          <Card>
            <h2 className="mb-2 text-base font-medium">{t('health.backups')}</h2>
            <p
              role="status"
              data-testid="backup-status"
              className={`text-sm ${backupBad ? warn : 'text-muted'}`}
            >
              {h.backup.lastBackupAt
                ? t(h.backup.status === 'ok' ? 'admin.backupOk' : 'admin.backupOld', {
                    when: timeAgo(h.backup.lastBackupAt),
                  })
                : t('admin.backupNone')}
            </p>
          </Card>
          {s && (
            <Card>
              <h2 className="mb-2 text-base font-medium">{t('health.queue')}</h2>
              <p className="text-sm text-muted">
                {t('runs.healthQueued', { n: String(s.queued) })} ·{' '}
                {t('runs.healthRunning', { n: String(s.running) })}
              </p>
              {stuck && (
                <p role="status" className={`mt-1 text-sm ${warn}`}>
                  {t('runs.healthOldest', { n: String(s.oldestQueuedSeconds) })}
                </p>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
