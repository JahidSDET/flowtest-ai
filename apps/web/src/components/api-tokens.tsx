'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

const SCOPES = ['run', 'read', 'write'] as const;
type Scope = (typeof SCOPES)[number];

/** Create and revoke API tokens for CI jobs. Owners and Admins only (the page checks). */
export function ApiTokens({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['api-tokens', orgId],
    queryFn: async () =>
      (await api.GET('/api/v1/organizations/{orgId}/api-tokens', { params: { path: { orgId } } }))
        .data?.items ?? [],
  });
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Scope[]>(['run']);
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
    if (scopes.length === 0) return setError(t('tok.oneScope'));
    const res = await api.POST('/api/v1/organizations/{orgId}/api-tokens', {
      params: { path: { orgId } },
      body: { name, scopes, projectIds },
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
        <p role="status" className="mb-3 rounded border border-border p-2 text-sm">
          {t('tok.shownOnce')} <code className="break-all font-mono">{fresh}</code>
        </p>
      )}
      <ul className="mb-3 divide-y divide-border">
        {(list.data ?? []).map((k) => (
          <li key={k.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <span className="font-medium">{k.name}</span>
            <code className="text-muted">{k.prefix}…</code>
            <span className="text-xs text-muted">
              {k.scopes.map((s) => t(`tok.scope.${s}` as 'tok.scope.run')).join(', ')} ·{' '}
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
                variant="danger"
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
          {SCOPES.map((s) => (
            <label key={s} className="flex min-h-8 items-center gap-2">
              <input
                className="h-6 w-6"
                type="checkbox"
                checked={scopes.includes(s)}
                onChange={(e) =>
                  setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))
                }
              />
              {t(`tok.scope.${s}` as 'tok.scope.run')}
            </label>
          ))}
        </fieldset>
        {(projects.data?.length ?? 0) > 1 && (
          <fieldset className="basis-full text-sm">
            <legend className="mb-1 font-medium">{t('tok.projects')}</legend>
            <p className="mb-1 text-xs text-muted">{t('tok.allProjects')}</p>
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
