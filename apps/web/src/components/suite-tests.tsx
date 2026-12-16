'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ErrorNote } from '@/components/form';
import { StatusBadge } from '@/components/ui/status-badge';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** The tests of one suite (or the ones in no suite), loaded when the group is opened. */
export function SuiteTests({ projectId, suiteId }: { projectId: string; suiteId: string }) {
  const q = useQuery({
    queryKey: ['suite-tests', projectId, suiteId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId }, query: { suiteId, archived: 'exclude', limit: 100 } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data.items;
    },
  });
  if (q.isPending) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (q.isError) return <ErrorNote>{t('common.tryAgain')}</ErrorNote>;
  if (q.data.length === 0) return <p className="text-sm text-muted">{t('suites.noTests')}</p>;
  return (
    <ul className="divide-y divide-border">
      {q.data.map((x) => (
        <li key={x.id} className="flex items-center justify-between gap-3 py-2">
          <Link
            href={`/projects/${projectId}/tests/${x.id}`}
            className="min-w-0 break-words text-sm font-medium underline"
          >
            {x.name}
          </Link>
          <StatusBadge tone={x.status === 'READY' ? 'ok' : 'neutral'}>
            {t(`status.${x.status}` as MessageKey)}
          </StatusBadge>
        </li>
      ))}
    </ul>
  );
}
