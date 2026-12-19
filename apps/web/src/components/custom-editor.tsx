'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import type { CustomInput } from '@flowtest/test-format';
import { Button, Card, ErrorNote } from '@/components/form';
import { IconButton } from '@/components/ui/icon-button';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/session';

const input = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm';

type TryOutcome = {
  ok: boolean;
  error: string | null;
  logs: string[];
  vars: Record<string, string>;
};

/** Edits one custom step or check: its inputs and code, a "Test this step" run, and adding it for tests to use. */
export function CustomEditor({
  itemId,
  projectId,
  canManage,
}: {
  itemId: string;
  projectId: string;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['custom-item', itemId],
    queryFn: async () =>
      (await api.GET('/api/v1/custom-items/{itemId}', { params: { path: { itemId } } })).data,
  });
  const item = q.data;
  const latest = item?.versions[0];
  const [inputs, setInputs] = useState<CustomInput[]>([]);
  const [code, setCode] = useState('');
  const [loaded, setLoaded] = useState<string>();
  const [sampleUrl, setSampleUrl] = useState('/');
  const [sample, setSample] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'try' | 'add' | undefined>();
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [outcome, setOutcome] = useState<TryOutcome>();

  // Start from the newest version, and again whenever another item is opened.
  useEffect(() => {
    if (!latest || loaded === itemId) return;
    setInputs(latest.inputs);
    setCode(latest.code);
    setLoaded(itemId);
    setOutcome(undefined);
    setMessage(undefined);
    setError(undefined);
  }, [latest, loaded, itemId]);

  if (q.isPending || !item || !latest) return null;
  const same = (a: CustomInput[], b: CustomInput[]) => JSON.stringify(a) === JSON.stringify(b);
  const dirty = code !== latest.code || !same(inputs, latest.inputs);
  const isCheck = item.kind === 'check';
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['custom-item', itemId] });
    await qc.invalidateQueries({ queryKey: ['custom-items', projectId] });
  };
  const setInput = (i: number, patch: Partial<CustomInput>) =>
    setInputs(inputs.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  /** Saves what is on screen as the draft. Returns the saved version number, or undefined when it failed. */
  async function save(): Promise<number | undefined> {
    setError(undefined);
    setMessage(undefined);
    const clean = inputs.map((i) => ({
      name: i.name.trim(),
      label: i.label.trim(),
      ...(i.defaultValue ? { defaultValue: i.defaultValue } : {}),
    }));
    const res = await api.POST('/api/v1/custom-items/{itemId}/versions', {
      params: { path: { itemId } },
      body: { inputs: clean, code },
    });
    if (!res.data) {
      setError(errorMessage(res.error));
      return undefined;
    }
    setLoaded(undefined);
    await refresh();
    return res.data.version;
  }

  async function onSave() {
    setBusy('save');
    setOutcome(undefined);
    const v = await save();
    setBusy(undefined);
    if (v) setMessage(t('custom.saved'));
  }

  async function onTry() {
    setBusy('try');
    setOutcome(undefined);
    const version = dirty || latest!.status === 'PUBLISHED' ? await save() : latest!.version;
    if (!version) return setBusy(undefined);
    const res = await api.POST('/api/v1/custom-items/{itemId}/versions/{version}/try', {
      params: { path: { itemId, version: String(version) } },
      body: { url: sampleUrl, inputs: sample },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    setOutcome(res.data);
    await refresh();
  }

  async function onAdd() {
    setBusy('add');
    setError(undefined);
    const res = await api.POST('/api/v1/custom-items/{itemId}/versions/{version}/publish', {
      params: { path: { itemId, version: String(latest!.version) } },
      body: {},
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    setMessage(t('custom.added', { n: String(res.data.currentVersion) }));
    setLoaded(undefined);
    await refresh();
  }

  async function onArchive() {
    const res = await api.POST(
      item!.archived
        ? '/api/v1/custom-items/{itemId}/unarchive'
        : '/api/v1/custom-items/{itemId}/archive',
      { params: { path: { itemId } } },
    );
    if (!res.data) return setError(errorMessage(res.error));
    await refresh();
  }

  const readOnly = !canManage || item.archived;
  const canAdd =
    canManage &&
    !dirty &&
    latest.status === 'DRAFT' &&
    latest.tested &&
    latest.problems.length === 0;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">{item.name}</h3>
        {item.archived && <span className="text-xs text-muted">{t('custom.archivedBadge')}</span>}
        {canManage && (
          <Button variant="plain" className="ml-auto" onClick={() => void onArchive()}>
            {item.archived ? t('custom.unarchive') : t('custom.archive')}
          </Button>
        )}
      </div>
      {!canManage && <p className="text-sm text-muted">{t('custom.ownersOnly')}</p>}
      <ErrorNote>{error}</ErrorNote>
      {message && (
        <p role="status" className="text-sm text-good">
          {message}
        </p>
      )}

      <fieldset className="space-y-2" disabled={readOnly}>
        <legend className="text-sm font-medium">{t('custom.inputsTitle')}</legend>
        <p className="text-xs text-muted">{t('custom.inputsHint')}</p>
        {inputs.map((inp, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1.4fr_1fr_auto]">
            <label className="block text-xs font-medium">
              {t('custom.inputName')}
              <input
                className={`${input} mt-1 font-mono`}
                value={inp.name}
                maxLength={40}
                onChange={(e) => setInput(i, { name: e.target.value })}
              />
            </label>
            <label className="block text-xs font-medium">
              {t('custom.inputLabel')}
              <input
                className={`${input} mt-1`}
                value={inp.label}
                maxLength={80}
                onChange={(e) => setInput(i, { label: e.target.value })}
              />
            </label>
            <label className="block text-xs font-medium">
              {t('custom.inputDefault')}
              <input
                className={`${input} mt-1`}
                value={inp.defaultValue ?? ''}
                maxLength={500}
                onChange={(e) => setInput(i, { defaultValue: e.target.value })}
              />
            </label>
            <IconButton
              label={t('custom.removeInput')}
              tone="danger"
              onClick={() => setInputs(inputs.filter((_, k) => k !== i))}
            >
              <X size={15} aria-hidden="true" />
            </IconButton>
          </div>
        ))}
        {inputs.length < 10 && (
          <Button variant="plain" onClick={() => setInputs([...inputs, { name: '', label: '' }])}>
            <Plus size={14} aria-hidden="true" className="mr-1 inline" />
            {t('custom.addInput')}
          </Button>
        )}
      </fieldset>

      <div className="space-y-1">
        <label htmlFor="custom-code" className="block text-sm font-medium">
          {t('custom.codeTitle')}
        </label>
        <p className="text-xs text-muted">{t('custom.codeHint')}</p>
        <textarea
          id="custom-code"
          className={`${input} h-72 font-mono text-[13px] leading-5`}
          value={code}
          spellCheck={false}
          readOnly={readOnly}
          maxLength={8000}
          onChange={(e) => setCode(e.target.value)}
        />
        {dirty && <p className="text-xs text-muted">{t('custom.unsaved')}</p>}
      </div>

      {!dirty && (latest.problems.length > 0 || latest.error) && (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-bad bg-bad-soft p-3 text-sm"
        >
          {latest.problems.length > 0 ? (
            <>
              <p className="font-medium">{t('custom.problemsTitle')}</p>
              <ul className="list-disc pl-5">
                {latest.problems.map((p, i) => (
                  <li key={i}>
                    {p.line
                      ? t('custom.problemLine', { line: String(p.line), message: p.message })
                      : p.message}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('custom.lastError', { message: latest.error ?? '' })}</p>
          )}
        </div>
      )}

      {canManage && !item.archived && (
        <div className="space-y-3 rounded-md border border-border bg-soft p-3">
          <p className="text-sm font-medium">{t('custom.tryTitle')}</p>
          <p className="text-xs text-muted">{t('custom.tryHint')}</p>
          {inputs
            .filter((i) => i.name)
            .map((i) => (
              <label key={i.name} className="block text-xs font-medium">
                {i.label || i.name}
                <input
                  className={`${input} mt-1`}
                  value={sample[i.name] ?? ''}
                  placeholder={i.defaultValue ?? ''}
                  onChange={(e) => setSample({ ...sample, [i.name]: e.target.value })}
                />
              </label>
            ))}
          <details className="text-xs">
            <summary className="cursor-pointer text-muted">{t('custom.tryOtherPage')}</summary>
            <label className="mt-2 block font-medium">
              {t('custom.tryUrl')}
              <input
                className={`${input} mt-1`}
                value={sampleUrl}
                onChange={(e) => setSampleUrl(e.target.value)}
              />
              <span className="mt-1 block font-normal text-muted">{t('custom.tryUrlHint')}</span>
            </label>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button variant="plain" onClick={() => void onSave()} disabled={!!busy || !dirty}>
              {t('custom.save')}
            </Button>
            <Button onClick={() => void onTry()} disabled={!!busy || !sampleUrl.trim()}>
              {busy === 'try'
                ? t('custom.trying')
                : isCheck
                  ? t('custom.tryButtonCheck')
                  : t('custom.tryButton')}
            </Button>
            <Button onClick={() => void onAdd()} disabled={!!busy || !canAdd}>
              {t('custom.add')}
            </Button>
          </div>
          {!canAdd && latest.status === 'DRAFT' && (
            <p className="text-xs text-muted">{t('custom.addNeedsTest')}</p>
          )}
          {outcome && (
            <div
              role="status"
              className={`space-y-1 rounded-md border p-3 text-sm ${outcome.ok ? 'border-good' : 'border-bad'}`}
            >
              <p className="font-medium">
                {outcome.ok
                  ? t('custom.tryPassed')
                  : t('custom.tryFailed', { message: outcome.error ?? '' })}
              </p>
              {outcome.logs.length > 0 && (
                <>
                  <p className="text-xs font-medium">{t('custom.tryLogs')}</p>
                  <pre className="whitespace-pre-wrap break-words text-xs">
                    {outcome.logs.join('\n')}
                  </pre>
                </>
              )}
              {Object.keys(outcome.vars).length > 0 && (
                <>
                  <p className="text-xs font-medium">{t('custom.tryVars')}</p>
                  <pre className="whitespace-pre-wrap break-words text-xs">
                    {Object.entries(outcome.vars)
                      .map(([k, v]) => `${k} = ${v}`)
                      .join('\n')}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <div className="space-y-1">
        <p className="text-sm font-medium">{t('custom.versions')}</p>
        <ul className="space-y-0.5 text-xs text-muted">
          {item.versions.map((v) => (
            <li key={v.version}>
              {t('custom.versionRow', {
                n: String(v.version),
                status:
                  v.status === 'PUBLISHED' ? t('custom.statusPublished') : t('custom.statusDraft'),
                who: v.createdByName ? ` · ${v.createdByName}` : '',
              })}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">{t('custom.archiveHint')}</p>
      </div>
    </Card>
  );
}
