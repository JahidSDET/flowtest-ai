'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote } from '@/components/form';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { looksSecret, parseEnvFile } from '@/lib/env-file';
import { t } from '@/lib/i18n';
import { useEnvironments, useVariableKeys } from '@/lib/library';
import { errorMessage } from '@/lib/session';

/**
 * The variables the imported tests read (process.env.X becomes {{X}}): one box for each, or paste a .env file.
 * The pasted text is only read in the browser and never stored.
 */
export function PlaywrightVariables({ projectId, names }: { projectId: string; names: string[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const envs = useEnvironments(projectId).data ?? [];
  const known = useVariableKeys(projectId).data ?? [];
  const [scope, setScope] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [secret, setSecret] = useState<Record<string, boolean>>({});
  const [pasted, setPasted] = useState('');
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const isSecret = (n: string) => secret[n] ?? looksSecret(n);
  const filled = names.filter((n) => (values[n] ?? '') !== '');

  function fromPasted() {
    const found = parseEnvFile(pasted);
    const next = { ...values };
    let used = 0;
    for (const n of names) {
      const v = found.get(n);
      if (v !== undefined) {
        next[n] = v;
        used += 1;
      }
    }
    setValues(next);
    // The file itself is not kept, only the values for names the tests use.
    setPasted('');
    setNote(
      t('pwvars.pasted', {
        used: String(used),
        left: String(names.filter((n) => (next[n] ?? '') === '').length),
        other: String([...found.keys()].filter((k) => !names.includes(k)).length),
      }),
    );
  }

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.POST('/api/v1/projects/{projectId}/variables/bulk', {
        params: { path: { projectId } },
        body: {
          environmentId: scope || null,
          variables: filled.map((key) => ({
            key,
            value: values[key] ?? '',
            isSecret: isSecret(key),
          })),
        },
      });
      if (!res.data) return setError(errorMessage(res.error));
      toast.success(t('pwvars.saved', { n: String(res.data.created + res.data.updated) }));
      setValues({});
      setNote(undefined);
      await Promise.all(
        [
          ['variable-keys', projectId],
          ['variables', projectId],
        ].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    } catch {
      setError(t('common.tryAgain'));
    } finally {
      setBusy(false);
    }
  }

  if (!names.length) return null;
  return (
    <Card className="space-y-3 text-sm">
      <div>
        <h3 className="font-medium">{t('pwvars.title')}</h3>
        <p className="text-muted">{t('pwvars.intro')}</p>
      </div>
      <label className="block max-w-xs text-sm font-medium">
        {t('pwvars.scope')}
        <select
          className="mt-1 block h-10 w-full rounded-control border border-border bg-surface px-3 text-sm"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="">{t('pwvars.shared')}</option>
          {envs.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>
      <ul className="space-y-2">
        {names.map((n) => (
          <li key={n} className="grid items-center gap-2 sm:grid-cols-[14rem_minmax(0,1fr)_auto]">
            <label htmlFor={`pwv-${n}`} className="min-w-0 break-words font-mono text-xs">
              {`{{${n}}}`}
              {known.includes(n) && (
                <span className="ml-2 font-sans text-muted">({t('pwvars.exists')})</span>
              )}
            </label>
            <input
              id={`pwv-${n}`}
              type={isSecret(n) ? 'password' : 'text'}
              autoComplete="off"
              className="h-10 w-full rounded-control border border-border bg-surface px-3 text-sm"
              value={values[n] ?? ''}
              onChange={(e) => setValues({ ...values, [n]: e.target.value })}
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={isSecret(n)}
                onChange={(e) => setSecret({ ...secret, [n]: e.target.checked })}
              />
              {t('pwvars.secret')}
            </label>
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <label htmlFor="pwv-paste" className="block font-medium">
          {t('pwvars.paste')}
        </label>
        <textarea
          id="pwv-paste"
          rows={4}
          autoComplete="off"
          spellCheck={false}
          placeholder={'USER_EMAIL=me@example.com\nPASSWORD=...'}
          className="w-full rounded-control border border-border bg-surface px-3 py-2 font-mono text-xs"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
        />
        <Button variant="secondary" onClick={fromPasted} disabled={pasted.trim() === ''}>
          {t('pwvars.fill')}
        </Button>
        {note && <p className="text-muted">{note}</p>}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <Button onClick={save} disabled={busy || filled.length === 0}>
        {busy ? t('pwvars.saving') : t('pwvars.save', { n: String(filled.length) })}
      </Button>
    </Card>
  );
}
