'use client';
import { useState } from 'react';
import { describeStep, type Step, type TestDefinition } from '@flowtest/test-format';
import { Button, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { useAiStatus } from '@/lib/ai';
import { t } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

type Explanation = {
  summary: string;
  cause: string;
  suggestions: string[];
  fix?: { testId: string; stepId: string; explanation: string; before: Step; after: Step[] };
};

/** "Explain this failure" for one failed step. The fix is only a suggestion until it is saved as a new version. */
export function AiExplain({
  projectId,
  runId,
  resultId,
  position,
}: {
  projectId: string;
  runId: string;
  resultId: string;
  position: number;
}) {
  const status = useAiStatus(projectId).data;
  const canEdit = useCan('tests.write');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<Explanation>();
  const [saved, setSaved] = useState<number>();
  if (!status?.available) return null;

  async function explain() {
    setBusy(true);
    setError(undefined);
    setOut(undefined);
    setSaved(undefined);
    const res = await api.POST('/api/v1/runs/{runId}/ai/explain', {
      params: { path: { runId } },
      body: { resultId, position },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setOut(res.data as Explanation);
  }

  async function applyFix() {
    const fix = out?.fix;
    if (!fix) return;
    setError(undefined);
    const current = await api.GET('/api/v1/tests/{testId}', {
      params: { path: { testId: fix.testId } },
    });
    if (!current.data) return setError(errorMessage(current.error));
    const base = current.data.definition as TestDefinition;
    const steps = base.steps.flatMap((s) => (s.id === fix.stepId ? fix.after : [s]));
    const res = await api.POST('/api/v1/tests/{testId}/versions', {
      params: { path: { testId: fix.testId } },
      body: {
        definition: { ...base, steps },
        note: t('aiExplain.note'),
        baseVersion: current.data.currentVersion,
      },
    });
    if (res.error || !res.data) return setError(errorMessage(res.error));
    setSaved(res.data.version.version);
  }

  return (
    <div className="mt-3 rounded border border-border p-2 text-sm">
      <Button variant="plain" onClick={explain} disabled={busy}>
        {busy ? t('aiExplain.working') : t('aiExplain.button')}
      </Button>
      <ErrorNote>{error}</ErrorNote>
      {out && (
        <div className="mt-2 space-y-2">
          <p className="font-medium">{out.summary}</p>
          <p>{out.cause}</p>
          {out.suggestions.length > 0 && (
            <ul className="list-disc pl-5">
              {out.suggestions.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
          {out.fix && (
            <div className="rounded border border-border p-2">
              <p className="font-medium">{t('aiExplain.fix')}</p>
              <p className="text-muted">{out.fix.explanation}</p>
              <p className="mt-1 text-xs">
                {t('aiExplain.before')}: {describeStep(out.fix.before, {})}
              </p>
              {out.fix.after.map((s) => (
                <p key={s.id} className="text-xs">
                  {t('aiExplain.after')}: {describeStep(s, {})}
                </p>
              ))}
              {canEdit && saved === undefined && (
                <Button className="mt-2" onClick={applyFix}>
                  {t('aiExplain.apply')}
                </Button>
              )}
              {saved !== undefined && (
                <p className="mt-2 text-green-700 dark:text-green-400">
                  {t('aiExplain.saved', { n: String(saved) })}
                </p>
              )}
            </div>
          )}
          <p className="text-xs text-muted">{t('aiExplain.notice')}</p>
        </div>
      )}
    </div>
  );
}
