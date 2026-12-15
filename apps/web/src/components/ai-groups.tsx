'use client';
import { useState } from 'react';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { useAiStatus } from '@/lib/ai';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

type Groups = {
  failed: number;
  groups: { title: string; cause: string; suggestion: string; runIds: string[] }[];
};

/** Group the failures of a suite run by likely cause. Every failure is listed once, even when the AI cannot place it. */
export function AiGroups({
  projectId,
  suiteRunId,
  names,
  failed,
}: {
  projectId: string;
  suiteRunId: string;
  names: Map<string, string>;
  failed: number;
}) {
  const status = useAiStatus(projectId).data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<Groups>();
  if (!status?.available || failed < 2) return null;

  async function run() {
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/suite-runs/{suiteRunId}/ai/group-failures', {
      params: { path: { suiteRunId } },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setOut(res.data as Groups);
  }
  return (
    <Card>
      <Button variant="plain" onClick={run} disabled={busy}>
        {busy ? t('aiGroups.working') : t('aiGroups.button')}
      </Button>
      <ErrorNote>{error}</ErrorNote>
      {out && (
        <ul className="mt-3 space-y-3 text-sm">
          {out.groups.map((g) => (
            <li key={g.title} className="rounded border border-border p-2">
              <p className="font-medium">{g.title}</p>
              <p>{g.cause}</p>
              <p className="text-muted">{g.suggestion}</p>
              <p className="mt-1 text-xs">{g.runIds.map((id) => names.get(id) ?? id).join(', ')}</p>
            </li>
          ))}
          <li className="text-xs text-muted">{t('aiExplain.notice')}</li>
        </ul>
      )}
    </Card>
  );
}
