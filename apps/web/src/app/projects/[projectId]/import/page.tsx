'use client';
import { useState, type ChangeEvent } from 'react';
import { useParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { OpenApiPreview, OpenApiResult } from '@flowtest/contracts';
import { ApiTestingGate } from '@/components/api-testing-gate';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { CollectionImport } from '@/components/collection-import';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t, type MessageKey } from '@/lib/i18n';
import { useProject, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

export default function ImportPage() {
  return (
    <ApiTestingGate>
      <Page />
    </ApiTestingGate>
  );
}

function Page() {
  const { projectId } = useParams<{ projectId: string }>();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const suites = useSuites(projectId).data ?? [];
  const canWrite = useCan('tests.write') && !project?.archived;
  const canUrl = useCan('org.settings');
  const [content, setContent] = useState('');
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'file' | 'paste' | 'url'>('file');
  const [gen, setGen] = useState<'contract' | 'security'>('contract');
  const [suiteId, setSuiteId] = useState('');
  const [suiteName, setSuiteName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<OpenApiPreview>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<OpenApiResult>();

  const source = () => ({ ...(mode === 'url' ? { url: url.trim() } : { content }), mode: gen });
  const hasSource = mode === 'url' ? !!url.trim() : !!content.trim();
  const target = () => (suiteId ? { suiteId } : {});

  async function readFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) setContent(await file.text());
  }
  async function look(next?: string) {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/openapi/preview', {
      params: { path: { projectId } },
      body: { ...source(), ...(next !== undefined ? (next ? { suiteId: next } : {}) : target()) },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setPreview(res.data);
    setPicked(
      new Set(
        res.data.operations
          .filter((o) => o.state !== 'unchanged' && o.state !== 'edited')
          .map((o) => o.key),
      ),
    );
  }
  async function run() {
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/openapi/import', {
      params: { path: { projectId } },
      body: {
        ...source(),
        ...target(),
        ...(suiteName.trim() ? { suiteName: suiteName.trim() } : {}),
        keys: [...picked],
      },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setResult(res.data);
    setPreview(undefined);
    await qc.invalidateQueries({ queryKey: ['suites', projectId] });
    await qc.invalidateQueries({ queryKey: ['tests', projectId] });
  }
  const toggle = (key: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('tab.tests'), href: `/projects/${projectId}` },
          { label: t('openapi.title') },
        ]}
      />
      <h2 className="text-xl font-semibold">{t('openapi.title')}</h2>
      <p className="text-sm text-muted">{t('openapi.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      {result && (
        <Card>
          <p className="font-medium">
            {t('openapi.done', {
              suite: result.suiteName,
              created: String(result.created),
              updated: String(result.updated),
              unchanged: String(result.unchanged),
            })}
          </p>
          {result.kept.length > 0 && (
            <p className="mt-2 text-sm">
              {t('openapi.kept')}: {result.kept.join(', ')}
            </p>
          )}
          {result.removed.length > 0 && (
            <p className="mt-2 text-sm">
              {t('openapi.removed')}: {result.removed.join(', ')}
            </p>
          )}
          <a className="mt-2 inline-block text-sm underline" href={`/projects/${projectId}`}>
            {t('openapi.open')}
          </a>
        </Card>
      )}
      <Card className="space-y-3">
        <div role="tablist" aria-label={t('openapi.how')} className="flex flex-wrap gap-1">
          {(
            [
              ['file', t('openapi.tabFile')],
              ['paste', t('openapi.tabPaste')],
              ...(canUrl ? [['url', t('openapi.tabUrl')]] : []),
            ] as ['file' | 'paste' | 'url', string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`import-tab-${id}`}
              aria-selected={mode === id}
              aria-controls="import-panel"
              onClick={() => setMode(id)}
              className={`min-h-10 rounded-control border px-4 text-sm font-medium ${
                mode === id
                  ? 'border-primary bg-primary text-primary-contrast'
                  : 'border-border bg-surface hover:bg-soft'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="import-panel"
          aria-labelledby={`import-tab-${mode}`}
          className="space-y-2"
        >
          <p className="text-xs text-muted">{t('openapi.formats')}</p>
          {mode === 'file' && (
            <label className="block text-sm font-medium">
              {t('openapi.file')}
              <input
                type="file"
                accept=".json,.yaml,.yml"
                className="mt-1 block text-sm"
                onChange={readFile}
              />
            </label>
          )}
          {mode === 'paste' && (
            <label className="block text-sm font-medium">
              {t('openapi.paste')}
              <textarea
                className="mt-1 h-32 w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs"
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </label>
          )}
          {mode === 'url' && canUrl && (
            <Field
              label={t('openapi.url')}
              hint={t('openapi.urlHint')}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t('import.mode')}</legend>
          {(['contract', 'security'] as const).map((m) => (
            <label key={m} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="gen-mode"
                className="mt-1"
                checked={gen === m}
                onChange={() => {
                  setGen(m);
                  setPreview(undefined);
                  setSuiteId('');
                }}
              />
              <span>
                <span className="font-medium">{t(`import.mode.${m}` as MessageKey)}</span>
                <span className="block text-xs text-muted">
                  {t(`import.mode.${m}Hint` as MessageKey)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="block text-sm font-medium">
          {t('openapi.suite')}
          <select
            className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
            value={suiteId}
            onChange={(e) => {
              setSuiteId(e.target.value);
              if (preview) void look(e.target.value);
            }}
          >
            <option value="">{t('openapi.newSuite')}</option>
            {suites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {!suiteId && (
          <Field
            label={t('openapi.suiteName')}
            value={suiteName}
            onChange={(e) => setSuiteName(e.target.value)}
            hint={t('openapi.suiteNameHint')}
          />
        )}
        <Button onClick={() => look()} disabled={busy || !hasSource}>
          {busy ? t('openapi.reading') : t('openapi.preview')}
        </Button>
      </Card>
      {preview && (
        <Card>
          <h3 className="font-medium">
            {preview.title} {preview.version && `(${preview.version})`}
          </h3>
          {preview.serverUrl && (
            <p className="text-sm text-muted">{t('openapi.server', { url: preview.serverUrl })}</p>
          )}
          {preview.operations.some((o) => o.state === 'changed' || o.state === 'edited') && (
            <p role="status" className="mt-2 rounded border border-border bg-soft p-2 text-sm">
              {t('import.drift')}
            </p>
          )}
          <ul className="mt-3 divide-y divide-border text-sm">
            {preview.operations.map((o) => (
              <li key={o.key} className="flex flex-wrap items-center gap-3 py-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={picked.has(o.key)}
                    onChange={() => toggle(o.key)}
                    disabled={!canWrite}
                  />
                  <span className="font-mono">{o.key}</span>
                </label>
                <span className="text-muted">{o.summary}</span>
                <span className="ml-auto text-xs">
                  {t(`openapi.state.${o.state}` as MessageKey)}
                </span>
              </li>
            ))}
          </ul>
          {preview.removed.length > 0 && (
            <p className="mt-2 text-sm">
              {t('openapi.removed')}: {preview.removed.join(', ')}
            </p>
          )}
          {canWrite ? (
            <Button className="mt-3" onClick={run} disabled={busy || picked.size === 0}>
              {t('openapi.import', { n: String(picked.size) })}
            </Button>
          ) : (
            <p className="mt-3 text-sm text-muted">{t('openapi.needRole')}</p>
          )}
        </Card>
      )}
      <h2 className="pt-2 text-xl font-semibold">
        {t('import.postman')} / {t('import.curl')}
      </h2>
      <CollectionImport
        projectId={projectId}
        canWrite={canWrite}
        isApiProject={project?.kind === 'API'}
      />
    </div>
  );
}
