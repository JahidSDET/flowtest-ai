'use client';
import { useState, type FormEvent } from 'react';
import { describeStep, type Step } from '@flowtest/test-format';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Ask the AI to change one step in plain words. The suggestion only changes the page; saving is the person's. */
export function AiRewrite({
  testId,
  steps,
  groupNames,
  onApply,
}: {
  testId: string;
  steps: Step[];
  groupNames: Map<string, string>;
  onApply(next: Step[]): void;
}) {
  const describe = (s: Step) => describeStep(s, { stepGroup: (id) => groupNames.get(id) });
  const [stepId, setStepId] = useState('');
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<{ before: Step; after: Step[]; notes: string[] }>();

  async function suggest(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setOut(undefined);
    setBusy(true);
    const res = await api.POST('/api/v1/tests/{testId}/ai/rewrite-step', {
      params: { path: { testId } },
      body: { stepId, instruction },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setOut(res.data as { before: Step; after: Step[]; notes: string[] });
  }
  function use() {
    if (!out) return;
    onApply(steps.flatMap((s) => (s.id === out.before.id ? out.after : [s])));
    setOut(undefined);
    setInstruction('');
  }
  return (
    <Card className="mt-4">
      <h3 className="mb-1 font-medium">{t('aiRewrite.title')}</h3>
      <p className="mb-3 text-sm text-muted">{t('aiRewrite.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      <form onSubmit={suggest} className="space-y-3">
        <label className="block text-sm font-medium">
          {t('aiRewrite.step')}
          <select
            className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm font-normal"
            value={stepId}
            onChange={(e) => setStepId(e.target.value)}
            required
          >
            <option value="" />
            {steps.map((s, i) => (
              <option key={s.id} value={s.id}>
                {i + 1}. {describe(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          {t('aiRewrite.instruction')}
          <input
            className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm font-normal"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={t('aiRewrite.example')}
            required
            minLength={3}
            maxLength={500}
          />
        </label>
        <Button type="submit" disabled={busy || !stepId}>
          {busy ? t('aiTest.working') : t('aiRewrite.suggest')}
        </Button>
      </form>
      {out && (
        <div className="mt-4 space-y-2 text-sm">
          <p>
            <span className="font-medium">{t('aiRewrite.before')}: </span>
            {describe(out.before)}
          </p>
          <div>
            <span className="font-medium">{t('aiRewrite.after')}:</span>
            <ol className="list-decimal pl-5">
              {out.after.map((s) => (
                <li key={s.id}>{describe(s)}</li>
              ))}
            </ol>
          </div>
          {out.notes.map((n) => (
            <p key={n} className="text-xs text-muted">
              {n}
            </p>
          ))}
          <Button onClick={use}>{t('aiRewrite.use')}</Button>
          <p className="text-xs text-muted">{t('aiRewrite.useHelp')}</p>
        </div>
      )}
    </Card>
  );
}
