'use client';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { Command } from '@/components/connect-claude';
import { Button, Card, ErrorNote, buttonClass } from '@/components/form';
import { ClaudeLogo, CodexLogo } from '@/components/ai-logos';
import { ConnectArt, ProjectArt, PromptArt } from '@/components/get-started-art';
import { GetStartedTabs } from '@/components/get-started-tabs';
import { GET_STARTED_KEY, useSetupProgress } from '@/components/get-started-checklist';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useKnownProjectId } from '@/lib/current-project';
import { t } from '@/lib/i18n';
import { errorMessage, useCan, useMe } from '@/lib/session';

const linkClass = buttonClass('secondary');

function Step({
  n,
  done,
  title,
  art,
  children,
}: {
  n: number;
  done: boolean;
  title: string;
  art: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-3 text-sm">
          <h2 className="flex items-center gap-2 text-base font-medium">
            <span
              aria-hidden
              className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-contrast"
            >
              {n}
            </span>
            {title}
            {done && (
              <span className="flex items-center gap-1 text-xs font-normal text-ok">
                <CheckCircle2 aria-hidden className="size-4" /> {t('gs.done')}
              </span>
            )}
          </h2>
          {children}
        </div>
        <div>{art}</div>
      </div>
    </Card>
  );
}

/** Creates a token that can read and write, and shows it once. Owners and Admins only. */
function TokenStep({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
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
  return (
    <div className="space-y-2">
      <ErrorNote>{error}</ErrorNote>
      {token && (
        <>
          <p className="font-medium">{t('gs.s2.created')}</p>
          <Command text={token} label={t('tok.copy')} />
        </>
      )}
      <Button variant={token ? 'secondary' : 'primary'} onClick={create}>
        {token ? t('gs.s2.again') : t('gs.s2.button')}
      </Button>
    </div>
  );
}

export default function GetStartedPage() {
  const me = useMe().data;
  const canWrite = useCan('projects.write');
  const canTokens = useCan('audit.view');
  const projectId = useKnownProjectId();
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  // The same numbers the dashboard uses, so both places agree on what is done.
  const d = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.GET('/api/v1/dashboard')).data,
  }).data;
  const { steps } = useSetupProgress({
    projects: d?.projects.length ?? 0,
    tests: (d?.projects ?? []).reduce((n, p) => n + p.testCount, 0),
    passedLast7Days: d?.totals.passedLast7Days ?? 0,
  });
  const done = (id: number) => steps.find((s) => s.id === id)?.done ?? false;
  // Three steps on the page: the last one counts as done once a test has passed.
  const shownDone = [done(1), done(2), done(3) && done(4)].filter(Boolean).length;
  useEffect(() => localStorage.removeItem(GET_STARTED_KEY), []);
  if (!me) return null;
  return (
    <>
      <PageHeader
        title={t('gs.title')}
        icon={
          <>
            <CodexLogo className="size-[1.1em]" />
            <ClaudeLogo className="size-[1.1em]" />
          </>
        }
        description={t('gs.subtitle')}
        actions={
          <span className="flex items-center gap-3 text-sm text-muted">
            <Link href="/get-started/guide" className="underline">
              {t('gs.guideLink')}
            </Link>
            <span>{t('gs.progress', { done: String(shownDone), total: '3' })}</span>
          </span>
        }
      />
      <div className="space-y-4">
        <GetStartedTabs />
        <Step n={1} done={done(1)} title={t('gs.s1.title')} art={<ProjectArt />}>
          <p>{t('gs.s1.body')}</p>
          {canWrite && (
            <Link href="/projects?new=1" className={linkClass}>
              {t('gs.s1.button')}
            </Link>
          )}
          <span className="sr-only">{t('gs.s1.alt')}</span>
        </Step>
        <Step n={2} done={done(2)} title={t('gs.s3.title')} art={<ConnectArt />}>
          <p>{t('gs.s3.body')}</p>
          <p className="text-xs text-muted">{t('gs.s3.address')}</p>
          <Command inline text={`${origin}/api/v1/mcp`} />
          <Link href="/integrations/claude" className={linkClass}>
            {t('gs.s3.more')}
          </Link>
          {canTokens && me.organization && (
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer font-medium">{t('gs.s2.summary')}</summary>
              <div className="mt-2 space-y-2">
                <p className="text-muted">{t('gs.s2.body')}</p>
                <TokenStep orgId={me.organization.id} />
              </div>
            </details>
          )}
          <span className="sr-only">{t('gs.s3.alt')}</span>
        </Step>
        <Step n={3} done={done(3) && done(4)} title={t('gs.s4.title')} art={<PromptArt />}>
          <p>{t('gs.s4.body')}</p>
          <p className="font-medium">{t('gs.prompts')}</p>
          <div className="space-y-2">
            <Command inline text={t('gs.prompt.first')} />
            <Command inline text={t('gs.prompt.list')} />
            <Command inline text={t('gs.prompt.more')} />
            <Command inline text={t('gs.prompt.fail')} />
          </div>
          <p className="text-xs text-muted">{t('gs.tip')}</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/get-started/prompts" className={linkClass}>
              {t('gs.tabPrompts')}
            </Link>
            <Link href={projectId ? `/projects/${projectId}` : '/p/cases'} className={linkClass}>
              {t('gs.s4.button')}
            </Link>
            <Link href="/get-started/guide" className={linkClass}>
              {t('gs.guideLink')}
            </Link>
          </div>
          <span className="sr-only">{t('gs.s4.alt')}</span>
        </Step>
      </div>
    </>
  );
}
