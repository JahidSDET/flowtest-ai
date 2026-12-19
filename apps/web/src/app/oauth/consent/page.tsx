'use client';
import { Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, ErrorNote } from '@/components/form';
import { StatusBadge } from '@/components/ui/status-badge';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage, useMe } from '@/lib/session';

type Scope = 'read' | 'write' | 'run';
const ERRORS = new Set(['unknown_app', 'bad_redirect', 'server_error']);

/**
 * Consent screen for OAuth sign-in (Claude on the web or a phone). Shows the app's own name only as
 * "calls itself", the exact host the browser returns to, and lets the person allow less than was asked.
 * Nothing is granted until Allow is pressed; Deny sends the app an access_denied answer.
 */
export default function ConsentPage() {
  return (
    <Suspense fallback={<p role="status">{t('oauth.loading')}</p>}>
      <Consent />
    </Suspense>
  );
}

function Consent() {
  const router = useRouter();
  const me = useMe();
  // Read on every render: after signing in, the page is reached by a client-side navigation.
  const params = useSearchParams();
  const requestId = params.get('request');
  const failure = params.get('error');

  useEffect(() => {
    if (me.data === null && requestId)
      router.replace(`/sign-in?next=${encodeURIComponent(`/oauth/consent?request=${requestId}`)}`);
  }, [me.data, requestId, router]);

  const consent = useQuery({
    queryKey: ['oauth-consent', requestId],
    enabled: Boolean(requestId && me.data),
    retry: false,
    queryFn: async () => {
      const res = await api.GET('/api/v1/oauth/requests/{requestId}', {
        params: { path: { requestId: requestId! } },
      });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
  });

  const [scopes, setScopes] = useState<Scope[]>();
  const [allProjects, setAllProjects] = useState(true);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const chosen = scopes ?? consent.data?.scopes ?? [];

  async function decide(approve: boolean) {
    setError(undefined);
    if (approve && chosen.length === 0) return setError(t('oauth.chooseScope'));
    if (approve && !allProjects && projectIds.length === 0)
      return setError(t('oauth.chooseProject'));
    setBusy(true);
    const res = await api.POST('/api/v1/oauth/requests/{requestId}/decision', {
      params: { path: { requestId: requestId! } },
      body: { approve, scopes: approve ? chosen : [], projectIds: allProjects ? [] : projectIds },
    });
    if (!res.data) {
      setBusy(false);
      return setError(errorMessage(res.error));
    }
    setLeaving(true);
    // The server built this address from the app's registered return address only.
    window.location.assign(res.data.redirectTo);
  }

  if (failure || !requestId) {
    const key = (
      ERRORS.has(failure ?? '') ? `oauth.err.${failure}` : 'oauth.err.gone'
    ) as MessageKey;
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-semibold">{t('oauth.title')}</h1>
        <ErrorNote>{t(key)}</ErrorNote>
      </div>
    );
  }
  if (leaving) return <p role="status">{t('oauth.redirecting')}</p>;
  if (consent.isError)
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-semibold">{t('oauth.title')}</h1>
        <ErrorNote>{consent.error.message}</ErrorNote>
      </div>
    );
  const c = consent.data;
  if (!c) return <p role="status">{t('oauth.loading')}</p>;

  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t('oauth.title')}</h1>
      <p>{t('oauth.callsItself', { name: c.client.name, org: c.organization.name })}</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <code className="rounded bg-soft px-2 py-1 font-mono">{c.client.redirectHost}</code>
        {c.client.known && <StatusBadge tone="ok">{t('oauth.known')}</StatusBadge>}
      </div>
      <p className="text-sm text-muted">{t('oauth.returnsTo', { host: c.client.redirectHost })}</p>
      {!c.client.known && (
        <p role="alert" className="rounded border border-bad p-2 text-sm">
          {t('oauth.unknown', { host: c.client.redirectHost })}
        </p>
      )}
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium">{t('oauth.mayDo')}</legend>
        {c.scopes.map((s) => (
          <label key={s} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(s)}
              onChange={() => setScopes(toggle(chosen, s))}
            />
            {t(`oauth.scope.${s}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium">{t('oauth.projects')}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="projects"
            checked={allProjects}
            onChange={() => setAllProjects(true)}
          />
          {t('oauth.allProjects')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="projects"
            checked={!allProjects}
            onChange={() => setAllProjects(false)}
          />
          {t('oauth.someProjects')}
        </label>
        {!allProjects && (
          <div className="ml-6 max-h-40 space-y-1 overflow-y-auto">
            {c.projects.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={projectIds.includes(p.id)}
                  onChange={() => setProjectIds(toggle(projectIds, p.id))}
                />
                {p.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <p className="text-xs text-muted">{t('oauth.roleNote', { role: c.role })}</p>
      <p className="text-xs text-muted">{t('oauth.expiry', { days: String(c.grantDays) })}</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex gap-2">
        <Button onClick={() => decide(true)} disabled={busy}>
          {t('oauth.allow')}
        </Button>
        <Button variant="secondary" onClick={() => decide(false)} disabled={busy}>
          {t('oauth.deny')}
        </Button>
      </div>
    </div>
  );
}
