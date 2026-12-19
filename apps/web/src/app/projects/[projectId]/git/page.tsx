'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { safeUrl } from '@/lib/safe-url';
import { errorMessage, useCan } from '@/lib/session';

const selectClass = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm';
type Mode = 'direct' | 'pullRequest';

export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const qc = useQueryClient();
  const canManage = useCan('git.manage') && !project?.archived;
  const canPush = useCan('git.push') && !project?.archived;
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();

  const state = useQuery({
    queryKey: ['git', projectId],
    queryFn: async () =>
      (await api.GET('/api/v1/projects/{projectId}/git', { params: { path: { projectId } } })).data,
  });
  const history = useQuery({
    queryKey: ['git-history', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/git/history', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['git', projectId] }),
      qc.invalidateQueries({ queryKey: ['git-history', projectId] }),
    ]);
  const conn = state.data?.connection ?? null;

  // ---- connect form ----
  const [form, setForm] = useState<{
    provider: 'github' | 'generic';
    url: string;
    branch: string;
    folder: string;
    defaultMode: Mode;
    ciTarget: 'none' | 'github' | 'gitlab';
    exportStyle: 'flat' | 'pageObjects';
    authKind: 'token' | 'deployKey';
    username: string;
    token: string;
  }>();
  const f = form ?? {
    provider: conn?.provider ?? 'github',
    url: conn?.url ?? '',
    branch: conn?.branch ?? 'main',
    folder: conn?.folder ?? 'playwright',
    defaultMode: conn?.defaultMode ?? 'direct',
    ciTarget: conn?.ciTarget ?? 'none',
    exportStyle: conn?.exportStyle ?? 'flat',
    authKind: conn?.authKind ?? 'token',
    username: conn?.username ?? 'x-access-token',
    token: '',
  };
  const set = (patch: Partial<typeof f>) => setForm({ ...f, ...patch });

  async function save(e: FormEvent, regenerate = false) {
    e.preventDefault();
    setError(undefined);
    setNote(undefined);
    const res = await api.PUT('/api/v1/projects/{projectId}/git', {
      params: { path: { projectId } },
      body: {
        provider: f.provider,
        url: f.url,
        branch: f.branch,
        folder: f.folder,
        defaultMode: f.defaultMode,
        ciTarget: f.ciTarget,
        exportStyle: f.exportStyle,
        auth:
          f.authKind === 'token'
            ? { kind: 'token', username: f.username, ...(f.token && { token: f.token }) }
            : { kind: 'deployKey', regenerate },
      },
    });
    if (res.error) return setError(errorMessage(res.error));
    setForm(undefined);
    setNote(t('git.saved'));
    await refresh();
  }
  async function test() {
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/git/test', {
      params: { path: { projectId } },
    });
    if (res.error) return setError(errorMessage(res.error));
    if (res.data.ok) setNote(res.data.message);
    else setError(res.data.message);
  }
  async function disconnect() {
    if (!confirm(t('git.confirmDisconnect'))) return;
    await api.DELETE('/api/v1/projects/{projectId}/git', { params: { path: { projectId } } });
    setForm(undefined);
    await refresh();
  }

  // ---- push ----
  const [mode, setMode] = useState<Mode>();
  const [message, setMessage] = useState(t('git.messageDefault'));
  const [newBranch, setNewBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [handEdits, setHandEdits] = useState<string>();
  const [editPolicy, setEditPolicy] = useState<'ask' | 'merge' | 'replace'>('ask');
  const [choice, setChoice] = useState<'keepMine' | 'useFlowTest'>();
  const [preview, setPreview] = useState<{
    files: { path: string; status: 'new' | 'changed' | 'unchanged' | 'removed'; diff: string }[];
    handEdited: string[];
    conflicts: string[];
    skippedFiles: string[];
  }>();
  const pushBody = (replaceHandEdits: boolean) => ({
    mode: mode ?? conn?.defaultMode ?? 'direct',
    message,
    ...(newBranch && { newBranch }),
    replaceHandEdits,
    handEdits: editPolicy,
    ...(choice && { conflictChoice: choice }),
  });

  async function showPreview() {
    setError(undefined);
    setNote(undefined);
    setResult(undefined);
    setBusy(true);
    const res = await api.POST('/api/v1/projects/{projectId}/git/preview', {
      params: { path: { projectId } },
      body: pushBody(false),
    });
    setBusy(false);
    if (res.error) return setError(errorMessage(res.error));
    setPreview(res.data);
  }
  const [result, setResult] = useState<{
    message: string;
    pullRequestUrl: string | null;
    compareUrl: string | null;
    warnings: string[];
  }>();

  async function push(replaceHandEdits = false) {
    setError(undefined);
    setNote(undefined);
    setResult(undefined);
    setHandEdits(undefined);
    setPreview(undefined);
    setBusy(true);
    const res = await api.POST('/api/v1/projects/{projectId}/git/push', {
      params: { path: { projectId } },
      body: pushBody(replaceHandEdits),
    });
    setBusy(false);
    if (res.error) {
      const msg = errorMessage(res.error);
      if (/changed by hand|changed both by hand/.test(msg)) setHandEdits(msg);
      else setError(msg);
      await refresh();
      return;
    }
    setResult(res.data);
    await refresh();
  }

  const s = state.data;
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-muted">{t('git.intro')}</p>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}

      <Card>
        <h2 className="mb-3 font-medium">{t('git.connectTitle')}</h2>
        {!canManage && !conn && <p className="text-sm text-muted">{t('git.readOnly')}</p>}
        {(canManage || conn) && (
          <form onSubmit={save} className="space-y-3">
            <Field
              label={t('git.url')}
              hint={t('git.urlHint')}
              value={f.url}
              disabled={!canManage}
              onChange={(e) => set({ url: e.target.value })}
              required
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="git-provider" className="block text-sm font-medium">
                  {t('git.provider')}
                </label>
                <select
                  id="git-provider"
                  className={selectClass}
                  value={f.provider}
                  disabled={!canManage}
                  onChange={(e) => set({ provider: e.target.value as 'github' | 'generic' })}
                >
                  <option value="github">{t('git.provider.github')}</option>
                  <option value="generic">{t('git.provider.generic')}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="git-mode" className="block text-sm font-medium">
                  {t('git.defaultMode')}
                </label>
                <select
                  id="git-mode"
                  className={selectClass}
                  value={f.defaultMode}
                  disabled={!canManage}
                  onChange={(e) => set({ defaultMode: e.target.value as Mode })}
                >
                  <option value="direct">{t('git.mode.direct')}</option>
                  <option value="pullRequest">{t('git.mode.pullRequest')}</option>
                </select>
              </div>
              <Field
                label={t('git.branch')}
                hint={t('git.branchHint')}
                value={f.branch}
                disabled={!canManage}
                onChange={(e) => set({ branch: e.target.value })}
                required
              />
              <Field
                label={t('git.folder')}
                hint={t('git.folderHint')}
                value={f.folder}
                disabled={!canManage}
                onChange={(e) => set({ folder: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="git-style" className="block text-sm font-medium">
                {t('git.style')}
              </label>
              <select
                id="git-style"
                className={selectClass}
                value={f.exportStyle}
                disabled={!canManage}
                onChange={(e) => set({ exportStyle: e.target.value as 'flat' | 'pageObjects' })}
              >
                <option value="flat">{t('git.style.flat')}</option>
                <option value="pageObjects">{t('git.style.pageObjects')}</option>
              </select>
              <p className="text-xs text-muted">{t('git.styleHint')}</p>
            </div>
            <div className="space-y-1">
              <label htmlFor="git-ci" className="block text-sm font-medium">
                {t('git.ci')}
              </label>
              <select
                id="git-ci"
                className={selectClass}
                value={f.ciTarget}
                disabled={!canManage}
                onChange={(e) => set({ ciTarget: e.target.value as 'none' | 'github' | 'gitlab' })}
              >
                <option value="none">{t('git.ci.none')}</option>
                <option value="github">{t('git.ci.github')}</option>
                <option value="gitlab">{t('git.ci.gitlab')}</option>
              </select>
              <p className="text-xs text-muted">{t('git.ciHint')}</p>
            </div>
            <div className="space-y-1">
              <label htmlFor="git-auth" className="block text-sm font-medium">
                {t('git.auth')}
              </label>
              <select
                id="git-auth"
                className={selectClass}
                value={f.authKind}
                disabled={!canManage}
                onChange={(e) => set({ authKind: e.target.value as 'token' | 'deployKey' })}
              >
                <option value="token">{t('git.auth.token')}</option>
                <option value="deployKey">{t('git.auth.deployKey')}</option>
              </select>
            </div>
            {f.authKind === 'token' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t('git.username')}
                  hint={t('git.usernameHint')}
                  value={f.username}
                  disabled={!canManage}
                  onChange={(e) => set({ username: e.target.value })}
                />
                <Field
                  label={t('git.token')}
                  hint={
                    conn?.hasSecret && conn.authKind === 'token'
                      ? t('git.tokenKept')
                      : t('git.tokenHint')
                  }
                  type="password"
                  autoComplete="off"
                  value={f.token}
                  disabled={!canManage}
                  onChange={(e) => set({ token: e.target.value })}
                />
              </div>
            ) : (
              conn?.publicKey && (
                <div className="space-y-1 text-sm">
                  <p>{t('git.publicKey')}</p>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded border border-border bg-soft p-2 text-xs">
                    {conn.publicKey}
                  </pre>
                  {canManage && (
                    <Button type="button" variant="secondary" onClick={(e) => save(e, true)}>
                      {t('git.regenerate')}
                    </Button>
                  )}
                </div>
              )
            )}
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button type="submit">{t('git.save')}</Button>
                {conn && (
                  <>
                    <Button type="button" variant="secondary" onClick={test}>
                      {t('git.test')}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      className="ml-auto"
                      onClick={disconnect}
                    >
                      {t('git.disconnect')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </form>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 font-medium">{t('git.pushTitle')}</h2>
        {!conn ? (
          <p className="text-sm text-muted">{t('git.noRepo')}</p>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              {s?.lastPushAt
                ? t('git.changed', { changed: String(s.changedTests), total: String(s.totalTests) })
                : t('git.neverPushed', { total: String(s?.totalTests ?? 0) })}
            </p>
            <fieldset className="space-y-1">
              {(['direct', 'pullRequest'] as const).map((m) => (
                <label key={m} className="flex min-h-8 items-center gap-2">
                  <input
                    className="h-6 w-6"
                    type="radio"
                    name="git-push-mode"
                    checked={(mode ?? conn.defaultMode) === m}
                    onChange={() => setMode(m)}
                  />
                  {t(`git.mode.${m}`)}
                </label>
              ))}
            </fieldset>
            <Field
              label={t('git.message')}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            {(mode ?? conn.defaultMode) === 'pullRequest' && (
              <Field
                label={t('git.newBranch')}
                hint={t('git.newBranchHint')}
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
              />
            )}
            <label className="block text-sm font-medium">
              {t('git.editPolicy')}
              <select
                className={selectClass}
                value={editPolicy}
                onChange={(e) => setEditPolicy(e.target.value as 'ask' | 'merge' | 'replace')}
              >
                <option value="ask">{t('git.editPolicy.ask')}</option>
                <option value="merge">{t('git.editPolicy.merge')}</option>
                <option value="replace">{t('git.editPolicy.replace')}</option>
              </select>
            </label>
            {preview && (
              <div className="space-y-2 rounded border border-border p-2">
                <p className="font-medium">{t('git.previewTitle')}</p>
                {preview.files.every((x) => x.status === 'unchanged') && (
                  <p className="text-muted">{t('git.previewNothing')}</p>
                )}
                <ul className="space-y-1">
                  {preview.files
                    .filter((x) => x.status !== 'unchanged')
                    .map((x) => (
                      <li key={x.path}>
                        <details>
                          <summary className="cursor-pointer">
                            {t(`git.file.${x.status}`)}: {x.path}
                          </summary>
                          <pre className="mt-1 max-h-64 overflow-auto rounded bg-soft p-2 text-xs">
                            {x.diff || t('git.noDiff')}
                          </pre>
                        </details>
                      </li>
                    ))}
                </ul>
                {preview.handEdited.length > 0 && (
                  <p className="text-muted">
                    {t('git.previewEdited', { files: preview.handEdited.join(', ') })}
                  </p>
                )}
                {preview.skippedFiles.length > 0 && (
                  <p className="text-muted">
                    {t('git.previewSkipped', { files: preview.skippedFiles.join(', ') })}
                  </p>
                )}
                {preview.conflicts.length > 0 && (
                  <fieldset className="space-y-1">
                    <legend className="font-medium">
                      {t('git.conflicts', { files: preview.conflicts.join(', ') })}
                    </legend>
                    {(['keepMine', 'useFlowTest'] as const).map((c) => (
                      <label key={c} className="flex min-h-8 items-center gap-2">
                        <input
                          className="h-6 w-6"
                          type="radio"
                          name="git-conflict"
                          checked={choice === c}
                          onChange={() => setChoice(c)}
                        />
                        {t(`git.conflict.${c}`)}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            )}
            {handEdits && (
              <div role="alert" className="space-y-2 rounded border border-border p-2">
                <p>{handEdits}</p>
                <Button variant="destructive" onClick={() => push(true)}>
                  {t('git.replace')}
                </Button>
              </div>
            )}
            <Button
              variant="secondary"
              disabled={!canPush || busy || !message.trim()}
              onClick={showPreview}
            >
              {t('git.preview')}
            </Button>{' '}
            <Button disabled={!canPush || busy || !message.trim()} onClick={() => push()}>
              {busy ? t('git.pushing') : t('git.push')}
            </Button>
            {result && (
              <div role="status" className="space-y-1">
                <p>{result.message}</p>
                {result.pullRequestUrl && (
                  <a
                    className="underline"
                    href={safeUrl(result.pullRequestUrl)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {t('git.openPr')}
                  </a>
                )}
                {!result.pullRequestUrl && result.compareUrl && (
                  <a
                    className="underline"
                    href={safeUrl(result.compareUrl)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {t('git.openCompare')}
                  </a>
                )}
                {result.warnings.map((w) => (
                  <p key={w} className="text-muted">
                    {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 font-medium">{t('git.history')}</h2>
        {(history.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">{t('git.noHistory')}</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {history.data!.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span>{new Date(h.createdAt).toLocaleString()}</span>
                <span className="text-muted">{h.userName}</span>
                <code>{h.branch}</code>
                {h.commit && <code className="text-muted">{h.commit.slice(0, 8)}</code>}
                <span className={h.status === 'failed' ? 'text-bad' : 'text-muted'}>
                  {h.message ?? h.status}
                </span>
                {h.pullRequestUrl && (
                  <a
                    className="underline"
                    href={safeUrl(h.pullRequestUrl)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {t('git.openPr')}
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
