'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';
import { timeAgo } from '@/lib/time';

type App = {
  id: string;
  appName: string;
  redirectHost: string;
  known: boolean;
  personName: string | null;
  mine: boolean;
  scopes: ('read' | 'write' | 'run')[];
  projectIds: string[];
  lastUsedAt: string | null;
  lastClient: string | null;
  expiresAt: string;
};

/** Apps signed in with OAuth (Claude on the web or a phone). Disconnecting ends every token at once. */
export function ConnectedApps({ canManageOthers }: { canManageOthers: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<App>();
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ['connected-apps'],
    queryFn: async () => ((await api.GET('/api/v1/connected-apps')).data?.items ?? []) as App[],
  });
  const connectorUrl =
    typeof window === 'undefined' ? '/api/v1/mcp' : `${window.location.origin}/api/v1/mcp`;

  async function disconnect() {
    if (!target) return;
    setBusy(true);
    const res = await api.DELETE('/api/v1/connected-apps/{grantId}', {
      params: { path: { grantId: target.id } },
    });
    setBusy(false);
    if (res.response.status !== 204) return toast.error(errorMessage(res.error));
    toast.success(t('oauth.disconnected', { app: target.appName }));
    setTarget(undefined);
    await qc.invalidateQueries({ queryKey: ['connected-apps'] });
  }

  return (
    <div className="space-y-2">
      <h3 className="pt-2 font-medium">{t('oauth.apps')}</h3>
      <p className="text-xs text-muted">{t('oauth.appsHint')}</p>
      <p className="text-sm">{t('oauth.connectorUrl')}</p>
      <code className="block break-all rounded border border-border bg-soft p-2 text-xs">
        {connectorUrl}
      </code>
      <DataTable<App>
        caption={t('oauth.apps')}
        rows={list.data ?? []}
        rowKey={(a) => a.id}
        empty={<p className="text-sm text-muted">{t('oauth.appsEmpty')}</p>}
        columns={[
          {
            key: 'app',
            header: t('oauth.app'),
            primary: true,
            cell: (a) => (
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{a.appName}</span>
                <code className="text-xs text-muted">{a.redirectHost}</code>
                {a.known && <StatusBadge tone="ok">{t('oauth.known')}</StatusBadge>}
              </span>
            ),
          },
          {
            key: 'person',
            header: t('oauth.person'),
            hideBelow: 'md',
            cell: (a) => a.personName ?? '',
          },
          {
            key: 'access',
            header: t('oauth.access'),
            cell: (a) =>
              `${a.scopes.map((s) => t(`oauth.scope.${s}` as MessageKey)).join('; ')} (${
                a.projectIds.length
                  ? t('oauth.nProjects', { n: String(a.projectIds.length) })
                  : t('oauth.allProjectsShort')
              })`,
          },
          {
            key: 'used',
            header: t('oauth.lastUsed'),
            hideBelow: 'md',
            cell: (a) =>
              a.lastUsedAt
                ? `${timeAgo(a.lastUsedAt)}${a.lastClient ? ` (${a.lastClient})` : ''}`
                : t('oauth.never'),
          },
          {
            key: 'until',
            header: t('oauth.until'),
            hideBelow: 'lg',
            cell: (a) => new Date(a.expiresAt).toLocaleDateString(),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            cell: (a) =>
              a.mine || canManageOthers ? (
                <Button variant="plain" onClick={() => setTarget(a)}>
                  {t('oauth.disconnect')}
                </Button>
              ) : null,
          },
        ]}
      />
      <ConfirmationDialog
        open={Boolean(target)}
        title={t('oauth.disconnectTitle', { app: target?.appName ?? '' })}
        confirmLabel={t('oauth.disconnect')}
        danger
        busy={busy}
        onConfirm={disconnect}
        onCancel={() => setTarget(undefined)}
      >
        <p className="text-sm">{t('oauth.disconnectBody')}</p>
      </ConfirmationDialog>
    </div>
  );
}
