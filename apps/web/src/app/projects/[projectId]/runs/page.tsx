'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { RUN_STATUSES, type RunStatus } from '@flowtest/contracts';
import { Button, Card } from '@/components/form';
import { RunStatusBadge } from '@/components/run-status';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const projectId = useProjectId();
  const [status, setStatus] = useState<RunStatus | ''>('');
  const q = useInfiniteQuery({
    queryKey: ['project-runs', projectId, status],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await api.GET('/api/v1/projects/{projectId}/runs', {
        params: {
          path: { projectId },
          query: { ...(status && { status }), ...(pageParam && { cursor: pageParam }), limit: 25 },
        },
      });
      return res.data ?? { items: [], nextCursor: null };
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Keep fresh while anything is still going.
    refetchInterval: (s) =>
      s.state.data?.pages.some((p) =>
        p.items.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING'),
      )
        ? 3000
        : false,
  });
  const runs = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <label className="block text-sm font-medium">
        {t('runs.filterStatus')}{' '}
        <select
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as RunStatus | '')}
        >
          <option value="">{t('runs.filterAll')}</option>
          {RUN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`runs.status.${s}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <Card>
        {!q.isLoading && runs.length === 0 && (
          <p className="text-sm text-muted">{t('runs.historyEmpty')}</p>
        )}
        <ul className="divide-y divide-border">
          {runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <RunStatusBadge status={r.status} />
              <Link
                href={`/projects/${projectId}/tests/${r.testId}`}
                className="font-medium hover:underline"
              >
                {r.testName}
              </Link>
              <span className="text-muted">{new Date(r.createdAt).toLocaleString()}</span>
              <span className="text-muted">
                {r.browser} · {r.environmentName ?? '-'}
                {r.startedByName ? ` · ${r.startedByName}` : ''}
              </span>
              <Link href={`/projects/${projectId}/runs/${r.id}`} className="ml-auto underline">
                {t('runs.open')}
              </Link>
            </li>
          ))}
        </ul>
        {q.hasNextPage && (
          <Button variant="plain" className="mt-3" onClick={() => q.fetchNextPage()}>
            {t('runs.loadMore')}
          </Button>
        )}
      </Card>
    </div>
  );
}
