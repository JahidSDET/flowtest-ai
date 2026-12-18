'use client';
import Link from 'next/link';
import { useState, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ImportCollectionResult } from '@flowtest/contracts';
import { Button, Card, ErrorNote } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

/** Import a Postman collection (folders become suites) or one cURL command as API tests. */
export function CollectionImport({
  projectId,
  canWrite,
  isApiProject,
}: {
  projectId: string;
  canWrite: boolean;
  isApiProject: boolean;
}) {
  const qc = useQueryClient();
  const [postman, setPostman] = useState('');
  const [curl, setCurl] = useState('');
  const [busy, setBusy] = useState<'postman' | 'curl'>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ kind: 'postman' | 'curl'; r: ImportCollectionResult }>();

  async function readFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) setPostman(await file.text());
  }
  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['api-workspace-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['api-tests'] }),
    ]);
  }
  async function importPostman() {
    setBusy('postman');
    setError(undefined);
    setDone(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/postman/import', {
      params: { path: { projectId } },
      body: { content: postman },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    setDone({ kind: 'postman', r: res.data });
    setPostman('');
    await refresh();
  }
  async function importCurl() {
    setBusy('curl');
    setError(undefined);
    setDone(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/curl/import', {
      params: { path: { projectId } },
      body: { command: curl },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    setDone({ kind: 'curl', r: res.data });
    setCurl('');
    await refresh();
  }
  const r = done?.r;
  return (
    <div className="space-y-4">
      <ErrorNote>{error}</ErrorNote>
      {done && r && (
        <Card className="space-y-1 text-sm">
          <p className="font-medium">
            {done.kind === 'curl'
              ? t('import.curlDone')
              : t('import.collectionDone', {
                  n: String(r.created),
                  suite: r.suiteName ?? '',
                  folders: String(r.folders),
                })}
          </p>
          {r.variables.length > 0 && (
            <p>
              {t('import.collectionVars', { names: r.variables.map((v) => `{{${v}}}`).join(', ') })}
            </p>
          )}
          {r.scripts > 0 && <p>{t('import.collectionScripts', { n: String(r.scripts) })}</p>}
          {r.skipped.length > 0 && (
            <div>
              <p>{t('import.collectionSkipped', { n: String(r.skipped.length) })}</p>
              <ul className="list-disc pl-5">
                {r.skipped.slice(0, 20).map((s) => (
                  <li key={s.name}>
                    {s.name}: {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Link
            className="inline-block underline"
            href={isApiProject ? `/projects/${projectId}/api` : `/projects/${projectId}`}
          >
            {t('import.openWorkspace')}
          </Link>
        </Card>
      )}
      <Card className="space-y-2">
        <h3 className="font-medium">{t('import.postman')}</h3>
        <p className="text-xs text-muted">{t('import.postmanHint')}</p>
        <input
          type="file"
          accept=".json"
          className="block text-sm"
          onChange={readFile}
          disabled={!canWrite}
        />
        <Button
          onClick={importPostman}
          disabled={!canWrite || !postman.trim() || busy !== undefined}
        >
          {t('import.postmanButton')}
        </Button>
      </Card>
      <Card className="space-y-2">
        <h3 className="font-medium">{t('import.curl')}</h3>
        <p className="text-xs text-muted">{t('import.curlHint')}</p>
        <textarea
          aria-label={t('import.curl')}
          className="h-24 w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs"
          value={curl}
          disabled={!canWrite}
          onChange={(e) => setCurl(e.target.value)}
        />
        <Button
          onClick={importCurl}
          disabled={!canWrite || curl.trim().length < 5 || busy !== undefined}
        >
          {t('import.curlButton')}
        </Button>
      </Card>
    </div>
  );
}
