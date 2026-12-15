'use client';
import { useState, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AI_DRAFT_NOTE } from '@flowtest/contracts';
import { describeStep, type Step } from '@flowtest/test-format';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { useAiStatus } from '@/lib/ai';
import { t } from '@/lib/i18n';
import { useEnvironments, useProject, useStepGroups } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Result = {
  name: string;
  description: string;
  steps: Step[];
  notes: string[];
  lookedAtPage: boolean;
};

export default function Page() {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const project = useProject(projectId).data;
  const status = useAiStatus(projectId).data;
  const envs = useEnvironments(projectId).data ?? [];
  const groups = useStepGroups(projectId).data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const [goal, setGoal] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [environmentId, setEnvironmentId] = useState('');
  const [look, setLook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [name, setName] = useState('');

  async function generate(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setResult(undefined);
    setBusy(true);
    const res = await api.POST('/api/v1/projects/{projectId}/ai/generate-test', {
      params: { path: { projectId } },
      body: {
        goal,
        ...(startUrl.trim() ? { startUrl: startUrl.trim() } : {}),
        ...(environmentId ? { environmentId } : {}),
        lookAtPage: look,
      },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setResult(res.data as Result);
    setName(res.data.name);
  }
  async function save() {
    if (!result) return;
    setError(undefined);
    setBusy(true);
    const created = await api.POST('/api/v1/projects/{projectId}/tests', {
      params: { path: { projectId } },
      body: {
        name,
        description: result.description,
        status: 'DRAFT',
        note: AI_DRAFT_NOTE,
        definition: { schemaVersion: 1, steps: result.steps },
      },
    });
    if (!created.data) {
      setBusy(false);
      return setError(errorMessage(created.error));
    }
    router.push(`/projects/${projectId}/tests/${created.data.id}`);
  }
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const unavailable = status && !status.available;

  return (
    <div className="max-w-3xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.projects'), href: '/projects' },
          { label: project?.name ?? '…', href: `/projects/${projectId}` },
          { label: t('aiTest.title') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('aiTest.title')}</h1>
      <p className="text-sm text-muted">{t('aiTest.intro')}</p>
      {unavailable && (
        <p role="status" className="rounded-md border border-border bg-surface px-3 py-2 text-sm">
          {status.reason}
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>
      <Card>
        <form onSubmit={generate} className="space-y-3">
          <label className="block text-sm font-medium">
            {t('aiTest.goal')}
            <textarea
              className="mt-1 block min-h-28 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm font-normal"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder={t('aiTest.goalExample')}
              required
              minLength={10}
              maxLength={2000}
            />
          </label>
          <Field
            label={t('aiTest.startUrl')}
            hint={t('aiTest.startUrlHint')}
            value={startUrl}
            onChange={(e) => setStartUrl(e.target.value)}
          />
          {envs.length > 0 && (
            <label className="block text-sm font-medium">
              {t('aiTest.environment')}
              <select
                className="mt-1 block rounded-md border border-border bg-surface px-3 py-2 text-sm font-normal"
                value={environmentId}
                onChange={(e) => setEnvironmentId(e.target.value)}
              >
                <option value="">{t('aiTest.defaultEnvironment')}</option>
                {envs.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={look}
              onChange={(e) => setLook(e.target.checked)}
            />
            <span>
              {t('aiTest.look')}
              <span className="block text-xs text-muted">{t('aiTest.lookHelp')}</span>
            </span>
          </label>
          <Button type="submit" disabled={busy || !canWrite || !!unavailable}>
            {busy && !result ? t('aiTest.working') : t('aiTest.generate')}
          </Button>
          <p className="text-xs text-muted">{t('aiTest.privacy')}</p>
        </form>
      </Card>
      {result && (
        <Card>
          <p className="mb-3 rounded-md border border-border bg-background px-3 py-2 text-sm">
            {t('aiTest.review')}
          </p>
          <Field
            label={t('aiTest.testName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
          />
          <ol className="my-3 list-decimal space-y-1 pl-5 text-sm">
            {result.steps.map((s) => (
              <li key={s.id}>{describeStep(s, { stepGroup: (id) => groupName.get(id) })}</li>
            ))}
          </ol>
          {result.lookedAtPage && <p className="text-xs text-muted">{t('aiTest.lookedAt')}</p>}
          {result.notes.length > 0 && (
            <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-muted">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Button disabled={busy || !name.trim()} onClick={() => void save()}>
              {t('aiTest.save')}
            </Button>
            <Button variant="plain" onClick={() => setResult(undefined)}>
              {t('aiTest.discard')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
