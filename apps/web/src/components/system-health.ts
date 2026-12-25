'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Health of the worker, database, backup and run queue, shared by Admin and System health. */
export function useSystemHealth(orgId: string | undefined, enabled: boolean) {
  const health = useQuery({
    queryKey: ['system-health'],
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => (await api.GET('/api/v1/admin/health')).data,
  });
  const stats = useQuery({
    queryKey: ['run-stats', orgId],
    enabled: enabled && !!orgId,
    refetchInterval: 30_000,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/run-stats', {
          params: { path: { orgId: orgId! } },
        })
      ).data,
  });
  const h = health.data;
  const s = stats.data;
  const servicesBad = !!h && (h.worker.status !== 'ok' || h.database.status !== 'ok');
  const backupBad = !!h && h.backup.status !== 'ok';
  const stuck = !!s && s.oldestQueuedSeconds !== null && s.oldestQueuedSeconds > 60;
  return { h, s, servicesBad, backupBad, stuck, problem: servicesBad || backupBad || stuck };
}
