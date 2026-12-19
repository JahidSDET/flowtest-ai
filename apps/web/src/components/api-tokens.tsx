'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { Command } from '@/components/connect-claude';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** The two choices people see. Older tokens may hold other combinations; they show a matching label. */
type Access = 'read' | 'write';
const ACCESS_SCOPES = {
  read: ['read'],
  // Read and write also lets the token run tests, so a token that can change tests can always check them.
  write: ['read', 'write', 'run'],
} as const;

function accessLabel(scopes: readonly string[]): string {
  if (scopes.includes('write')) return t('tok.access.write');
  if (scopes.includes('read') && scopes.includes('run')) return t('tok.access.readRun');
  if (scopes.includes('read')) return t('tok.access.read');
  return t('tok.access.run');
}

/** Create and revoke API tokens for CI jobs. Owners and Admins only (the page checks). */
export function ApiTokens({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [showRevoked, setShowRevoked] = useState(false);
  const list = useQuery({
    queryKey: ['api-tokens', orgId, showRevoked],
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/api-tokens', {
          params: { path: { orgId }, query: { includeRevoked: showRevoked ? 'true' : 'false' } },
        })
      ).data?.items ?? [],
  });
  const [name, setName] = useState('');
  const [access, setAccess] = useState<Access>('read');
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const projects = useQuery({
    queryKey: ['projects', 'token-form'],
    queryFn: async () =>
      (await api.GET('/api/v1/projects', { params: { query: {} } })).data?.items ?? [],
  });
  const [fresh, setFresh] = useState<string>();
  const [error, setError] = useState<string>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['api-tokens', orgId] });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/organizations/{orgId}/api-tokens', {
      params: { path: { orgId } },
      body: { name, scopes: [...ACCESS_SCOPES[access]], projectIds },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setFresh(res.data.token);
    setName('');
    setProjectIds([]);
    await refresh();
  }
  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('tok.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('tok.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      {fresh && (
        <div role="status" className="mb-3 space-y-1.5 rounded border border-border p-2 text-sm">
          <p>{t('tok.shownOnce')}</p>
          <Command text={fresh} label={t('tok.copy')} />
        </div>
      )}
      <label className="mb-2 flex min-h-8 items-center gap-2 text-sm">
        <input
          className="h-6 w-6"
          type="checkbox"
          checked={showRevoked}
          onChange={(e) => setShowRevoked(e.target.checked)}
        />
        {t('tok.showRevoked')}
      </label>
      <ul className="mb-3 divide-y divide-border">
        {(list.data ?? []).map((k) => (
          <li key={k.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <span className="font-medium">{k.name}</span>
            <code className="text-muted">{k.prefix}…</code>
            <span className="text-xs text-muted">
              {accessLabel(k.scopes)} ·{' '}
              {k.projectIds.length === 0
                ? t('tok.allProjects')
                : t('tok.limited', { count: String(k.projectIds.length) })}
            </span>
            <span className="text-xs text-muted">
              {k.revoked
                ? t('tok.revoked')
                : k.lastUsedAt
                  ? k.lastClient
                    ? t('tok.lastUsedClaude', {
                        when: new Date(k.lastUsedAt).toLocaleString(),
                        tool: k.lastClient.replace(/^mcp\/?/, '') || 'connector',
                      })
                    : t('tok.lastUsed', { when: new Date(k.lastUsedAt).toLocaleString() })
                  : t('tok.neverUsed')}
            </span>
            {!k.revoked && (
              <Button
                variant="destructive"
                className="ml-auto"
                onClick={async () => {
                  if (!confirm(t('tok.confirmRevoke', { name: k.name }))) return;
                  await api.DELETE('/api/v1/api-tokens/{tokenId}', {
                    params: { path: { tokenId: k.id } },
                  });
                  await refresh();
                }}
              >
                {t('tok.revoke')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={create} className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <Field
            label={t('tok.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <fieldset className="basis-full text-sm">
          <legend className="mb-1 font-medium">{t('tok.scopes')}</legend>
          {(['read', 'write'] as const).map((a) => (
            <label key={a} className="flex min-h-8 items-center gap-2">
              <input
                className="h-6 w-6"
                type="radio"
                name="token-access"
                checked={access === a}
                onChange={() => setAccess(a)}
              />
              {t(`tok.choice.${a}`)}
            </label>
          ))}
        </fieldset>
        {(projects.data?.length ?? 0) > 1 && (
          <fieldset className="basis-full text-sm">
            <legend className="mb-1 font-medium">{t('tok.projects')}</legend>
            <label className="flex min-h-8 items-center gap-2 font-medium">
              <input
                className="h-6 w-6"
                type="checkbox"
                checked={projectIds.length === 0}
                onChange={() => setProjectIds([])}
              />
              {t('tok.allProjects')}
            </label>
            {projects.data!.map((p) => (
              <label key={p.id} className="flex min-h-8 items-center gap-2">
                <input
                  className="h-6 w-6"
                  type="checkbox"
                  checked={projectIds.includes(p.id)}
                  onChange={(e) =>
                    setProjectIds(
                      e.target.checked
                        ? [...projectIds, p.id]
                        : projectIds.filter((x) => x !== p.id),
                    )
                  }
                />
                {p.name}
              </label>
            ))}
          </fieldset>
        )}
        <Button type="submit">{t('tok.create')}</Button>
      </form>
    </Card>
  );
}
