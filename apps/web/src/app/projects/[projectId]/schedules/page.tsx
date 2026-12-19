'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BROWSER_NAMES, VIEWPORTS } from '@flowtest/contracts';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import {
  suiteOptions,
  useEnvironments,
  useProject,
  useProjectId,
  useSuites,
  useTags,
} from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';
const PRESETS = {
  hourly: '0 * * * *',
  daily: '0 7 * * *',
  weekdays: '0 7 * * 1-5',
  nightly: '0 2 * * *',
} as const;

export default function Page() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const canRun = useCan('runs.start') && !project?.archived;
  const suites = useSuites(projectId).data ?? [];
  const tags = useTags(projectId).data ?? [];
  const environments = useEnvironments(projectId).data ?? [];
  const tests = useQuery({
    queryKey: ['schedule-tests', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/tests', {
          params: { path: { projectId }, query: { limit: 100 } },
        })
      ).data?.items ?? [],
  });
  const list = useQuery({
    queryKey: ['schedules', projectId],
    queryFn: async () =>
      (await api.GET('/api/v1/projects/{projectId}/schedules', { params: { path: { projectId } } }))
        .data?.items ?? [],
  });
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'test' | 'suite' | 'tag'>('test');
  const [targetId, setTargetId] = useState('');
  const [preset, setPreset] = useState<keyof typeof PRESETS | 'custom'>('weekdays');
  const [cron, setCron] = useState('0 7 * * 1-5');
  const [environmentId, setEnvironmentId] = useState('');
  const [browser, setBrowser] = useState('');
  const [viewport, setViewport] = useState('');
  const [error, setError] = useState<string>();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const refresh = () => qc.invalidateQueries({ queryKey: ['schedules', projectId] });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/schedules', {
      params: { path: { projectId } },
      body: {
        name,
        ...(kind === 'test'
          ? { testId: targetId }
          : kind === 'suite'
            ? { suiteId: targetId }
            : { tagId: targetId }),
        cron: preset === 'custom' ? cron : PRESETS[preset],
        timezone,
        ...(environmentId && { environmentId }),
        ...(browser && { browser: browser as (typeof BROWSER_NAMES)[number] }),
        ...(viewport && { viewport: viewport as (typeof VIEWPORTS)[number] }),
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setName('');
    await refresh();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('sched.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      <Card>
        {(list.data ?? []).length === 0 && <p className="text-sm text-muted">{t('sched.empty')}</p>}
        <ul className="divide-y divide-border">
          {(list.data ?? []).map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="font-medium">{s.name}</span>
              <span className="text-muted">
                {s.targetName} · <code>{s.cron}</code> ({s.timezone})
              </span>
              <span className="text-muted">
                {!s.enabled
                  ? t('sched.paused')
                  : s.nextRuns[0]
                    ? t('sched.next', { when: new Date(s.nextRuns[0]).toLocaleString() })
                    : ''}
              </span>
              <span className="text-xs text-muted">
                {s.lastRunAt
                  ? t('sched.last', { when: new Date(s.lastRunAt).toLocaleString() })
                  : t('sched.neverRan')}
              </span>
              {canRun && (
                <span className="ml-auto flex gap-2">
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      const res = await api.PATCH('/api/v1/schedules/{scheduleId}', {
                        params: { path: { scheduleId: s.id } },
                        body: { enabled: !s.enabled },
                      });
                      if (res.error) setError(errorMessage(res.error));
                      await refresh();
                    }}
                  >
                    {s.enabled ? t('sched.pause') : t('sched.resume')}
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={async () => {
                      if (!confirm(t('sched.confirmDelete', { name: s.name }))) return;
                      await api.DELETE('/api/v1/schedules/{scheduleId}', {
                        params: { path: { scheduleId: s.id } },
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
      {canRun && (
        <Card>
          <h2 className="mb-3 font-medium">{t('sched.new')}</h2>
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('sched.name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <label className="block text-sm font-medium">
              {t('sched.target')}
              <div className="mt-1 flex gap-2">
                <select
                  className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as 'test' | 'suite' | 'tag');
                    setTargetId('');
                  }}
                >
                  <option value="test">{t('sched.targetTest')}</option>
                  <option value="suite">{t('sched.targetSuite')}</option>
                  <option value="tag">{t('sched.targetTag')}</option>
                </select>
                <select
                  className={selectClass}
                  value={targetId}
                  required
                  onChange={(e) => setTargetId(e.target.value)}
                >
                  <option value="" />
                  {kind === 'test'
                    ? (tests.data ?? []).map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))
                    : kind === 'tag'
                      ? tags.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))
                      : suiteOptions(suites).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                </select>
              </div>
            </label>
            <label className="block text-sm font-medium">
              {t('sched.when')}
              <select
                className={`${selectClass} mt-1`}
                value={preset}
                onChange={(e) => setPreset(e.target.value as typeof preset)}
              >
                {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => (
                  <option key={k} value={k}>
                    {t(`sched.${k}` as MessageKey)}
                  </option>
                ))}
                <option value="custom">{t('sched.custom')}</option>
              </select>
            </label>
            {preset === 'custom' ? (
              <Field
                label={t('sched.cron')}
                hint={t('sched.cronHint')}
                value={cron}
                onChange={(e) => setCron(e.target.value)}
                required
              />
            ) : (
              <p className="self-end pb-2 text-xs text-muted">
                {t('sched.timezone')}: {timezone}
              </p>
            )}
            <label className="block text-sm font-medium">
              {t('runs.environment')}
              <select
                className={`${selectClass} mt-1`}
                value={environmentId}
                onChange={(e) => setEnvironmentId(e.target.value)}
              >
                <option value="">{t('runs.defaultEnv')}</option>
                {environments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <label className="block flex-1 text-sm font-medium">
                {t('runs.browser')}
                <select
                  className={`${selectClass} mt-1`}
                  value={browser}
                  onChange={(e) => setBrowser(e.target.value)}
                >
                  <option value="">{t('runs.defaults')}</option>
                  {BROWSER_NAMES.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block flex-1 text-sm font-medium">
                {t('runs.viewport')}
                <select
                  className={`${selectClass} mt-1`}
                  value={viewport}
                  onChange={(e) => setViewport(e.target.value)}
                >
                  <option value="">{t('runs.defaults')}</option>
                  {VIEWPORTS.map((v) => (
                    <option key={v} value={v}>
                      {t(`runs.viewport.${v}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{t('sched.create')}</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
