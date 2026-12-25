'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';
import type { PlaywrightPreview, PlaywrightResult } from '@flowtest/contracts';
import { PlaywrightVariables } from '@/components/playwright-variables';
import { FilePicker } from '@/components/file-picker';
import { Button, Card, ErrorNote, buttonClass } from '@/components/form';
import { StatusBadge } from '@/components/ui/status-badge';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { suiteOptions, useSuites } from '@/lib/library';
import { readFiles, type TextFile } from '@/lib/playwright-files';
import { errorMessage } from '@/lib/session';

const MAX_TESTS = 200;
type FoundTest = PlaywrightPreview['tests'][number];
type Issue = FoundTest['issues'][number];

const variableList = (names: string[]) => names.map((v) => `{{${v}}}`).join(', ');
const some = (n: number, one: 'missingOne' | 'foundOne' | 'importOne' | 'doneOne' | 'chosenOne') =>
  n === 1
    ? t(`pwimport.${one}`)
    : t(`pwimport.${one.slice(0, -3) as 'missing' | 'found' | 'import' | 'done' | 'chosen'}`, {
        n: String(n),
      });

/** Choose files, look at what each test becomes, then import the chosen ones. */
export function PlaywrightImport({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const suites = useSuites(projectId).data ?? [];
  const [from, setFrom] = useState<{ kind: 'files' | 'folder'; files: File[] }>();
  const [read, setRead] = useState<TextFile[]>([]);
  const [preview, setPreview] = useState<PlaywrightPreview>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [suiteId, setSuiteId] = useState('');
  const [busy, setBusy] = useState<'look' | 'import'>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<PlaywrightResult>();

  function choose(kind: 'files' | 'folder', files: File[]) {
    setFrom({ kind, files });
    setPreview(undefined);
    setResult(undefined);
    setError(undefined);
  }

  async function look() {
    if (!from) return;
    setBusy('look');
    setError(undefined);
    setResult(undefined);
    try {
      const r = await readFiles(from.files);
      if ('problem' in r) return setError(t(`pwimport.${r.problem}`));
      const res = await api.POST('/api/v1/projects/{projectId}/playwright/preview', {
        params: { path: { projectId } },
        body: { files: r.files },
      });
      if (!res.data) return setError(errorMessage(res.error));
      setRead(r.files);
      setPreview(res.data);
      setPicked(new Set(res.data.tests.filter((x) => !x.skipped && !x.exists).map((x) => x.key)));
    } catch {
      setError(t('common.tryAgain'));
    } finally {
      setBusy(undefined);
    }
  }

  async function run() {
    setBusy('import');
    setError(undefined);
    try {
      const res = await api.POST('/api/v1/projects/{projectId}/playwright/import', {
        params: { path: { projectId } },
        body: { files: read, keys: [...picked], ...(suiteId && { suiteId }) },
      });
      if (!res.data) return setError(errorMessage(res.error));
      setResult(res.data);
      setPreview(undefined);
      setFrom(undefined);
      setRead([]);
    } catch {
      setError(t('common.tryAgain'));
    } finally {
      setBusy(undefined);
      // Some tests may be saved even when a later one failed.
      await Promise.all(
        [['tests', projectId], ['suites', projectId], ['tags', projectId], ['projects']].map(
          (queryKey) => qc.invalidateQueries({ queryKey }),
        ),
      );
    }
  }

  const chosen = (kind: 'files' | 'folder') =>
    from?.kind === kind
      ? kind === 'folder'
        ? (from.files[0]?.webkitRelativePath.split('/')[0] ?? '')
        : from.files.length === 1
          ? from.files[0]!.name
          : some(from.files.length, 'chosenOne')
      : undefined;

  return (
    <div className="space-y-4">
      <div className="max-w-3xl space-y-2 text-sm text-muted">
        <p>{t('pwimport.intro')}</p>
        <p>{t('pwimport.limits')}</p>
      </div>
      <Card>
        <div className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <FilePicker
            label={t('pwimport.files')}
            accept=".ts,.js,.tsx,.jsx,.mts,.mjs,.cts,.cjs,.json"
            many={{ chosen: chosen('files'), onPick: (f) => choose('files', f) }}
          />
          <FilePicker
            label={t('pwimport.folder')}
            accept=""
            many={{ folder: true, chosen: chosen('folder'), onPick: (f) => choose('folder', f) }}
          />
          <Button onClick={look} disabled={!from || busy !== undefined}>
            {busy === 'look' ? t('pwimport.reading') : t('pwimport.look')}
          </Button>
        </div>
      </Card>
      <ErrorNote>{error}</ErrorNote>
      <div aria-live="polite" className="space-y-4">
        {result && <Done projectId={projectId} result={result} />}
        {result && <PlaywrightVariables projectId={projectId} names={result.variables} />}
        {preview && (
          <>
            <Remarks preview={preview} />
            <PlaywrightVariables projectId={projectId} names={preview.variables} />
            {preview.tests.length === 0 ? (
              <p className="text-sm">{t('pwimport.none')}</p>
            ) : (
              <Card className="!p-0">
                <Found tests={preview.tests} picked={picked} onPick={setPicked} />
                <div className="flex flex-wrap items-end gap-3 border-t border-border p-4">
                  <label className="block min-w-0 text-sm font-medium sm:w-64">
                    {t('pwimport.where')}
                    <select
                      className="mt-1 block h-10 w-full rounded-control border border-border bg-surface px-3 text-sm"
                      value={suiteId}
                      onChange={(e) => setSuiteId(e.target.value)}
                    >
                      <option value="">{t('pwimport.perFile')}</option>
                      {suiteOptions(suites).map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    onClick={run}
                    disabled={busy !== undefined || picked.size === 0 || picked.size > MAX_TESTS}
                  >
                    {busy === 'import' ? t('pwimport.importing') : some(picked.size, 'importOne')}
                  </Button>
                  {picked.size > MAX_TESTS && (
                    <p className="text-sm text-bad">{t('pwimport.max')}</p>
                  )}
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Remarks({ preview }: { preview: PlaywrightPreview }) {
  const { problems, notes, variables, baseUrl } = preview;
  if (!problems.length && !notes.length && !variables.length && !baseUrl) return null;
  return (
    <Card className="space-y-3 text-sm">
      {baseUrl && <p className="break-words">{t('pwimport.baseUrl', { url: baseUrl })}</p>}
      {variables.length > 0 && (
        <p className="break-words">{t('pwimport.variables', { names: variableList(variables) })}</p>
      )}
      {problems.length > 0 && (
        <div>
          <h3 className="font-medium">{t('pwimport.problems')}</h3>
          <ul className="list-disc space-y-1 pl-5">
            {problems.map((p, i) => (
              <li key={i} className="break-words">
                {p.file}: {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Issues title={t('pwimport.notes')} list={notes} />
    </Card>
  );
}

function Issues({ title, list }: { title: string; list: Issue[] }) {
  if (!list.length) return null;
  return (
    <div className="min-w-0">
      <h4 className="text-sm font-medium">{title}</h4>
      <ul className="mt-1 space-y-2">
        {list.map((i, n) => (
          <li key={n} className="text-sm">
            <span className="text-xs text-muted">
              {i.file}, {t('pwimport.line', { n: String(i.line) })}
            </span>
            <code className="block break-words font-mono text-xs">{i.code}</code>
            <span className="block break-words">{i.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Found({
  tests,
  picked,
  onPick,
}: {
  tests: FoundTest[];
  picked: Set<string>;
  onPick: (keys: Set<string>) => void;
}) {
  const part = tests.filter((x) => x.issues.some((i) => i.level === 'missing')).length;
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    onPick(next);
  };
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-4">
        <h3 className="font-medium">{some(tests.length, 'foundOne')}</h3>
        <p className="text-sm text-muted">
          {t('pwimport.summary', { ok: String(tests.length - part), part: String(part) })}
        </p>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={picked.size === tests.length}
            onChange={(e) => onPick(new Set(e.target.checked ? tests.map((x) => x.key) : []))}
          />
          {t('pwimport.selectAll')}
        </label>
      </div>
      <ul>
        {tests.map((x) => (
          <li key={x.key} className="border-t border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex min-w-0 flex-1 basis-64 items-center gap-2">
                <input
                  type="checkbox"
                  className="shrink-0"
                  checked={picked.has(x.key)}
                  onChange={() => toggle(x.key)}
                />
                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium">{x.name}</span>
                  <span className="block break-words text-xs text-muted">
                    {x.file}, {t('pwimport.line', { n: String(x.line) })}
                  </span>
                </span>
              </label>
              <Badges test={x} />
            </div>
            <details className="mt-2 pl-6">
              <summary className="cursor-pointer text-sm text-muted hover:text-text">
                {t('pwimport.show')}
                <span className="sr-only">: {x.name}</span>
              </summary>
              <div className="mt-2 grid gap-4 lg:grid-cols-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-medium">{t('pwimport.stepsTitle')}</h4>
                  <ol className="mt-1 list-decimal space-y-1 pl-6 text-sm">
                    {x.steps.map((s, i) => (
                      <li
                        key={i}
                        className={`break-words ${s.missing ? 'rounded bg-warn-soft px-2 py-1 text-warn' : ''}`}
                      >
                        {s.text}
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="min-w-0 space-y-4">
                  <Issues
                    title={t('pwimport.missingTitle')}
                    list={x.issues.filter((i) => i.level === 'missing')}
                  />
                  <Issues
                    title={t('pwimport.changedTitle')}
                    list={x.issues.filter((i) => i.level === 'changed')}
                  />
                </div>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

const alert = <CircleAlert aria-hidden className="size-3.5" />;
const info = <Info aria-hidden className="size-3.5" />;

function Badges({ test }: { test: FoundTest }) {
  const missing = test.issues.filter((i) => i.level === 'missing').length;
  const changed = test.issues.length - missing;
  const made = test.steps.filter((s) => !s.missing).length;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted">{t('pwimport.steps', { n: String(made) })}</span>
      {missing > 0 ? (
        <StatusBadge tone="warn" icon={alert}>
          {some(missing, 'missingOne')}
        </StatusBadge>
      ) : (
        <StatusBadge tone="ok">{t('pwimport.complete')}</StatusBadge>
      )}
      {changed > 0 && (
        <StatusBadge tone="info" icon={info}>
          {t('pwimport.changed', { n: String(changed) })}
        </StatusBadge>
      )}
      {!test.hasChecks && (
        <StatusBadge tone="warn" icon={alert}>
          {t('pwimport.noChecks')}
        </StatusBadge>
      )}
      {test.skipped && <StatusBadge tone="neutral">{t('pwimport.skipped')}</StatusBadge>}
      {test.exists && <StatusBadge tone="neutral">{t('pwimport.exists')}</StatusBadge>}
    </span>
  );
}

function Done({ projectId, result }: { projectId: string; result: PlaywrightResult }) {
  const unfinished = result.tests.filter((x) => x.missing > 0);
  return (
    <Card className="space-y-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <CheckCircle2 aria-hidden className="size-4 text-ok" />
        {some(result.created, 'doneOne')}
      </p>
      {result.variables.length > 0 && (
        <p className="break-words">
          {t('pwimport.variables', { names: variableList(result.variables) })}
        </p>
      )}
      {unfinished.length > 0 && (
        <div className="space-y-1">
          <p>{t('pwimport.finish')}</p>
          <ul className="list-disc space-y-1 pl-5">
            {unfinished.map((x) => (
              <li key={x.id}>
                <Link className="underline" href={`/projects/${projectId}/tests/${x.id}`}>
                  {x.name}
                </Link>{' '}
                <span className="text-muted">({some(x.missing, 'missingOne')})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link href={`/projects/${projectId}`} className={buttonClass('secondary')}>
        {t('pwimport.openTests')}
      </Link>
    </Card>
  );
}
