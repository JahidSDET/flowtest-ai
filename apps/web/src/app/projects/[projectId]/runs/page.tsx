'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  const router = useRouter();
  const [status, setStatus] = useState<RunStatus | ''>('');
  const [picked, setPicked] = useState<string[]>([]);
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
      <div className="flex items-center gap-3">
        <Button
          variant="plain"
          disabled={picked.length !== 2}
          onClick={() => {
            const [x, y] = picked.map((id) => runs.find((r) => r.id === id)!);
            const [a, b] = x!.createdAt <= y!.createdAt ? [x!, y!] : [y!, x!];
            router.push(`/projects/${projectId}/runs/compare?a=${a.id}&b=${b.id}`);
          }}
        >
          {t('runs.compare')}
        </Button>
        {picked.length !== 2 && (
          <span className="text-xs text-muted">{t('runs.compareNeedTwo')}</span>
        )}
      </div>
      <Card>
        {!q.isLoading && runs.length === 0 && (
          <p className="text-sm text-muted">{t('runs.historyEmpty')}</p>
        )}
        <ul className="divide-y divide-border">
          {runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <input
                type="checkbox"
                aria-label={t('runs.compare')}
                checked={picked.includes(r.id)}
                onChange={(e) =>
                  setPicked(
                    e.target.checked
                      ? [...picked, r.id].slice(-2)
                      : picked.filter((x) => x !== r.id),
                  )
                }
              />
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
