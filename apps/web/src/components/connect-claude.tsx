'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field, buttonClass } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';
import { ConnectedApps } from '@/components/connected-apps';

export function Command({
  text,
  label,
  inline = false,
  readable = false,
}: {
  text: string;
  label?: string;
  /** Put the Copy button on the same line as the text instead of below it. */
  inline?: boolean;
  /** Wrap at spaces (for sentences) instead of anywhere (for commands and tokens). */
  readable?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={inline ? 'flex items-center gap-2' : 'space-y-1.5'}>
      <pre
        tabIndex={0}
        className={`whitespace-pre-wrap ${readable ? 'break-words' : 'break-all'} rounded border border-border bg-soft p-2 text-xs ${inline ? 'min-w-0 flex-1' : ''}`}
      >
        <code>{text}</code>
      </pre>
      <div className="flex justify-end">
        <Button
          className={inline ? 'shrink-0' : ''}
          variant={inline ? 'secondary' : 'primary'}
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? t('claude.copied') : (label ?? t('claude.copy'))}
        </Button>
      </div>
    </div>
  );
}

/** One place to set up Claude Code or Claude Desktop: download, token, paste-ready commands. Owners and Admins. */
export function ConnectToClaude({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [address, setAddress] = useState(() =>
    typeof window === 'undefined' ? '' : window.location.origin,
  );
  const [assistant, setAssistant] = useState<'claude' | 'codex'>('claude');
  // Opening the page on localhost starts on the "On this computer" tab.
  const [where, setWhere] = useState<'online' | 'local'>(() =>
    typeof window !== 'undefined' && /^(localhost|127\.|\[::1\])/.test(window.location.hostname)
      ? 'local'
      : 'online',
  );
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<string>();
  const [test, setTest] = useState<{ ok: boolean; text: string }>();
  const [testing, setTesting] = useState(false);

  /** Calls the connector the way Claude does (initialize, then list tools), from this browser. */
  async function runTest() {
    setTesting(true);
    setTest(undefined);
    const base = address.replace(/\/+$/, '');
    const call = (id: number, method: string, auth?: string) =>
      fetch(`${base}/api/v1/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(auth && { Authorization: `Bearer ${auth}` }),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params: {} }),
      });
    try {
      const first = await call(1, 'tools/list', token);
      if (first.status === 401 && !token) setTest({ ok: true, text: t('claude.testReachable') });
      else if (first.status === 401) setTest({ ok: false, text: t('claude.testBadToken') });
      else if (!first.ok) setTest({ ok: false, text: t('claude.testUnreachable', { url: base }) });
      else {
        const body = (await first.json()) as { result?: { tools?: unknown[] } };
        setTest({
          ok: true,
          text: t('claude.testOk', { n: String(body.result?.tools?.length ?? 0) }),
        });
      }
    } catch {
      setTest({ ok: false, text: t('claude.testUnreachable', { url: base }) });
    }
    setTesting(false);
  }

  async function create() {
    setError(undefined);
    const res = await api.POST('/api/v1/organizations/{orgId}/api-tokens', {
      params: { path: { orgId } },
      body: {
        name: t('claude.tokenName', { date: new Date().toLocaleDateString() }),
        scopes: ['read', 'write', 'run'],
        projectIds: [],
      },
    });
    if (!res.data) return setError(errorMessage(res.error));
    setToken(res.data.token);
    await qc.invalidateQueries({ queryKey: ['api-tokens', orgId] });
  }

  const url = address.replace(/\/+$/, '');
  const isLocal =
    /^https?:\/\/(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url);
  const claudeCode = `claude mcp add flowtest -e FLOWTEST_URL=${url} -e FLOWTEST_TOKEN=${token ?? ''} -- node flowtest-mcp.mjs`;
  const remote = `claude mcp add --transport http flowtest ${url}/api/v1/mcp --header "Authorization: Bearer ${token ?? ''}"`;
  // OpenAI Codex reads the same connector: a token in an environment variable, or a sign-in with no token.
  const codexRemote = `export FLOWTEST_TOKEN=${token ?? ''}\ncodex mcp add flowtest --url ${url}/api/v1/mcp --bearer-token-env-var FLOWTEST_TOKEN`;
  const codexLocal = `codex mcp add flowtest --env FLOWTEST_URL=${url} --env FLOWTEST_TOKEN=${token ?? ''} -- node flowtest-mcp.mjs`;
  const codexSignIn = `codex mcp add flowtest --url ${url}/api/v1/mcp\ncodex mcp login flowtest`;
  // "On this computer": the token is pasted into a hidden prompt, so it never shows on screen or in shell history,
  // and only its own characters are kept (a pasted hidden character is the usual cause of "Unauthorized").
  const askToken = `read -s -p "Paste token: " T; T=$(echo "$T" | grep -oE 'ft_[A-Za-z0-9_-]+' | head -1); echo`;
  const localClaude = `${askToken}; claude mcp add --scope user --transport http flowtest-local ${url}/api/v1/mcp --header "Authorization: Bearer $T"; claude mcp list`;
  const localCodex = `${askToken}; export FLOWTEST_LOCAL_TOKEN=$T; codex mcp add flowtest-local --url ${url}/api/v1/mcp --bearer-token-env-var FLOWTEST_LOCAL_TOKEN; codex mcp list`;
  const desktop = JSON.stringify(
    {
      mcpServers: {
        flowtest: {
          command: 'node',
          args: ['/full/path/to/flowtest-mcp.mjs'],
          env: { FLOWTEST_URL: url, FLOWTEST_TOKEN: token ?? '' },
        },
      },
    },
    null,
    2,
  );
  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('claude.title')}</h2>
      <p className="mb-2 text-sm text-muted">{t('claude.intro')}</p>
      <Link href="/get-started" className="mb-3 inline-block text-sm underline">
        {t('gs.settingsLink')}
      </Link>
      <ErrorNote>{error}</ErrorNote>
      <div className="space-y-3 text-sm">
        <div
          role="tablist"
          aria-label={t('claude.where')}
          className="flex gap-1 border-b border-border"
        >
          {(['online', 'local'] as const).map((id) => (
            <button
              key={id}
              role="tab"
              type="button"
              data-tone={id}
              aria-selected={where === id}
              onClick={() => setWhere(id)}
              className={`-mb-px border-b-2 px-3 py-1.5 ${where === id ? 'border-primary font-medium' : 'border-transparent text-muted'}`}
            >
              {t(`claude.where.${id}`)}
            </button>
          ))}
        </div>
        {where === 'online' && (
          <>
            <p>{t('claude.step1')}</p>
            <a href="/flowtest-mcp.mjs" download className={buttonClass('secondary')}>
              {t('claude.download')}
            </a>
          </>
        )}
        <p>{where === 'local' ? t('local.step1') : t('claude.step2')}</p>
        <Field
          label={t('claude.address')}
          hint={t('claude.addressHint')}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button onClick={create}>{t('claude.create')}</Button>
        {token && (
          <>
            <p>{t('claude.tokenOnly')}</p>
            <Command text={token} label={t('tok.copy')} />
          </>
        )}
        <div role="tablist" className="flex gap-1 border-b border-border">
          {(['claude', 'codex'] as const).map((id) => (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={assistant === id}
              onClick={() => setAssistant(id)}
              className={`-mb-px border-b-2 px-3 py-1.5 ${assistant === id ? 'border-primary font-medium' : 'border-transparent text-muted'}`}
            >
              {t(`claude.tab.${id}`)}
            </button>
          ))}
        </div>
        {where === 'local' ? (
          <div role="tabpanel" className="space-y-3">
            <p className="rounded border border-border bg-soft p-2">{t('local.why')}</p>
            <p>{t('local.shot')}</p>
            <img
              src="/help/claude-code-git-bash.png"
              alt={t('local.shotAlt')}
              className="max-w-full rounded border border-border"
            />
            <p>{t('local.step2')}</p>
            <p className="text-muted">
              {assistant === 'claude' ? t('local.shellClaude') : t('local.shellCodex')}
            </p>
            <Command text={assistant === 'claude' ? localClaude : localCodex} />
            <p>{assistant === 'claude' ? t('local.checkClaude') : t('local.checkCodex')}</p>
            <p>{t('local.step4')}</p>
            <Command text={t('local.prompt')} />
            <p>{t('local.good')}</p>
            <img
              src="/help/claude-code-test-passed.png"
              alt={t('local.goodAlt')}
              className="max-w-full rounded border border-border"
            />
            <p className="font-medium">{t('local.mistakes')}</p>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>{t('local.m1')}</li>
              <li>{t('local.m2')}</li>
              <li>{t('local.m3')}</li>
              {assistant === 'claude' && <li>{t('local.m5')}</li>}
              {assistant === 'codex' && <li>{t('local.m4')}</li>}
            </ul>
          </div>
        ) : assistant === 'claude' ? (
          <div role="tabpanel" className="space-y-3">
            {token ? (
              <>
                <p>{t('claude.step3')}</p>
                {isLocal && (
                  <p role="note" className="rounded border border-border bg-soft p-2">
                    {t('claude.localNote')}
                  </p>
                )}
                <p>{t('claude.remote')}</p>
                <Command text={remote} />
                <p>{t('claude.local')}</p>
                <Command text={claudeCode} />
                <p>{t('claude.desktop')}</p>
                <Command text={desktop} />
                <p>{t('claude.try')}</p>
              </>
            ) : (
              <p className="text-muted">{t('claude.createFirst')}</p>
            )}
            <p>{t('claude.step4')}</p>
            <Command text="claude mcp add playwright -- npx @playwright/mcp@latest" />
          </div>
        ) : (
          <div role="tabpanel" className="space-y-3">
            {token ? (
              <>
                <p>{t('codex.remote')}</p>
                <Command text={codexRemote} />
                <p>{t('codex.local')}</p>
                <Command text={codexLocal} />
              </>
            ) : (
              <p className="text-muted">{t('claude.createFirst')}</p>
            )}
            <p>{t('codex.signIn')}</p>
            <Command text={codexSignIn} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={runTest} disabled={testing}>
            {testing ? t('claude.testing') : t('claude.test')}
          </Button>
          {test && (
            <p role="status" className={test.ok ? 'text-ok' : 'text-bad'}>
              {test.ok ? '✓ ' : '✗ '}
              {test.text}
            </p>
          )}
        </div>
        <ConnectedApps canManageOthers />
        <p className="text-xs text-muted">{t('claude.connectedHint')}</p>
        <a href="#sec-tokens" className="inline-block underline">
          {t('claude.connectedLink')}
        </a>
        <p className="text-xs text-muted">{t('claude.safety')}</p>
      </div>
    </Card>
  );
}
