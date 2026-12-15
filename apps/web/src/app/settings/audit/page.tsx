'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AUDIT_ACTIONS, can } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useMe } from '@/lib/session';

export default function Page() {
  const me = useMe().data;
  const orgId = me?.organization?.id;
  const allowed = !!me?.role && can(me.role, 'audit.view');
  const [action, setAction] = useState('');
  const log = useInfiniteQuery({
    queryKey: ['audit', orgId, action],
    enabled: !!orgId && allowed,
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
  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="max-w-5xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.settings'), href: '/settings' },
          { label: t('nav.audit') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('audit.title')}</h1>
      {!allowed ? (
        <p className="text-muted">{t('audit.noAccess')}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t('audit.intro')}</p>
          <div className="flex items-center gap-2">
            <label htmlFor="audit-filter" className="text-sm font-medium">
              {t('audit.filter')}
            </label>
            <select
              id="audit-filter"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="rounded-md border border-border bg-surface px-2 py-1 text-sm"
            >
              <option value="">{t('audit.all')}</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <Card className="overflow-x-auto">
            {rows.length === 0 ? (
              <p className="text-sm text-muted">{t('common.noResults')}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-muted">
                    <th className="py-2">{t('audit.when')}</th>
                    <th>{t('audit.who')}</th>
                    <th>{t('audit.what')}</th>
                    <th>{t('audit.details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-border align-top">
                      <td className="py-2 whitespace-nowrap">
                        {new Date(r.createdAt).toLocaleString()}
                      </td>
                      <td>{r.actorName ?? '—'}</td>
                      <td>
                        <code>{r.action}</code>
                      </td>
                      <td className="text-muted">
                        {Object.entries(r.metadata)
                          .map(([k, v]) => `${k}: ${String(v)}`)
                          .join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {log.hasNextPage && (
            <Button
              variant="plain"
              onClick={() => log.fetchNextPage()}
              disabled={log.isFetchingNextPage}
            >
              {t('common.loadMore')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
