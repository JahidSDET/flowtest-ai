'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded border border-border bg-soft p-2 pr-16 text-xs">
        <code>{text}</code>
      </pre>
      <Button
        variant="plain"
        className="absolute right-1 top-1 !px-2 !py-0.5 text-xs"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? t('claude.copied') : t('claude.copy')}
      </Button>
    </div>
  );
}

/** One place to set up Claude Code or Claude Desktop: download, token, paste-ready commands. Owners and Admins. */
export function ConnectToClaude({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const [address, setAddress] = useState(() =>
    typeof window === 'undefined' ? '' : window.location.origin,
  );
  const [token, setToken] = useState<string>();
  const [error, setError] = useState<string>();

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
  const claudeCode = `claude mcp add flowtest -e FLOWTEST_URL=${url} -e FLOWTEST_TOKEN=${token ?? ''} -- node flowtest-mcp.mjs`;
  const remote = `claude mcp add --transport http flowtest ${url}/api/v1/mcp --header "Authorization: Bearer ${token ?? ''}"`;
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
      <p className="mb-3 text-sm text-muted">{t('claude.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="space-y-3 text-sm">
        <p>{t('claude.step1')}</p>
        <a
          href="/flowtest-mcp.mjs"
          download
          className="inline-block rounded-control border border-border bg-surface px-3 py-2 hover:bg-soft"
        >
          {t('claude.download')}
        </a>
        <p>{t('claude.step2')}</p>
        <Field
          label={t('claude.address')}
          hint={t('claude.addressHint')}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button onClick={create}>{t('claude.create')}</Button>
        {token && (
          <>
            <p>{t('claude.step3')}</p>
            <p>{t('claude.remote')}</p>
            <Command text={remote} />
            <p>{t('claude.local')}</p>
            <Command text={claudeCode} />
            <p>{t('claude.desktop')}</p>
            <Command text={desktop} />
            <p>{t('claude.try')}</p>
          </>
        )}
        <p>{t('claude.step4')}</p>
        <Command text="claude mcp add playwright -- npx @playwright/mcp@latest" />
        <p className="text-xs text-muted">{t('claude.safety')}</p>
      </div>
    </Card>
  );
}
