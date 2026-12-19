'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { AUDIT_ACTIONS, can } from '@flowtest/contracts';
import { Button, Card } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useMe } from '@/lib/session';

/** Who did what in this workspace. Collapsed until you open it, so Settings stays tidy. */
export function AuditCard({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const me = useMe().data;
  const orgId = me?.organization?.id;
  const allowed = !!me?.role && can(me.role, 'audit.view');
  const [open, setOpen] = useState(defaultOpen);
  const [action, setAction] = useState('');
  const log = useInfiniteQuery({
    queryKey: ['audit', orgId, action],
    enabled: !!orgId && allowed && open,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const res = await api.GET('/api/v1/organizations/{orgId}/audit-events', {
        params: {
          path: { orgId: orgId! },
          query: { ...(action && { action }), ...(pageParam && { cursor: pageParam }) },
        },
      });
      return res.data ?? { items: [], nextCursor: null };
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  if (!allowed) return null;
  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <Card>
      <h2 className="font-medium" id="audit-title">
        <button
          type="button"
          id="audit"
          aria-expanded={open}
          aria-controls="audit-panel"
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 text-left"
        >
          <Chevron aria-hidden className="size-4 shrink-0" />
          {t('audit.title')}
        </button>
      </h2>
      {open && (
        <div id="audit-panel" className="mt-3 space-y-3">
          <p className="text-sm text-muted">{t('audit.intro')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="audit-filter" className="text-sm font-medium">
              {t('audit.filter')}
            </label>
            <select
              id="audit-filter"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="min-w-0 max-w-full rounded-md border border-border bg-surface px-2 py-1 text-sm"
            >
              <option value="">{t('audit.all')}</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          {log.isPending && <LoadingSkeleton label={t('common.loading')} rows={2} />}
          {log.isSuccess && rows.length === 0 && (
            <p className="text-sm text-muted">{t('common.noResults')}</p>
          )}
          {rows.length > 0 && (
            <ul className="divide-y divide-border text-sm">
              {rows.map((r) => (
                <li key={r.id} className="py-2">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <code className="break-all">{r.action}</code>
                    <span className="text-xs text-muted">
                      {new Date(r.createdAt).toLocaleString()}
                    </span>
                  </p>
                  <p className="text-muted">{r.actorName ?? '—'}</p>
                  {Object.keys(r.metadata).length > 0 && (
                    <p className="break-words text-xs text-muted">
                      {Object.entries(r.metadata)
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(', ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {log.hasNextPage && (
            <Button
              variant="secondary"
              onClick={() => log.fetchNextPage()}
              disabled={log.isFetchingNextPage}
            >
              {t('common.loadMore')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
