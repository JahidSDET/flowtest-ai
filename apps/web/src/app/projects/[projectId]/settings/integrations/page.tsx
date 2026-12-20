'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { ciTemplate, type CiProvider } from '@/lib/ci-templates';
import { t } from '@/lib/i18n';
import { suiteOptions, useProjectId, useProject, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canManage = useCan('environments.manage') && !project?.archived;
  const list = useQuery({
    queryKey: ['channels', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/notification-channels', {
          params: { path: { projectId } },
        })
      ).data,
  });
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'WEBHOOK' | 'EMAIL'>('WEBHOOK');
  const [format, setFormat] = useState<'JSON' | 'SLACK'>('SLACK');
  const [target, setTarget] = useState('');
  const [secret, setSecret] = useState('');
  const suites = useSuites(projectId).data ?? [];
  const allTests = useQuery({
    queryKey: ['alert-tests', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/tests', {
          params: { path: { projectId }, query: { limit: 100 } },
        })
      ).data?.items ?? [],
  });
  const [watchAll, setWatchAll] = useState(true);
  const [suiteIds, setSuiteIds] = useState<string[]>([]);
  const [testIds, setTestIds] = useState<string[]>([]);
  const [onlyFailures, setOnlyFailures] = useState(true);
  const [onRecovered, setOnRecovered] = useState(true);
  const [remind, setRemind] = useState('');
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['channels', projectId] });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/notification-channels', {
      params: { path: { projectId } },
      body: {
        name,
        kind,
        format,
        target,
        onlyFailures,
        onRecovered,
        remindAfterMinutes: remind ? Number(remind) : null,
        suiteIds: watchAll ? [] : suiteIds,
        testIds: watchAll ? [] : testIds,
        ...(kind === 'WEBHOOK' && secret && { secret }),
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setName('');
    setTarget('');
    setSecret('');
    setSuiteIds([]);
    setTestIds([]);
    setWatchAll(true);
    await refresh();
  }

  return (
    <div className="space-y-6">
      <Link href={`/projects/${projectId}/settings`} className="text-sm underline">
        {t('int.back')}
      </Link>
      <h1 className="text-2xl font-semibold">{t('int.title')}</h1>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t('int.notifyTitle')}</h2>
        <p className="text-sm text-muted">{t('int.notifyIntro')}</p>
        <details className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t('int.helpSlackTitle')}</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li>{t('int.helpSlack1')}</li>
            <li>{t('int.helpSlack2')}</li>
            <li>{t('int.helpSlack3')}</li>
            <li>{t('int.helpSlack4')}</li>
            <li>{t('int.helpSlack5')}</li>
          </ol>
          <p className="mt-2 text-muted">{t('int.helpSecret')}</p>
        </details>
        <details className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t('int.helpEmailTitle')}</summary>
          <p className="mt-2 text-muted">{t('int.helpEmail')}</p>
          <p className="mt-2 font-medium">
            {list.data?.emailAvailable ? t('int.emailReady') : t('int.noSmtp')}
          </p>
        </details>
        <p className="text-sm text-muted">
          <a
            className="underline"
            href="https://github.com/JahidSDET/flowtest-ai/blob/main/docs/ALERTS.md"
            target="_blank"
            rel="noreferrer"
          >
            {t('int.helpDocs')}
          </a>
        </p>
        <Card>
          {(list.data?.items ?? []).length === 0 && (
            <p className="text-sm text-muted">{t('int.empty')}</p>
          )}
          <ul className="divide-y divide-border">
            {(list.data?.items ?? []).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="break-all text-muted">{c.target}</span>
                <span className="text-xs text-muted">
                  {c.suiteIds.length + c.testIds.length === 0
                    ? t('int.watchesAll')
                    : t('int.watchesSome', {
                        suites: String(c.suiteIds.length),
                        tests: String(c.testIds.length),
                      })}
                </span>
                <span className="text-xs text-muted">
                  {c.lastStatus === null
                    ? ''
                    : c.lastStatus === 'OK'
                      ? t('int.lastOk')
                      : t('int.lastFailed', { message: c.lastStatus })}
                </span>
                {canManage && (
                  <span className="ml-auto flex gap-2">
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        const res = await api.POST(
                          '/api/v1/notification-channels/{channelId}/test',
                          {
                            params: { path: { channelId: c.id } },
                          },
                        );
                        setNote(res.data?.message ?? errorMessage(res.error));
                        await refresh();
                      }}
                    >
                      {t('int.test')}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        await api.PATCH('/api/v1/notification-channels/{channelId}', {
                          params: { path: { channelId: c.id } },
                          body: { enabled: !c.enabled },
                        });
                        await refresh();
                      }}
                    >
                      {c.enabled ? t('sched.pause') : t('sched.resume')}
                    </Button>
                    <Button
                      variant="destructive"
                      onClick={async () => {
                        if (!confirm(t('int.confirmDelete', { name: c.name }))) return;
                        await api.DELETE('/api/v1/notification-channels/{channelId}', {
                          params: { path: { channelId: c.id } },
                        });
                        await refresh();
                      }}
                    >
                      {t('common.delete')}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
        {canManage && (
          <Card>
            <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t('int.name')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <label className="block text-sm font-medium">
                {t('int.kind')}
                <select
                  className={`${selectClass} mt-1`}
                  value={kind}
                  onChange={(e) => setKind(e.target.value as typeof kind)}
                >
                  <option value="WEBHOOK">{t('int.kindWebhook')}</option>
                  <option value="EMAIL">{t('int.kindEmail')}</option>
                </select>
              </label>
              <Field
                label={t('int.target')}
                hint={kind === 'EMAIL' ? t('int.targetHintEmail') : undefined}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              />
              {kind === 'WEBHOOK' && (
                <label className="block text-sm font-medium">
                  {t('int.format')}
                  <select
                    className={`${selectClass} mt-1`}
                    value={format}
                    onChange={(e) => setFormat(e.target.value as typeof format)}
                  >
                    <option value="SLACK">{t('int.formatSlack')}</option>
                    <option value="JSON">{t('int.formatJson')}</option>
                  </select>
                </label>
              )}
              {kind === 'WEBHOOK' && (
                <Field
                  label={t('int.secret')}
                  hint={t('int.secretHint')}
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              )}
              <fieldset className="space-y-2 text-sm sm:col-span-2">
                <legend className="font-medium">{t('int.watch')}</legend>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={watchAll} onChange={() => setWatchAll(true)} />
                  {t('int.watchAll')}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={!watchAll} onChange={() => setWatchAll(false)} />
                  {t('int.watchPick')}
                </label>
                {!watchAll && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <PickList
                      title={t('int.pickSuites')}
                      items={suiteOptions(suites)}
                      value={suiteIds}
                      onChange={setSuiteIds}
                    />
                    <PickList
                      title={t('int.pickTests')}
                      items={(allTests.data ?? []).map((x) => ({ id: x.id, label: x.name }))}
                      value={testIds}
                      onChange={setTestIds}
                    />
                  </div>
                )}
              </fieldset>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={onlyFailures}
                  onChange={(e) => setOnlyFailures(e.target.checked)}
                />
                {t('int.onlyFailures')}
              </label>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={onRecovered}
                  onChange={(e) => setOnRecovered(e.target.checked)}
                />
                {t('int.onRecovered')}
              </label>
              <label className="block text-sm font-medium">
                {t('int.remind')}
                <select
                  className={`${selectClass} mt-1`}
                  value={remind}
                  onChange={(e) => setRemind(e.target.value)}
                >
                  <option value="">{t('int.remindNever')}</option>
                  <option value="60">{t('int.remind1h')}</option>
                  <option value="360">{t('int.remind6h')}</option>
                  <option value="1440">{t('int.remind24h')}</option>
                </select>
              </label>
              <div className="sm:col-span-2">
                <Button type="submit">{t('int.add')}</Button>
              </div>
            </form>
          </Card>
        )}
      </section>
      <CiSection projectId={projectId} />
    </div>
  );
}

function PickList({
  title,
  items,
  value,
  onChange,
}: {
  title: string;
  items: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ul className="mt-1 max-h-40 overflow-auto rounded-md border border-border p-2">
        {items.length === 0 && <li className="text-muted">{t('int.pickNone')}</li>}
        {items.map((i) => (
          <li key={i.id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.includes(i.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...value, i.id] : value.filter((x) => x !== i.id))
                }
              />
              {i.label}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CiSection({ projectId }: { projectId: string }) {
  const suites = useSuites(projectId).data ?? [];
  const tests = useQuery({
    queryKey: ['schedule-tests', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/tests', {
          params: { path: { projectId }, query: { limit: 100 } },
        })
      ).data?.items ?? [],
  });
  const [provider, setProvider] = useState<CiProvider>('github');
  const [kind, setKind] = useState<'test' | 'suite'>('suite');
  const [id, setId] = useState('');
  const [copied, setCopied] = useState(false);
  const names =
    kind === 'test'
      ? new Map((tests.data ?? []).map((x) => [x.id, x.name]))
      : new Map(suiteOptions(suites).map((x) => [x.id, x.label]));
  const appUrl = typeof window === 'undefined' ? '' : window.location.origin;
  const text = id
    ? ciTemplate(provider, { kind, id, name: names.get(id) ?? '' }, appUrl).replace(
        'FLOWTEST_PROJECT:-',
        `FLOWTEST_PROJECT:-${projectId}`,
      )
    : '';
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium">{t('int.ciTitle')}</h2>
      <p className="text-sm text-muted">{t('int.ciIntro')}</p>
      <Card className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm font-medium">
            {t('int.ciProvider')}
            <select
              className={`${selectClass} mt-1`}
              value={provider}
              onChange={(e) => setProvider(e.target.value as CiProvider)}
            >
              <option value="github">GitHub Actions</option>
              <option value="gitlab">GitLab CI</option>
              <option value="jenkins">Jenkins</option>
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t('sched.target')}
            <div className="mt-1 flex gap-2">
              <select
                className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as 'test' | 'suite');
                  setId('');
                }}
              >
                <option value="suite">{t('sched.targetSuite')}</option>
                <option value="test">{t('sched.targetTest')}</option>
              </select>
              <select className={selectClass} value={id} onChange={(e) => setId(e.target.value)}>
                <option value="" />
                {[...names].map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>
        <p className="text-xs text-muted">{t('int.ciTokenHelp')}</p>
        {text && (
          <>
            <pre className="max-h-96 overflow-auto rounded border border-border bg-background p-3 text-xs">
              {text}
            </pre>
            <Button
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(text);
                setCopied(true);
              }}
            >
              {copied ? t('int.ciCopied') : t('int.ciCopy')}
            </Button>
          </>
        )}
      </Card>
    </section>
  );
}
