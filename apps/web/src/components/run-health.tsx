'use client';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

/** Queue and worker health for admins: is anything stuck waiting? */
export function RunHealth({ orgId }: { orgId: string }) {
  const q = useQuery({
    queryKey: ['run-stats', orgId],
    queryFn: async () =>
      (await api.GET('/api/v1/organizations/{orgId}/run-stats', { params: { path: { orgId } } }))
        .data,
    refetchInterval: 10_000,
  });
  const d = q.data;
  if (!d) return null;
  return (
    <Card>
      <h2 className="mb-3 font-medium">{t('runs.health')}</h2>
      <ul className="space-y-1 text-sm">
        <li>
          {t('runs.healthQueued', { n: String(d.queued) })} ·{' '}
          {t('runs.healthRunning', { n: String(d.running) })}
        </li>
        {d.oldestQueuedSeconds !== null && d.oldestQueuedSeconds > 60 && (
          <li role="status" className="text-amber-800 dark:text-amber-300">
            {t('runs.healthOldest', { n: String(d.oldestQueuedSeconds) })}
          </li>
        )}
        <li>
          {t('runs.healthDay', {
            total: String(d.last24h.total),
            passed: String(d.last24h.passed),
            failed: String(d.last24h.failed),
            error: String(d.last24h.error),
          })}
        </li>
        {d.last24h.averageSeconds !== null && (
          <li>{t('runs.healthAverage', { n: String(d.last24h.averageSeconds) })}</li>
        )}
      </ul>
    </Card>
  );
}
