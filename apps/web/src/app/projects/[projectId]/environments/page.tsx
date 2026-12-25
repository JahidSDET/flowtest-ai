'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { EnvironmentHeaders } from '@/components/environment-headers';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Env = {
  id: string;
  name: string;
  baseUrl: string;
  username: string | null;
  hasPassword: boolean;
  isDefault: boolean;
};
type Variable = {
  id: string;
  environmentId: string | null;
  key: string;
  value: string | null;
  isSecret: boolean;
  hasValue: boolean;
};

const selectClass = 'rounded-md border border-border bg-surface px-3 py-2 text-sm';

export default function Page() {
  const projectId = useProjectId();
  const project = useProject(projectId).data;
  const qc = useQueryClient();
  const canManage = useCan('environments.manage') && !project?.archived;
  const canReveal = useCan('secrets.view');
  const [error, setError] = useState<string>();
  const [envForm, setEnvForm] = useState({ name: '', baseUrl: '', username: '', password: '' });
  const [varForm, setVarForm] = useState({
    key: '',
    value: '',
    isSecret: false,
    environmentId: '',
  });
  const [filter, setFilter] = useState('all'); // all | shared | <environment id>
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string>();
  const [headersFor, setHeadersFor] = useState<string>();
  const [editForm, setEditForm] = useState({
    name: '',
    baseUrl: '',
    username: '',
    password: '',
    removePassword: false,
  });

  const envs = useQuery({
    queryKey: ['environments', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/environments', {
          params: { path: { projectId } },
        })
      ).data?.items ?? [],
  });
  const vars = useQuery({
    queryKey: ['variables', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/variables', {
          params: { path: { projectId }, query: {} },
        })
      ).data?.items ?? [],
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['environments', projectId] }),
      qc.invalidateQueries({ queryKey: ['variables', projectId] }),
      qc.invalidateQueries({ queryKey: ['projects'] }),
    ]);
  async function run(fn: () => Promise<{ error?: unknown }>) {
    setError(undefined);
    const res = await fn();
    if (res.error) setError(errorMessage(res.error));
    await refresh();
    return !res.error;
  }
  const envName = (id: string | null) =>
    id ? (envs.data?.find((e) => e.id === id)?.name ?? '?') : t('var.shared');

  async function addEnv(e: FormEvent) {
    e.preventDefault();
    if (
      await run(() =>
        api.POST('/api/v1/projects/{projectId}/environments', {
          params: { path: { projectId } },
          body: {
            name: envForm.name,
            baseUrl: envForm.baseUrl,
            username: envForm.username,
            ...(envForm.password && { password: envForm.password }),
          },
        }),
      )
    )
      setEnvForm({ name: '', baseUrl: '', username: '', password: '' });
  }
  async function saveEnv(e: FormEvent, id: string) {
    e.preventDefault();
    if (
      await run(() =>
        api.PATCH('/api/v1/environments/{environmentId}', {
          params: { path: { environmentId: id } },
          // An empty password box keeps the saved password; only the checkbox removes it.
          body: {
            name: editForm.name,
            baseUrl: editForm.baseUrl,
            username: editForm.username,
            ...(editForm.removePassword
              ? { password: '' }
              : editForm.password
                ? { password: editForm.password }
                : {}),
          },
        }),
      )
    )
      setEditing(undefined);
  }
  async function addVar(e: FormEvent) {
    e.preventDefault();
    if (
      await run(() =>
        api.POST('/api/v1/projects/{projectId}/variables', {
          params: { path: { projectId } },
          body: {
            key: varForm.key,
            value: varForm.value,
            isSecret: varForm.isSecret,
            environmentId: varForm.environmentId || null,
          },
        }),
      )
    )
      setVarForm({ ...varForm, key: '', value: '' });
  }
  async function toggleReveal(v: Variable) {
    if (revealed[v.id] !== undefined) {
      const { [v.id]: _gone, ...rest } = revealed;
      void _gone;
      return setRevealed(rest);
    }
    setError(undefined);
    const res = await api.POST('/api/v1/variables/{variableId}/reveal', {
      params: { path: { variableId: v.id } },
    });
    if (res.error) return setError(errorMessage(res.error));
    if (res.data) setRevealed({ ...revealed, [v.id]: res.data.value });
  }
  async function setNewValue(v: Variable) {
    const value = prompt(t('var.newValuePrompt', { key: v.key }));
    if (value === null) return;
    const { [v.id]: _gone, ...rest } = revealed;
    void _gone;
    setRevealed(rest);
    await run(() =>
      api.PATCH('/api/v1/variables/{variableId}', {
        params: { path: { variableId: v.id } },
        body: { value },
      }),
    );
  }

  const shown = (vars.data ?? []).filter((v) =>
    filter === 'all'
      ? true
      : filter === 'shared'
        ? v.environmentId === null
        : v.environmentId === filter,
  );

  return (
    <div className="max-w-4xl space-y-6">
      <ErrorNote>{error}</ErrorNote>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('env.title')}</h2>
        <p className="text-sm text-muted">{t('env.intro')}</p>
        {envs.data?.length === 0 && <p className="text-muted">{t('env.empty')}</p>}
        <Card>
          <h3 className="mb-2 text-base font-semibold">{t('env.listTitle')}</h3>
          <ul className="divide-y divide-border text-sm">
            {envs.data?.map((e: Env) => (
              <li key={e.id} className="py-2">
                {editing === e.id ? (
                  <form
                    onSubmit={(ev) => saveEnv(ev, e.id)}
                    className="flex flex-wrap items-end gap-3"
                  >
                    <Field
                      label={t('env.name')}
                      value={editForm.name}
                      onChange={(ev) => setEditForm({ ...editForm, name: ev.target.value })}
                      required
                    />
                    <div className="min-w-64 flex-1">
                      <Field
                        label={t('env.baseUrl')}
                        value={editForm.baseUrl}
                        onChange={(ev) => setEditForm({ ...editForm, baseUrl: ev.target.value })}
                        required
                      />
                    </div>
                    <Field
                      id={`edit-username-${e.id}`}
                      label={t('env.username')}
                      value={editForm.username}
                      autoComplete="off"
                      onChange={(ev) => setEditForm({ ...editForm, username: ev.target.value })}
                    />
                    <Field
                      id={`edit-password-${e.id}`}
                      label={t('env.password')}
                      type="password"
                      autoComplete="new-password"
                      placeholder={e.hasPassword ? t('env.passwordKeep') : ''}
                      value={editForm.password}
                      disabled={editForm.removePassword}
                      onChange={(ev) => setEditForm({ ...editForm, password: ev.target.value })}
                    />
                    {e.hasPassword && (
                      <label className="flex items-center gap-2 pb-2 text-sm">
                        <input
                          type="checkbox"
                          checked={editForm.removePassword}
                          onChange={(ev) =>
                            setEditForm({ ...editForm, removePassword: ev.target.checked })
                          }
                        />
                        {t('env.passwordRemove')}
                      </label>
                    )}
                    <Button type="submit">{t('env.save')}</Button>
                    <Button variant="secondary" onClick={() => setEditing(undefined)}>
                      {t('common.cancel')}
                    </Button>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{e.name}</span>{' '}
                      {e.isDefault && (
                        <span className="rounded-full border border-border px-2 py-0.5 text-xs">
                          {t('env.default')}
                        </span>
                      )}
                      <span className="block text-muted">{e.baseUrl}</span>
                      {(e.username || e.hasPassword) && (
                        <span className="block text-muted">
                          {t('env.loginSummary', {
                            username: e.username ?? t('env.noUsername'),
                            password: e.hasPassword
                              ? t('env.passwordSet')
                              : t('env.passwordNotSet'),
                          })}
                        </span>
                      )}
                    </span>
                    {canManage && (
                      <span className="space-x-2">
                        {!e.isDefault && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              run(() =>
                                api.PATCH('/api/v1/environments/{environmentId}', {
                                  params: { path: { environmentId: e.id } },
                                  body: { isDefault: true },
                                }),
                              )
                            }
                          >
                            {t('env.makeDefault')}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          aria-expanded={headersFor === e.id}
                          onClick={() => setHeadersFor(headersFor === e.id ? undefined : e.id)}
                        >
                          {t('env.headers')}
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setEditing(e.id);
                            setEditForm({
                              name: e.name,
                              baseUrl: e.baseUrl,
                              username: e.username ?? '',
                              password: '',
                              removePassword: false,
                            });
                          }}
                        >
                          {t('common.edit')}
                        </Button>
                        <Button
                          variant="destructive"
                          onClick={() => {
                            if (confirm(t('env.confirmDelete', { name: e.name })))
                              run(() =>
                                api.DELETE('/api/v1/environments/{environmentId}', {
                                  params: { path: { environmentId: e.id } },
                                }),
                              );
                          }}
                        >
                          {t('common.delete')}
                        </Button>
                      </span>
                    )}
                  </div>
                )}
                {headersFor === e.id && (
                  <EnvironmentHeaders environmentId={e.id} canManage={canManage} />
                )}
              </li>
            ))}
          </ul>
        </Card>
        {canManage && (
          <Card>
            <h3 className="mb-3 text-base font-semibold">{t('env.newTitle')}</h3>
            <form onSubmit={addEnv} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-start">
                <Field
                  label={t('env.name')}
                  value={envForm.name}
                  onChange={(e) => setEnvForm({ ...envForm, name: e.target.value })}
                  required
                />
                <Field
                  label={t('env.baseUrl')}
                  hint={t('env.baseUrlHint')}
                  value={envForm.baseUrl}
                  onChange={(e) => setEnvForm({ ...envForm, baseUrl: e.target.value })}
                  required
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-start">
                <Field
                  id="new-env-username"
                  label={t('env.username')}
                  value={envForm.username}
                  autoComplete="off"
                  onChange={(e) => setEnvForm({ ...envForm, username: e.target.value })}
                />
                <Field
                  id="new-env-password"
                  label={t('env.password')}
                  type="password"
                  autoComplete="new-password"
                  value={envForm.password}
                  onChange={(e) => setEnvForm({ ...envForm, password: e.target.value })}
                />
              </div>
              <p className="text-xs text-muted">{t('env.loginHint')}</p>
              <Button type="submit">{t('env.add')}</Button>
            </form>
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('var.title')}</h2>
        <p className="text-sm text-muted">{t('var.intro')}</p>
        {!canManage && <p className="text-sm text-muted">{t('var.viewOnly')}</p>}
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="var-filter">{t('var.filter')}</label>
          <select
            id="var-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className={selectClass}
          >
            <option value="all">{t('var.all')}</option>
            <option value="shared">{t('var.shared')}</option>
            {envs.data?.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
        <Card>
          {shown.length === 0 ? (
            <p className="text-sm text-muted">{t('var.empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-muted">
                    <th className="py-2">{t('var.key')}</th>
                    <th>{t('var.value')}</th>
                    <th>{t('var.where')}</th>
                    {(canManage || canReveal) && <th>{t('common.actions')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((v) => (
                    <tr key={v.id} className="border-t border-border">
                      <td className="py-2 font-mono">{v.key}</td>
                      <td className="font-mono">
                        {v.isSecret
                          ? revealed[v.id] !== undefined
                            ? revealed[v.id]
                            : '••••••••'
                          : v.value}
                        {v.isSecret && (
                          <span className="ml-2 rounded-full border border-border px-2 py-0.5 font-sans text-xs">
                            {t('var.secret')}
                          </span>
                        )}
                      </td>
                      <td>{envName(v.environmentId)}</td>
                      {(canManage || canReveal) && (
                        <td className="space-x-2 py-1">
                          {v.isSecret && canReveal && (
                            <Button variant="secondary" onClick={() => toggleReveal(v)}>
                              {revealed[v.id] !== undefined ? t('var.hide') : t('var.reveal')}
                            </Button>
                          )}
                          {canManage && v.isSecret && (
                            <Button variant="secondary" onClick={() => setNewValue(v)}>
                              {t('var.newValue')}
                            </Button>
                          )}
                          {canManage && !v.isSecret && (
                            <Button
                              variant="secondary"
                              onClick={() => {
                                const value = prompt(
                                  t('var.newValuePrompt', { key: v.key }),
                                  v.value ?? '',
                                );
                                if (value !== null)
                                  run(() =>
                                    api.PATCH('/api/v1/variables/{variableId}', {
                                      params: { path: { variableId: v.id } },
                                      body: { value },
                                    }),
                                  );
                              }}
                            >
                              {t('common.edit')}
                            </Button>
                          )}
                          {canManage && (
                            <Button
                              variant="destructive"
                              onClick={() => {
                                if (confirm(t('var.confirmDelete', { key: v.key })))
                                  run(() =>
                                    api.DELETE('/api/v1/variables/{variableId}', {
                                      params: { path: { variableId: v.id } },
                                    }),
                                  );
                              }}
                            >
                              {t('common.delete')}
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {canManage && (
          <Card>
            <form onSubmit={addVar} className="flex flex-wrap items-end gap-3">
              <Field
                label={t('var.key')}
                value={varForm.key}
                onChange={(e) => setVarForm({ ...varForm, key: e.target.value })}
                required
              />
              <Field
                label={t('var.value')}
                type={varForm.isSecret ? 'password' : 'text'}
                autoComplete="off"
                value={varForm.value}
                onChange={(e) => setVarForm({ ...varForm, value: e.target.value })}
              />
              <div className="space-y-1">
                <label htmlFor="var-env" className="block text-sm font-medium">
                  {t('var.where')}
                </label>
                <select
                  id="var-env"
                  value={varForm.environmentId}
                  onChange={(e) => setVarForm({ ...varForm, environmentId: e.target.value })}
                  className={selectClass}
                >
                  <option value="">{t('var.shared')}</option>
                  {envs.data?.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input
                  type="checkbox"
                  checked={varForm.isSecret}
                  onChange={(e) => setVarForm({ ...varForm, isSecret: e.target.checked })}
                />
                {t('var.secret')}
              </label>
              <Button type="submit">{t('var.add')}</Button>
            </form>
            <p className="mt-2 text-xs text-muted">{t('var.secretHelp')}</p>
          </Card>
        )}
      </section>
    </div>
  );
}
