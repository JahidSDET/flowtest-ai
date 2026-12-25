'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CURRENT_SCHEMA_VERSION,
  canonicalJson,
  diffDefinitions,
  hasNoChecks,
  variablesUsed,
  type DiffLine,
  type Step,
  type TestDefinition,
} from '@flowtest/test-format';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { RunHistory } from '@/components/run-panel';
import { StepEditor } from '@/components/step-editor';
import { CircleHelp } from 'lucide-react';
import { Popover } from '@/components/ui/popover';
import { TestHeaders, type TestHeaderRow } from '@/components/test-headers';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import {
  DataTablePicker,
  linkFields,
  linkOf,
  type TableLink,
} from '@/components/data-table-picker';
import { StartSignedIn } from '@/components/start-signed-in';
import { DeleteTestDialog } from '@/components/delete-test';
import { LiveRecorder } from '@/components/live-recorder';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  suiteOptions,
  useDataTables,
  useProject,
  useCustomItems,
  useStepGroups,
  useSuites,
  useTags,
  useVariableKeys,
} from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

// The code viewer is only needed on its own tab, so it loads when first opened.
const CodeView = dynamic(() => import('@/components/code-view'), {
  loading: () => <LoadingSkeleton label={t('code.loading')} rows={2} />,
});

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const { projectId, testId } = useParams<{ projectId: string; testId: string }>();
  const qc = useQueryClient();
  const project = useProject(projectId).data;
  const suites = useSuites(projectId).data ?? [];
  const tags = useTags(projectId).data ?? [];
  const router = useRouter();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canWrite = useCan('tests.write') && !project?.archived;
  const [tab, setTab] = useState<'steps' | 'code' | 'runs' | 'history'>('steps');
  const [recording, setRecording] = useState(false);
  const groups = useStepGroups(projectId).data ?? [];
  const customItems = useCustomItems(projectId, 'include').data ?? [];
  const tables = useDataTables(projectId).data ?? [];
  const variableKeys = useVariableKeys(projectId).data ?? [];
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const test = useQuery({
    queryKey: ['test', testId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/tests/{testId}', { params: { path: { testId } } });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
  });
  const data = test.data;
  const claudeDraft = data?.reviewNeeded === true;
  async function approve() {
    const res = await api.POST('/api/v1/tests/{testId}/review', { params: { path: { testId } } });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(t('test.reviewed'));
    await qc.invalidateQueries({ queryKey: ['test', testId] });
    await qc.invalidateQueries({ queryKey: ['tests', projectId] });
  }
  // Screenshots saved when the test was recorded, by step.
  const shots = useQuery({
    queryKey: ['test-screenshots', testId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/tests/{testId}/screenshots', {
        params: { path: { testId } },
      });
      return Object.fromEntries(
        (res.data?.items ?? []).flatMap((a) => (a.stepId ? [[a.stepId, a.id]] : [])),
      ) as Record<string, string>;
    },
  });

  // Local, unsaved edits. They reset whenever a different version is loaded.
  const [steps, setSteps] = useState<Step[]>([]);
  const [link, setLink] = useState<TableLink>({ dataTableId: '' });
  const { dataTableId } = link;
  const [headers, setHeaders] = useState<TestHeaderRow[]>([]);
  const [versionNote, setVersionNote] = useState('');
  const [details, setDetails] = useState<{
    name: string;
    description: string;
    tagIds: string[];
  }>();
  useEffect(() => {
    if (!data) return;
    setSteps(data.definition.steps as Step[]);
    setLink(linkOf(data.definition));
    setHeaders(data.definition.headers ?? []);
    setDetails({
      name: data.name,
      description: data.description ?? '',
      tagIds: data.tags.map((x) => x.id),
    });
    // Only when the saved version or the record itself changes.
  }, [data?.currentVersion, data?.updatedAt]);

  const dirty = useMemo(
    () =>
      !!data &&
      (canonicalJson(steps) !== canonicalJson(data.definition.steps) ||
        canonicalJson(link) !== canonicalJson(linkOf(data.definition)) ||
        canonicalJson(headers) !== canonicalJson(data.definition.headers ?? [])),
    [steps, link, headers, data],
  );
  const used = useMemo(() => variablesUsed(steps), [steps]);
  // Variables the steps use that nothing defines. Step groups can bring their own, so they are not flagged.
  const undefinedVars = useMemo(() => {
    const columns = tables.find((x) => x.id === dataTableId)?.columns ?? [];
    const set = steps.flatMap((s) =>
      s.type === 'setVariable' ||
      s.type === 'saveValue' ||
      s.type === 'extractText' ||
      s.type === 'apiToken'
        ? [s.name]
        : s.type === 'apiRequest'
          ? s.save.map((v) => v.variable)
          : [],
    );
    const known = new Set(['baseUrl', ...variableKeys, ...columns, ...set]);
    const usesGroup = steps.some((s) => s.type === 'useStepGroup');
    return usesGroup ? [] : used.filter((v) => !known.has(v));
  }, [used, steps, tables, dataTableId, variableKeys]);

  // Ctrl+S (or Cmd+S) saves, like in any editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && tab === 'steps') {
        e.preventDefault();
        if (dirty && canWrite && !data?.archived) void saveSteps();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['test', testId] }),
      qc.invalidateQueries({ queryKey: ['versions', testId] }),
      qc.invalidateQueries({ queryKey: ['tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['suites', projectId] }),
      qc.invalidateQueries({ queryKey: ['suite-tests', projectId] }),
      qc.invalidateQueries({ queryKey: ['data-tables', projectId] }),
      qc.invalidateQueries({ queryKey: ['data-table'] }),
    ]);

  /** Puts this test case in a suite (or takes it out) right away; no need to press Save details. */
  async function moveToSuite(suiteId: string) {
    setError(undefined);
    setNote(undefined);
    const res = await api.PATCH('/api/v1/tests/{testId}', {
      params: { path: { testId } },
      body: { suiteId: suiteId || null },
    });
    if (res.error) return setError(errorMessage(res.error));
    toast.success(suiteId ? t('test.addedToSuite') : t('test.removedFromSuite'));
    await refresh();
  }

  async function saveDetails(e: FormEvent) {
    e.preventDefault();
    if (!details) return;
    setError(undefined);
    setNote(undefined);
    const res = await api.PATCH('/api/v1/tests/{testId}', {
      params: { path: { testId } },
      body: {
        name: details.name,
        description: details.description || null,
        tagIds: details.tagIds,
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setNote(t('settings.saved'));
    await refresh();
  }

  /** Adds a column to the chosen data table, with the current value copied into every row. */
  async function createColumn(name: string, sample: string): Promise<string | undefined> {
    const table = await api.GET('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId } },
    });
    if (!table.data) return errorMessage(table.error);
    const rows = table.data.rows.length > 0 ? table.data.rows : [{}];
    const res = await api.PATCH('/api/v1/data-tables/{dataTableId}', {
      params: { path: { dataTableId } },
      body: {
        columns: [...table.data.columns, name],
        rows: rows.map((r) => ({ ...r, [name]: sample })),
      },
    });
    if (res.error) return errorMessage(res.error);
    await qc.invalidateQueries({ queryKey: ['data-tables', projectId] });
    await qc.invalidateQueries({ queryKey: ['data-table', dataTableId] });
    return undefined;
  }

  async function saveSteps() {
    if (!data || saving) return;
    setError(undefined);
    setNote(undefined);
    setSaving(true);
    try {
      const definition: TestDefinition = {
        schemaVersion: data.definition.schemaVersion,
        steps,
        ...linkFields(link),
        ...(headers.length > 0 && { headers }),
      };
      const res = await api.POST('/api/v1/tests/{testId}/versions', {
        params: { path: { testId } },
        body: { definition, note: versionNote || undefined, baseVersion: data.currentVersion },
      });
      if (res.error || !res.data) return setError(errorMessage(res.error));
      setVersionNote('');
      setNote(
        res.data.changed
          ? t('test.saved', { n: String(res.data.version.version) })
          : t('test.unchanged'),
      );
      await refresh();
      setJustSaved(true);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (dirty) setJustSaved(false);
  }, [dirty]);

  async function unarchive() {
    setError(undefined);
    const res = await api.POST('/api/v1/tests/{testId}/unarchive', {
      params: { path: { testId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    await refresh();
  }

  if (test.isError) return <ErrorNote>{(test.error as Error).message}</ErrorNote>;
  if (!data || !details) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  const editable = canWrite && !data.archived;

  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.projects'), href: '/projects' },
          { label: project?.name ?? '…', href: `/projects/${projectId}` },
          { label: data.name },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{data.name}</h2>
        <span className="text-sm text-muted">
          {t('lib.version', { n: String(data.currentVersion) })}
        </span>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      {claudeDraft && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm"
        >
          <span>{t('test.claudeDraft')}</span>
          {canWrite && <Button onClick={approve}>{t('test.approve')}</Button>}
        </div>
      )}
      {!canWrite && <p className="text-sm text-muted">{t('test.readOnly')}</p>}
      {data.archived && <p className="text-sm text-muted">{t('test.archivedNote')}</p>}

      <div
        className={`grid gap-4 ${recording ? '' : 'xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start'}`}
      >
        <div className="min-w-0 space-y-4">
          <div role="tablist" className="flex gap-1 border-b border-border">
            {(['steps', 'code', 'runs', 'history'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? 'border-primary font-medium' : 'border-transparent text-muted'}`}
              >
                {t(
                  k === 'steps'
                    ? 'test.steps'
                    : k === 'code'
                      ? 'test.code'
                      : k === 'runs'
                        ? 'runs.tab'
                        : 'test.history',
                )}
              </button>
            ))}
          </div>

          {tab === 'runs' && <RunHistory projectId={projectId} testId={testId} />}

          {tab === 'steps' && recording && (
            <Card>
              <LiveRecorder
                projectId={projectId}
                testId={testId}
                onCancel={() => setRecording(false)}
                onAdded={(added, missing) => {
                  setSteps((cur) => [...cur, ...added]);
                  setRecording(false);
                  toast.success(t('test.recordAdded', { n: String(added.length) }));
                  if (missing.length > 0)
                    setNote(t('test.recordMissing', { names: missing.join(', ') }));
                }}
              />
              <Button variant="secondary" className="mt-3" onClick={() => setRecording(false)}>
                {t('test.recordBack')}
              </Button>
            </Card>
          )}
          {tab === 'steps' && !recording && (
            <Card>
              {steps.length === 0 && (
                <p className="mb-3 text-sm text-muted">{t('test.stepsIntro')}</p>
              )}
              <StartSignedIn
                projectId={projectId}
                testId={testId}
                checked={data?.startSignedIn ?? false}
                signInTestId={project?.signInTestId ?? null}
                isSignInTest={project?.signInTestId === testId}
                editable={editable}
                steps={steps}
              />
              <div className="mb-4 grid gap-3 xl:grid-cols-2 xl:items-start">
                <div className="rounded-md border border-border bg-soft p-3">
                  <DataTablePicker
                    projectId={projectId}
                    label={t('test.dataTable')}
                    noneLabel={t('test.noDataTable')}
                    hint={t('test.dataTableHint')}
                    link={link}
                    onChange={setLink}
                    disabled={!editable}
                  />
                </div>
                <TestHeaders rows={headers} onChange={setHeaders} editable={editable} />
              </div>
              {hasNoChecks(steps) && (
                <p
                  role="status"
                  className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-sm"
                >
                  <strong>{t('checks.title')}</strong> {t('checks.none')}
                </p>
              )}
              <StepEditor
                customItems={customItems}
                data={{
                  hasTable: !!dataTableId,
                  columns: tables.find((x) => x.id === dataTableId)?.columns ?? [],
                  savedNames: [
                    ...new Set([
                      ...variableKeys,
                      ...(tables.find((x) => x.id === dataTableId)?.columns ?? []),
                      ...steps.flatMap((s) =>
                        s.type === 'setVariable' ||
                        s.type === 'saveValue' ||
                        s.type === 'extractText' ||
                        s.type === 'apiToken'
                          ? [s.name]
                          : s.type === 'apiRequest'
                            ? s.save.map((x) => x.variable)
                            : [],
                      ),
                    ]),
                  ].filter(Boolean),
                  onCreateColumn: editable ? createColumn : undefined,
                }}
                projectKind={project?.kind ?? 'UI'}
                beforeAdd={
                  editable && project?.kind !== 'API' ? (
                    <span className="flex flex-wrap items-center gap-3">
                      <span className="flex items-center gap-1">
                        <Button onClick={() => setRecording(true)}>{t('test.record')}</Button>
                        <Popover
                          label={t('test.recordHelp')}
                          trigger={<CircleHelp aria-hidden className="size-4" />}
                        >
                          <p className="text-sm">{t('test.recordHint')}</p>
                        </Popover>
                      </span>
                      <Link href="/recorder" className="text-xs font-medium underline">
                        {t('test.recordPlugin')}
                      </Link>
                    </span>
                  ) : undefined
                }
                projectId={projectId}
                steps={steps}
                onChange={setSteps}
                readOnly={!editable}
                screenshots={shots.data}
                stepGroups={groups.filter(
                  (g) =>
                    !g.archived ||
                    steps.some((s) => s.type === 'useStepGroup' && s.stepGroupId === g.id),
                )}
                groupHref={(id) => `/projects/${projectId}/step-groups/${id}`}
                onMakeGroup={
                  editable
                    ? async (name, groupSteps) => {
                        setError(undefined);
                        const res = await api.POST('/api/v1/projects/{projectId}/step-groups', {
                          params: { path: { projectId } },
                          body: {
                            name,
                            definition: {
                              schemaVersion: CURRENT_SCHEMA_VERSION,
                              steps: groupSteps,
                            },
                          },
                        });
                        if (!res.data) {
                          setError(errorMessage(res.error));
                          return undefined;
                        }
                        await qc.invalidateQueries({ queryKey: ['step-groups', projectId] });
                        return res.data.id;
                      }
                    : undefined
                }
              />
              {used.length > 0 && (
                <p className="mt-3 text-xs text-muted">
                  {t('test.usesVariables', { names: used.join(', ') })}
                </p>
              )}
              {undefinedVars.length > 0 && (
                <p role="status" className="mt-1 text-xs text-red-700 dark:text-red-400">
                  {t('test.variablesMissing', {
                    names: undefinedVars.map((v) => `{{${v}}}`).join(', '),
                  })}
                </p>
              )}
              {editable && (
                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-4">
                  <div className="min-w-64 flex-1">
                    <Field
                      label={t('test.versionNote')}
                      value={versionNote}
                      onChange={(e) => setVersionNote(e.target.value)}
                      maxLength={300}
                    />
                  </div>
                  <Button onClick={saveSteps} disabled={!dirty || saving}>
                    {saving
                      ? t('test.saving')
                      : justSaved && !dirty
                        ? t('test.savedShort')
                        : t('test.saveSteps')}
                  </Button>
                  {dirty && <span className="pb-2 text-sm text-muted">{t('test.unsaved')}</span>}
                  {!dirty && !justSaved && (
                    <span className="pb-2 text-xs text-muted">{t('test.stepsKeys')}</span>
                  )}
                </div>
              )}
            </Card>
          )}
          {tab === 'code' && (
            <Card>
              <CodeView
                target={{ kind: 'test', id: testId }}
                projectId={projectId}
                unsaved={dirty}
              />
            </Card>
          )}
          {tab === 'history' && (
            <History
              testId={testId}
              current={data.definition}
              currentVersion={data.currentVersion}
              canRestore={editable}
              onError={setError}
              onChanged={async (msg) => {
                setNote(msg);
                await refresh();
              }}
            />
          )}

          {canWrite && (
            <div>
              {data.archived && (
                <>
                  <Button variant="secondary" onClick={unarchive}>
                    {t('test.unarchive')}
                  </Button>{' '}
                </>
              )}
              <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                {t('test.delete')}
              </Button>{' '}
              <DeleteTestDialog
                projectId={projectId}
                target={confirmDelete ? { id: testId, name: data.name } : undefined}
                onClose={() => setConfirmDelete(false)}
                onDeleted={() => router.push(`/projects/${projectId}`)}
              />
              <Link href={`/projects/${projectId}`} className="text-sm underline">
                {t('tab.tests')}
              </Link>
            </div>
          )}
        </div>
        <Card className={`xl:sticky xl:top-4 xl:mt-[3.3rem] ${recording ? 'hidden' : ''}`}>
          <h3 className="mb-3 font-medium">{t('test.details')}</h3>
          <form onSubmit={saveDetails} className="space-y-3">
            <Field
              label={t('test.name')}
              value={details.name}
              onChange={(e) => setDetails({ ...details, name: e.target.value })}
              readOnly={!editable}
              required
            />
            <Field
              label={t('test.description')}
              value={details.description}
              onChange={(e) => setDetails({ ...details, description: e.target.value })}
              readOnly={!editable}
            />
            <div>
              <label className="block text-sm font-medium">
                {t('test.suite')}
                <select
                  className={selectClass}
                  value={data.suiteId ?? ''}
                  disabled={!editable}
                  onChange={(e) => void moveToSuite(e.target.value)}
                >
                  <option value="">{t('test.noSuite')}</option>
                  {suiteOptions(suites).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs font-normal text-muted">
                  {t('test.suiteHint')}
                  {data.suiteId && (
                    <>
                      {' '}
                      <Link
                        href={`/projects/${projectId}/suites/${data.suiteId}`}
                        className="underline"
                      >
                        {t('test.openSuite')}
                      </Link>
                    </>
                  )}
                </span>
              </label>
            </div>
            {tags.length > 0 && (
              <fieldset className="flex flex-wrap gap-3" disabled={!editable}>
                <legend className="mb-1 text-sm font-medium">{t('lib.tags')}</legend>
                {tags.map((tag) => (
                  <label key={tag.id} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={details.tagIds.includes(tag.id)}
                      onChange={(e) =>
                        setDetails({
                          ...details,
                          tagIds: e.target.checked
                            ? [...details.tagIds, tag.id]
                            : details.tagIds.filter((x) => x !== tag.id),
                        })
                      }
                    />
                    {tag.name}
                  </label>
                ))}
              </fieldset>
            )}
            {editable && <Button type="submit">{t('test.saveDetails')}</Button>}
          </form>
        </Card>
      </div>
    </div>
  );
}

function DiffView({ lines }: { lines: DiffLine[] }) {
  if (lines.every((l) => l.kind === 'same'))
    return <p className="text-sm text-muted">{t('test.diffSame')}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-2">
          {l.kind === 'same' && <span className="text-muted"> {l.text}</span>}
          {l.kind === 'added' && (
            <span>
              <strong aria-label={t('test.diffAdded')}>+</strong> {l.text}
            </span>
          )}
          {l.kind === 'removed' && (
            <span>
              <strong aria-label={t('test.diffRemoved')}>−</strong> <s>{l.text}</s>
            </span>
          )}
          {l.kind === 'changed' && (
            <span>
              <strong aria-label={t('test.diffChanged')}>~</strong> <s>{l.before}</s> → {l.after}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function History({
  testId,
  current,
  currentVersion,
  canRestore,
  onError,
  onChanged,
}: {
  testId: string;
  current: TestDefinition;
  currentVersion: number;
  canRestore: boolean;
  onError: (m?: string) => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const [diff, setDiff] = useState<{ version: number; lines: DiffLine[] }>();
  const versions = useQuery({
    queryKey: ['versions', testId],
    queryFn: async () =>
      (await api.GET('/api/v1/tests/{testId}/versions', { params: { path: { testId } } })).data
        ?.items ?? [],
  });

  async function compare(version: number) {
    onError(undefined);
    const res = await api.GET('/api/v1/tests/{testId}/versions/{version}', {
      params: { path: { testId, version: String(version) } },
    });
    if (!res.data) return onError(errorMessage(res.error));
    setDiff({ version, lines: diffDefinitions(res.data.definition as TestDefinition, current) });
  }
  async function restore(version: number) {
    if (!confirm(t('test.confirmRestore', { n: String(version) }))) return;
    onError(undefined);
    const res = await api.POST('/api/v1/tests/{testId}/versions/{version}/restore', {
      params: { path: { testId, version: String(version) } },
    });
    if (!res.data) return onError(errorMessage(res.error));
    setDiff(undefined);
    await onChanged(
      res.data.changed
        ? t('test.restored', { n: String(res.data.version.version) })
        : t('test.unchanged'),
    );
  }

  return (
    <Card>
      <p className="mb-3 text-sm text-muted">{t('test.historyIntro')}</p>
      <ul className="divide-y divide-border text-sm">
        {versions.data?.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="font-medium">{t('lib.version', { n: String(v.version) })}</span>
              {v.version === currentVersion && (
                <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs">
                  {t('test.current')}
                </span>
              )}
              <span className="block text-muted">
                {new Date(v.createdAt).toLocaleString()}
                {v.createdByName ? ` ${t('test.by', { name: v.createdByName })}` : ''}
                {v.note ? ` · ${v.note}` : ''}
              </span>
            </span>
            {v.version !== currentVersion && (
              <span className="space-x-2">
                <Button variant="secondary" onClick={() => compare(v.version)}>
                  {t('test.compare')}
                </Button>
                {canRestore && (
                  <Button variant="secondary" onClick={() => restore(v.version)}>
                    {t('test.restore')}
                  </Button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {diff && (
        <div className="mt-4 space-y-2 border-t border-border pt-4">
          <h3 className="font-medium">{t('test.diffTitle', { n: String(diff.version) })}</h3>
          <DiffView lines={diff.lines} />
        </div>
      )}
    </Card>
  );
}
