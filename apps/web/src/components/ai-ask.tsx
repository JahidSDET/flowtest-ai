'use client';
import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { useAiStatus } from '@/lib/ai';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Ask a question about this test or run in plain words. */
export function AiAsk({
  projectId,
  testId,
  runId,
}: {
  projectId: string;
  testId?: string;
  runId?: string;
}) {
  const status = useAiStatus(projectId).data;
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [answer, setAnswer] = useState<string>();
  if (!status?.available) return null;

  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setAnswer(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/ai/ask', {
      params: { path: { projectId } },
      body: { question, ...(testId && { testId }), ...(runId && { runId }) },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setAnswer(res.data.answer);
  }
  return (
    <Card className="mt-4">
      <h3 className="mb-1 font-medium">{t('aiAsk.title')}</h3>
      <form onSubmit={ask} className="flex flex-wrap gap-2">
        <input
          className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 text-sm"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t('aiAsk.example')}
          required
          minLength={3}
          maxLength={800}
        />
        <Button type="submit" disabled={busy}>
          {busy ? t('aiExplain.working') : t('aiAsk.button')}
        </Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      {answer && <p className="mt-3 whitespace-pre-wrap text-sm">{answer}</p>}
      {answer && <p className="mt-2 text-xs text-muted">{t('aiExplain.notice')}</p>}
    </Card>
  );
}
