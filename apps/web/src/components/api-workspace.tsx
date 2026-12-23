'use client';
import {
  DataTablePicker,
  DataTableSelect,
  linkFields,
  linkOf,
  type TableLink,
} from '@/components/data-table-picker';
import { DeleteTestDialog } from '@/components/delete-test';
import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canonicalJson, CURRENT_SCHEMA_VERSION, type Step } from '@flowtest/test-format';
import { isFinishedRun } from '@flowtest/contracts';
import { FolderPlus, Plus } from 'lucide-react';
import { Button, ErrorNote } from '@/components/form';
import type { ValueCheck } from '@/components/json-viewer';
import { ResponsePanel } from '@/components/response-panel';
import { RunStatusBadge } from '@/components/run-status';
import { useTestRuns } from '@/components/run-panel';
import { StepEditor } from '@/components/step-editor';
import { TestHeaders, type TestHeaderRow } from '@/components/test-headers';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { suiteOptions, useEnvironments, useSuites } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';
import type { SendResult } from '@/components/api-step-fields';

const selectClass = 'rounded-control border border-border bg-surface px-2 py-1.5 text-sm';
const newId = () => `s_${Math.random().toString(36).slice(2, 10)}`;

const starterSteps = (): Step[] => [
  {
    id: newId(),
    type: 'apiRequest',
    method: 'GET',
    url: '{{baseUrl}}/',
    headers: [],
    query: [],
    save: [],
  },
  { id: newId(), type: 'apiAssert', check: 'status', path: '', compare: 'equals', expected: '200' },
];

/** All tests of a project, a page at a time, so the tree can show every request. */
function useAllTests(projectId: string) {
  return useQuery({
    queryKey: ['api-workspace-tests', projectId],
    queryFn: async () => {
      const items = [];
      let cursor: string | undefined;
      for (let page = 0; page < 30; page++) {
        const res = await api.GET('/api/v1/projects/{projectId}/tests', {
          params: {
            path: { projectId },
            query: { archived: 'exclude', limit: 100, ...(cursor && { cursor }) },
          },
        });
        if (!res.data) break;
        items.push(...res.data.items);
        cursor = res.data.nextCursor ?? undefined;
        if (!cursor) break;
      }
      return items;
    },
  });
}

/** The Postman-style screen of an API project: requests on the left, builder in the middle, answer on the right. */
export function ApiWorkspace({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const canWrite = useCan('tests.write');
  const canRun = useCan('runs.start');
  const suites = useSuites(projectId).data ?? [];
  const tests = useAllTests(projectId);
  const envs = useEnvironments(projectId).data ?? [];
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState<'request' | 'folder' | null>(null);
  const [newName, setNewName] = useState('');
  const [newParent, setNewParent] = useState('');
  const [newTableId, setNewTableId] = useState('');

  const refreshTree = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['api-workspace-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
    ]);
  };

  // Restore the last request opened in this project.
  useEffect(() => {
    if (!selected && tests.data?.length) {
      const saved = sessionStorage.getItem(`ft-api-${projectId}`);
      setSelected(tests.data.find((x) => x.id === saved)?.id ?? tests.data[0]!.id);
    }
  }, [tests.data, selected, projectId]);
  useEffect(() => {
    if (selected) sessionStorage.setItem(`ft-api-${projectId}`, selected);
  }, [selected, projectId]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    if (adding === 'folder') {
      const res = await api.POST('/api/v1/projects/{projectId}/suites', {
        params: { path: { projectId } },
        body: { name: newName, parentId: newParent || null },
      });
      if (!res.data) return setError(errorMessage(res.error));
    } else {
      const res = await api.POST('/api/v1/projects/{projectId}/tests', {
        params: { path: { projectId } },
        body: {
          name: newName,
          suiteId: newParent || null,
          definition: {
            schemaVersion: CURRENT_SCHEMA_VERSION,
            steps: starterSteps(),
            ...linkFields({ dataTableId: newTableId }),
          },
        },
      });
      if (!res.data) return setError(errorMessage(res.error));
      setSelected(res.data.id);
    }
    setNewName('');
    setNewTableId('');
    setAdding(null);
    await qc.invalidateQueries({ queryKey: ['data-tables', projectId] });
    await refreshTree();
  }

  const q = filter.trim().toLowerCase();
  const visible = (tests.data ?? []).filter((x) => !q || x.name.toLowerCase().includes(q));
  const options = suiteOptions(suites);

  function Branch({ parentId, depth }: { parentId: string | null; depth: number }) {
    const folders = suites.filter((s) => s.parentId === parentId);
    const here = visible.filter((x) => (x.suiteId ?? null) === parentId);
    return (
      <>
        {folders.map((f) => {
          const inside = visibleCount(f.id);
          if (q && inside === 0) return null;
          return (
            <li key={f.id}>
              <details open={!!q || depth < 1}>
                <summary
                  className="cursor-pointer truncate rounded px-2 py-1 text-sm font-medium hover:bg-soft"
                  style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
                >
                  {f.name}
                </summary>
                <ul>
                  <Branch parentId={f.id} depth={depth + 1} />
                </ul>
              </details>
            </li>
          );
        })}
        {here.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => setSelected(x.id)}
              aria-current={selected === x.id ? 'true' : undefined}
              className={`block w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-soft ${selected === x.id ? 'bg-soft font-medium' : ''}`}
              style={{ paddingLeft: `${1 + depth * 0.75}rem` }}
              title={x.name}
            >
              {x.name}
            </button>
          </li>
        ))}
      </>
    );
  }
  function visibleCount(suiteId: string): number {
    const direct = visible.filter((x) => x.suiteId === suiteId).length;
    return (
      direct +
      suites.filter((s) => s.parentId === suiteId).reduce((n, s) => n + visibleCount(s.id), 0)
    );
  }

  return (
    <div className="space-y-3">
      <ErrorNote>{error}</ErrorNote>
      <div className="grid items-start gap-3 lg:grid-cols-[15rem_minmax(0,1.25fr)_minmax(0,1fr)]">
        <aside
          aria-label={t('apiw.tests')}
          className="space-y-2 rounded-lg border border-border bg-surface p-2 lg:sticky lg:top-2"
        >
          <div className="flex flex-wrap items-center gap-1">
            {canWrite && (
              <>
                <Button
                  variant="secondary"
                  className="!min-h-8 !px-2 !py-1"
                  onClick={() => setAdding('request')}
                >
                  <Plus aria-hidden className="mr-1 inline size-3.5" />
                  {t('apiw.newRequest')}
                </Button>
                <Button
                  variant="secondary"
                  className="!min-h-8 !px-2 !py-1"
                  onClick={() => setAdding('folder')}
                  aria-label={t('apiw.newFolder')}
                  title={t('apiw.newFolder')}
                >
                  <FolderPlus aria-hidden className="size-4" />
                </Button>
              </>
            )}
            <Link href={`/projects/${projectId}/import`} className="ml-auto text-xs underline">
              {t('apiw.import')}
            </Link>
          </div>
          {adding && (
            <form onSubmit={create} className="space-y-1 rounded border border-border bg-soft p-2">
              <input
                autoFocus
                required
                maxLength={120}
                aria-label={adding === 'folder' ? t('apiw.folderName') : t('apiw.requestName')}
                placeholder={adding === 'folder' ? t('apiw.folderName') : t('apiw.requestName')}
                className={`${selectClass} w-full`}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <select
                aria-label={t('cases.parentSuite')}
                className={`${selectClass} w-full`}
                value={newParent}
                onChange={(e) => setNewParent(e.target.value)}
              >
                <option value="">{t('suites.unsorted')}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              {adding === 'request' && (
                <DataTableSelect
                  projectId={projectId}
                  label={t('apiw.dataTable')}
                  noneLabel={t('apiw.noDataTable')}
                  value={newTableId}
                  onChange={setNewTableId}
                />
              )}
              <div className="flex gap-1">
                <Button type="submit" className="!min-h-8 !px-3 !py-1">
                  {t('projects.create')}
                </Button>
                <Button
                  variant="secondary"
                  className="!min-h-8 !px-3 !py-1"
                  onClick={() => setAdding(null)}
                >
                  {t('common.cancel')}
                </Button>
              </div>
            </form>
          )}
          <input
            type="search"
            aria-label={t('apiw.search')}
            placeholder={t('apiw.search')}
            className={`${selectClass} w-full`}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <ul className="max-h-[70vh] overflow-auto">
            <Branch parentId={null} depth={0} />
          </ul>
          {tests.data && tests.data.length === 0 && (
            <p className="px-1 text-xs text-muted">{t('apiw.noTests')}</p>
          )}
        </aside>
        {selected ? (
          <Editor
            key={selected}
            projectId={projectId}
            testId={selected}
            envs={envs}
            canWrite={canWrite}
            canRun={canRun}
            onChanged={refreshTree}
            onDeleted={async () => {
              setSelected(undefined);
              sessionStorage.removeItem(`ft-api-${projectId}`);
              await refreshTree();
              toast.success(t('apiw.deleted'));
            }}
          />
        ) : (
          <p className="col-span-2 rounded-lg border border-dashed border-border p-6 text-sm text-muted">
            {t('apiw.pickOne')}
          </p>
        )}
      </div>
    </div>
  );
}

type EditorProps = {
  projectId: string;
  testId: string;
  envs: { id: string; name: string; isDefault?: boolean }[];
  canWrite: boolean;
  canRun: boolean;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
};

function Editor({ projectId, testId, envs, canWrite, canRun, onChanged, onDeleted }: EditorProps) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['test', testId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/tests/{testId}', { params: { path: { testId } } });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
  });
  const runs = useTestRuns(testId);
  const [steps, setSteps] = useState<Step[]>([]);
  const [link, setLink] = useState<TableLink>({ dataTableId: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [headers, setHeaders] = useState<TestHeaderRow[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [environmentId, setEnvironmentId] = useState('');
  const [result, setResult] = useState<SendResult>();
  const [kept, setKept] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!detail.data) return;
    const key = `${detail.data.id}:${detail.data.currentVersion}`;
    if (key === loadedKey) return;
    setSteps(detail.data.definition.steps);
    setLink(linkOf(detail.data.definition));
    setHeaders(detail.data.definition.headers ?? []);
    setLoadedKey(key);
  }, [detail.data, loadedKey]);

  const dirty = useMemo(() => {
    if (!detail.data) return false;
    return (
      JSON.stringify(steps) !== JSON.stringify(detail.data.definition.steps) ||
      canonicalJson(link) !== canonicalJson(linkOf(detail.data.definition)) ||
      JSON.stringify(headers) !== JSON.stringify(detail.data.definition.headers ?? [])
    );
  }, [steps, link, headers, detail.data]);

  async function save(): Promise<boolean> {
    if (!detail.data) return false;
    setError(undefined);
    setMsg(undefined);
    const res = await api.POST('/api/v1/tests/{testId}/versions', {
      params: { path: { testId } },
      body: {
        definition: {
          schemaVersion: detail.data.definition.schemaVersion,
          steps,
          ...linkFields(link),
          ...(headers.length > 0 && { headers }),
        },
        baseVersion: detail.data.currentVersion,
      },
    });
    if (res.error || !res.data) {
      setError(errorMessage(res.error));
      return false;
    }
    setMsg(t('apiw.saved'));
    await qc.invalidateQueries({ queryKey: ['test', testId] });
    await qc.invalidateQueries({ queryKey: ['data-tables', projectId] });
    await qc.invalidateQueries({ queryKey: ['data-table'] });
    await onChanged();
    return true;
  }

  async function run() {
    if (dirty && !(await save())) return;
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/tests/{testId}/runs', {
      params: { path: { testId } },
      body: { ...(environmentId && { environmentId }) },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['runs', testId] });
  }

  /** Click-to-check: a clicked value in the response becomes a check at the end of the test. */
  function addCheck(c: ValueCheck) {
    const text = typeof c.value === 'string' ? c.value : JSON.stringify(c.value);
    const step: Step = {
      id: newId(),
      type: 'apiAssert',
      check: 'jsonPath',
      path: c.path,
      compare: c.kind === 'exists' ? 'exists' : 'equals',
      expected: c.kind === 'exists' ? '' : text,
    };
    setSteps((s) => [...s, step]);
    setMsg(t('apiw.checkAdded', { path: c.path }));
  }

  if (detail.isError) return <ErrorNote>{errorMessage(detail.error)}</ErrorNote>;
  if (!detail.data) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  const editable = canWrite && !detail.data.archived;
  const checks = steps.filter((s) => s.type === 'apiAssert').length;
  return (
    <>
      <section
        aria-label={t('apiw.title')}
        className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto min-w-0 truncate text-base font-semibold" title={detail.data.name}>
            {detail.data.name}
          </h2>
          {dirty && <span className="text-xs text-muted">{t('apiw.unsaved')}</span>}
          <label className="text-xs">
            <span className="sr-only">{t('apiw.environment')}</span>
            <select
              className={selectClass}
              value={environmentId}
              onChange={(e) => setEnvironmentId(e.target.value)}
              aria-label={t('apiw.environment')}
            >
              <option value="">{t('runs.defaultEnv')}</option>
              {envs.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          {editable && (
            <Button variant="secondary" onClick={() => void save()} disabled={!dirty}>
              {t('apiw.save')}
            </Button>
          )}
          {canRun && (
            <Button onClick={run} disabled={busy}>
              {busy ? t('apiw.running') : t('apiw.run')}
            </Button>
          )}
        </div>
        {envs.length === 0 && <p className="text-xs text-muted">{t('apiw.noEnvironment')}</p>}
        <ErrorNote>{error}</ErrorNote>
        {msg && (
          <p role="status" className="text-xs text-muted">
            {msg}
          </p>
        )}
        <DataTablePicker
          projectId={projectId}
          label={t('apiw.dataTable')}
          noneLabel={t('apiw.noDataTable')}
          hint={t('apiw.dataTableHint')}
          link={link}
          onChange={setLink}
          disabled={!editable}
        />
        <TestHeaders rows={headers} onChange={setHeaders} editable={editable} />
        <StepEditor
          key={loadedKey}
          startOpen
          projectKind="API"
          projectId={projectId}
          steps={steps}
          onChange={setSteps}
          readOnly={!editable}
          api={{
            environmentId: environmentId || undefined,
            headers,
            variables: kept,
            lastBody: result?.record?.response?.body,
            onResult: (r) => {
              setResult(r);
              setKept((k) => ({ ...k, ...r.saved }));
            },
          }}
        />
        {editable && (
          <div className="text-right">
            <Button variant="ghostDanger" onClick={() => setConfirmDelete(true)}>
              {t('apiw.archive')}
            </Button>
            <div className="text-left">
              <DeleteTestDialog
                projectId={projectId}
                target={confirmDelete ? { id: testId, name: detail.data.name } : undefined}
                onClose={() => setConfirmDelete(false)}
                onDeleted={onDeleted}
              />
            </div>
          </div>
        )}
        <p className="text-xs text-muted">
          {t('apiw.checks')}: {checks}
        </p>
      </section>
      <section
        aria-label={t('apiw.response')}
        className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 lg:sticky lg:top-2"
      >
        <h2 className="text-sm font-semibold">{t('apiw.response')}</h2>
        <ResponsePanel
          record={result?.record}
          error={result?.error}
          onCheck={editable ? addCheck : undefined}
        />
      </section>
      <section
        aria-label={t('apiw.results')}
        className="rounded-lg border border-border bg-surface p-3 lg:col-span-3"
      >
        <h2 className="mb-2 text-sm font-semibold">{t('apiw.results')}</h2>
        {!runs.data?.length ? (
          <p className="text-xs text-muted">{t('apiw.noRuns')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {runs.data.slice(0, 8).map((r) => (
              <li key={r.id}>
                <Link
                  href={`/projects/${projectId}/runs/${r.id}`}
                  className="flex items-center gap-2 rounded border border-border px-2 py-1 text-xs hover:bg-soft"
                >
                  <RunStatusBadge status={r.status} />
                  <span className="text-muted">{new Date(r.createdAt).toLocaleString()}</span>
                  {!isFinishedRun(r.status) && <span aria-hidden>…</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
