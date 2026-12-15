'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { can } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useMe } from '@/lib/session';

type Provider = 'anthropic' | 'openai-compatible';

export default function Page() {
  const me = useMe().data;
  const qc = useQueryClient();
  const allowed = !!me?.role && can(me.role, 'ai.manage');
  const settings = useQuery({
    queryKey: ['ai-settings'],
    enabled: allowed,
    queryFn: async () => (await api.GET('/api/v1/settings/ai')).data,
  });
  const usage = useQuery({
    queryKey: ['ai-usage'],
    enabled: allowed,
    queryFn: async () => (await api.GET('/api/v1/settings/ai/usage')).data,
  });
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<Provider>('anthropic');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [calls, setCalls] = useState('500');
  const [tokens, setTokens] = useState('1000000');
  const [keepHistory, setKeepHistory] = useState(false);
  const [sendShots, setSendShots] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [test, setTest] = useState<{ ok: boolean; message: string }>();
  const [busy, setBusy] = useState(false);

  const s = settings.data;
  useEffect(() => {
    if (!s) return;
    setEnabled(s.enabled);
    setProvider(s.provider);
    setBaseUrl(s.baseUrl ?? '');
    setModel(s.model ?? '');
    setCalls(String(s.monthlyCallCap));
    setTokens(String(s.monthlyTokenCap));
    setKeepHistory(s.keepHistory);
    setSendShots(s.sendScreenshots);
  }, [s]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setNote(undefined);
    setTest(undefined);
    setBusy(true);
    const res = await api.PUT('/api/v1/settings/ai', {
      body: {
        enabled,
        provider,
        baseUrl: baseUrl.trim() || null,
        model: model.trim() || null,
        ...(removeKey ? { apiKey: null } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        monthlyCallCap: Number(calls),
        monthlyTokenCap: Number(tokens),
        keepHistory,
        sendScreenshots: sendShots,
      },
    });
    setBusy(false);
    if (res.error) return setError(errorMessage(res.error));
    setApiKey('');
    setRemoveKey(false);
    setNote(t('settings.saved'));
    await qc.invalidateQueries({ queryKey: ['ai-settings'] });
  }
  async function runTest() {
    setError(undefined);
    setTest(undefined);
    setBusy(true);
    const res = await api.POST('/api/v1/settings/ai/test');
    setBusy(false);
    if (res.error) return setError(errorMessage(res.error));
    setTest(res.data);
    await qc.invalidateQueries({ queryKey: ['ai-usage'] });
  }

  const u = usage.data;
  return (
    <div className="max-w-2xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.settings'), href: '/settings' },
          { label: t('nav.ai') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('ai.title')}</h1>
      {!allowed ? (
        <p className="text-muted">{t('ai.noAccess')}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t('ai.intro')}</p>
          {s?.blockedByServer && (
            <p
              role="status"
              className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
            >
              {t('ai.blocked')}
            </p>
          )}
          <ErrorNote>{error}</ErrorNote>
          {note && (
            <p role="status" className="text-sm text-muted">
              {note}
            </p>
          )}
          <Card>
            <h2 className="mb-1 font-medium">{t('ai.sentTitle')}</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>{t('ai.sent1')}</li>
              <li>{t('ai.sent2')}</li>
              <li>{t('ai.sent3')}</li>
              <li>{t('ai.sent4')}</li>
            </ul>
          </Card>
          <Card>
            <form onSubmit={save} className="space-y-4">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={enabled}
                  disabled={s?.blockedByServer}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                <span>
                  {t('ai.enable')}
                  <span className="block text-xs text-muted">{t('ai.enableHelp')}</span>
                </span>
              </label>
              <label className="block text-sm font-medium">
                {t('ai.provider')}
                <select
                  className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm font-normal"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as Provider)}
                >
                  <option value="anthropic">{t('ai.providerAnthropic')}</option>
                  <option value="openai-compatible">{t('ai.providerLocal')}</option>
                </select>
              </label>
              <Field
                label={t('ai.baseUrl')}
                hint={
                  provider === 'anthropic' ? t('ai.baseUrlHintAnthropic') : t('ai.baseUrlHintLocal')
                }
                type="url"
                value={baseUrl}
                placeholder={
                  provider === 'anthropic'
                    ? (s?.defaults.anthropicBaseUrl ?? '')
                    : 'http://localhost:11434/v1'
                }
                onChange={(e) => setBaseUrl(e.target.value)}
                required={provider === 'openai-compatible'}
              />
              <Field
                label={t('ai.model')}
                hint={
                  provider === 'anthropic' ? t('ai.modelHintAnthropic') : t('ai.modelHintLocal')
                }
                value={model}
                placeholder={
                  provider === 'anthropic' ? (s?.defaults.anthropicModel ?? '') : 'llama3.1'
                }
                onChange={(e) => setModel(e.target.value)}
                required={provider === 'openai-compatible'}
              />
              <div className="space-y-1">
                <Field
                  label={t('ai.key')}
                  hint={s?.hasApiKey && !removeKey ? t('ai.keyStored') : t('ai.keyHint')}
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  placeholder={s?.hasApiKey && !removeKey ? '••••••••••••' : ''}
                  onChange={(e) => setApiKey(e.target.value)}
                />
                {s?.hasApiKey && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={removeKey}
                      onChange={(e) => setRemoveKey(e.target.checked)}
                    />
                    {t('ai.keyRemove')}
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <Field
                  label={t('ai.callCap')}
                  type="number"
                  min={1}
                  value={calls}
                  onChange={(e) => setCalls(e.target.value)}
                />
                <Field
                  label={t('ai.tokenCap')}
                  type="number"
                  min={1000}
                  value={tokens}
                  onChange={(e) => setTokens(e.target.value)}
                />
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={keepHistory}
                  onChange={(e) => setKeepHistory(e.target.checked)}
                />
                <span>
                  {t('ai.keepHistory')}
                  <span className="block text-xs text-muted">{t('ai.keepHistoryHelp')}</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={sendShots}
                  onChange={(e) => setSendShots(e.target.checked)}
                />
                <span>
                  {t('ai.shots')}
                  <span className="block text-xs text-muted">{t('ai.shotsHelp')}</span>
                </span>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {t('common.save')}
                </Button>
                <Button variant="plain" disabled={busy || !s} onClick={() => void runTest()}>
                  {t('ai.test')}
                </Button>
              </div>
              <p className="text-xs text-muted">{t('ai.testHelp')}</p>
              {test && (
                <p
                  role="status"
                  className={`text-sm ${test.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}
                >
                  {test.message}
                </p>
              )}
            </form>
          </Card>
          <Card>
            <h2 className="mb-1 font-medium">{t('ai.usage')}</h2>
            {u && (
              <>
                <p className="mb-3 text-sm text-muted">
                  {t('ai.usageLine', {
                    month: u.month,
                    calls: String(u.calls),
                    callCap: String(u.callCap),
                    tokens: String(u.inputTokens + u.outputTokens),
                    tokenCap: String(u.tokenCap),
                  })}
                </p>
                {u.recent.length === 0 ? (
                  <p className="text-sm text-muted">{t('ai.usageEmpty')}</p>
                ) : (
                  <table className="w-full text-left text-sm">
                    <thead className="text-muted">
                      <tr>
                        <th className="py-1 pr-2 font-medium">{t('audit.when')}</th>
                        <th className="py-1 pr-2 font-medium">{t('ai.purpose')}</th>
                        <th className="py-1 pr-2 font-medium">{t('audit.who')}</th>
                        <th className="py-1 pr-2 font-medium">{t('ai.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {u.recent.map((r) => (
                        <tr key={r.id} className="border-t border-border align-top">
                          <td className="py-1 pr-2">{new Date(r.at).toLocaleString()}</td>
                          <td className="py-1 pr-2">
                            {r.purpose}
                            {r.projectName && (
                              <span className="text-muted"> · {r.projectName}</span>
                            )}
                          </td>
                          <td className="py-1 pr-2">{r.userName ?? '—'}</td>
                          <td className="py-1 pr-2">
                            {t(`ai.status.${r.status}` as const)}
                            {r.error && <span className="block text-xs text-muted">{r.error}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
