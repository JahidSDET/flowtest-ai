'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import {
  CUSTOM_CHECK_TEMPLATE,
  CUSTOM_STEP_TEMPLATE,
  DEFAULT_CHECK_INPUTS,
  DEFAULT_STEP_INPUTS,
  type CustomInput,
} from '@flowtest/test-format';
import { Button, Card, ErrorNote } from '@/components/form';
import { ConfirmationDialog } from '@/components/ui/confirm-dialog';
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
  itemId = '',
  newKind,
  projectId,
  canManage,
  onCreated,
  onClose,
}: {
  itemId?: string;
  /** A brand new step or check: it lives only on this screen until Add succeeds. */
  newKind?: 'step' | 'check';
  projectId: string;
  canManage: boolean;
  onCreated?: (id: string) => void;
  onClose?: () => void;
}) {
  const qc = useQueryClient();
  const isNew = newKind !== undefined;
  const q = useQuery({
    queryKey: ['custom-item', itemId],
    enabled: !isNew,
    queryFn: async () =>
      (await api.GET('/api/v1/custom-items/{itemId}', { params: { path: { itemId } } })).data,
  });
  const item = isNew ? undefined : q.data;
  const latest = item?.versions[0];
  const [inputs, setInputs] = useState<CustomInput[]>(
    isNew ? (newKind === 'check' ? DEFAULT_CHECK_INPUTS : DEFAULT_STEP_INPUTS) : [],
  );
  const [code, setCode] = useState(
    isNew ? (newKind === 'check' ? CUSTOM_CHECK_TEMPLATE : CUSTOM_STEP_TEMPLATE) : '',
  );
  const [newName, setNewName] = useState('');
  const [proof, setProof] = useState<{ token: string; at: string }>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [loaded, setLoaded] = useState<string>();
  const [sampleUrl, setSampleUrl] = useState('/');
  const [sample, setSample] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'try' | 'add' | undefined>();
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [outcome, setOutcome] = useState<TryOutcome>();

  // Start from the newest version, and again whenever another item is opened.
  useEffect(() => {
    if (isNew || !latest || loaded === itemId) return;
    setInputs(latest.inputs);
    setCode(latest.code);
    setLoaded(itemId);
    setOutcome(undefined);
    setMessage(undefined);
    setError(undefined);
  }, [isNew, latest, loaded, itemId]);

  if (!isNew && (q.isPending || !item || !latest)) return null;
  const shown = isNew
    ? {
        version: 0,
        status: 'DRAFT' as const,
        inputs: [] as CustomInput[],
        code: '',
        tested: false,
        problems: [] as { line?: number; message: string }[],
        error: null as string | null,
      }
    : latest!;
  const same = (a: CustomInput[], b: CustomInput[]) => JSON.stringify(a) === JSON.stringify(b);
  const stamp = JSON.stringify({ inputs, code });
  const dirty = isNew ? false : code !== shown.code || !same(inputs, shown.inputs);
  const isCheck = isNew ? newKind === 'check' : item!.kind === 'check';
  const proven = isNew && proof?.at === stamp;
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
      label: i.label.trim() || i.name.trim(),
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

  const cleanInputs = () =>
    inputs.map((i) => ({
      name: i.name.trim(),
      label: i.label.trim() || i.name.trim(),
      ...(i.defaultValue ? { defaultValue: i.defaultValue } : {}),
    }));

  /** New items: run the code without saving anything; a good run gives the proof Add needs. */
  async function onTryNew() {
    setBusy('try');
    setOutcome(undefined);
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/custom-items/try', {
      params: { path: { projectId } },
      body: { kind: newKind!, inputs: cleanInputs(), code, url: sampleUrl, sample },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    setOutcome(res.data);
    setProof(
      res.data.testProof
        ? {
            token: res.data.testProof,
            at: JSON.stringify({ inputs, code }),
          }
        : undefined,
    );
  }

  /** New items: only now is anything stored, already added. */
  async function onAddNew() {
    if (!proof) return;
    setBusy('add');
    setError(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/custom-items', {
      params: { path: { projectId } },
      body: {
        kind: newKind!,
        name: newName.trim(),
        inputs: cleanInputs(),
        code,
        testProof: proof.token,
      },
    });
    setBusy(undefined);
    if (!res.data) return setError(errorMessage(res.error));
    await qc.invalidateQueries({ queryKey: ['custom-items', projectId] });
    onCreated?.(res.data.id);
  }

  async function onTry() {
    if (isNew) return onTryNew();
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

  async function onDelete() {
    setConfirmDelete(false);
    setError(undefined);
    const res = await api.DELETE('/api/v1/custom-items/{itemId}', { params: { path: { itemId } } });
    if (res.error) return setError(errorMessage(res.error));
    qc.removeQueries({ queryKey: ['custom-item', itemId] });
    await qc.invalidateQueries({ queryKey: ['custom-items', projectId] });
    onClose?.();
  }

  const readOnly = !canManage;
  const canAdd = isNew
    ? canManage && proven && newName.trim().length > 0
    : canManage &&
      !dirty &&
      shown.status === 'DRAFT' &&
      shown.tested &&
      shown.problems.length === 0;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {isNew ? (
          <label className="block min-w-0 flex-1 text-sm font-medium">
            {t('custom.name')}
            <input
              className={`${input} mt-1`}
              value={newName}
              maxLength={120}
              placeholder={t('custom.namePlaceholder')}
              onChange={(e) => setNewName(e.target.value)}
            />
          </label>
        ) : (
          <h3 className="text-lg font-semibold">{item!.name}</h3>
        )}
        {item?.archived && <span className="text-xs text-muted">{t('custom.archivedBadge')}</span>}
        {canManage && (
          <Button
            variant={isNew ? 'plain' : 'danger'}
            className="ml-auto"
            onClick={() => (isNew ? onClose?.() : setConfirmDelete(true))}
          >
            {isNew ? t('custom.discard') : t('custom.delete')}
          </Button>
        )}
      </div>
      {!isNew && (
        <ConfirmationDialog
          open={confirmDelete}
          danger
          title={t('custom.deleteTitle', { name: item!.name })}
          confirmLabel={t('custom.delete')}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void onDelete()}
        >
          {t('custom.deleteWarning')}
        </ConfirmationDialog>
      )}
      {isNew && <p className="text-xs text-muted">{t('custom.newNotSaved')}</p>}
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
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
            <label className="block text-xs font-medium">
              {t('custom.inputName')}
              <input
                className={`${input} mt-1 font-mono`}
                value={inp.name}
                maxLength={40}
                onChange={(e) => setInput(i, { name: e.target.value })}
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

      {!dirty && (shown.problems.length > 0 || shown.error) && (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-bad bg-bad-soft p-3 text-sm"
        >
          {shown.problems.length > 0 ? (
            <>
              <p className="font-medium">{t('custom.problemsTitle')}</p>
              <ul className="list-disc pl-5">
                {shown.problems.map((p, i) => (
                  <li key={i}>
                    {p.line
                      ? t('custom.problemLine', { line: String(p.line), message: p.message })
                      : p.message}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('custom.lastError', { message: shown.error ?? '' })}</p>
          )}
        </div>
      )}

      {canManage && (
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
            {!isNew && (
              <Button variant="plain" onClick={() => void onSave()} disabled={!!busy || !dirty}>
                {t('custom.save')}
              </Button>
            )}
            <Button
              onClick={() => void onTry()}
              disabled={!!busy || !sampleUrl.trim() || (isNew && !code.trim())}
            >
              {busy === 'try'
                ? t('custom.trying')
                : isCheck
                  ? t('custom.tryButtonCheck')
                  : t('custom.tryButton')}
            </Button>
            <Button
              onClick={() => void (isNew ? onAddNew() : onAdd())}
              disabled={!!busy || !canAdd}
            >
              {t('custom.add')}
            </Button>
          </div>
          {!canAdd && shown.status === 'DRAFT' && (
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

      {!isNew && (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t('custom.versions')}</p>
          <ul className="space-y-0.5 text-xs text-muted">
            {item!.versions.map((v) => (
              <li key={v.version}>
                {t('custom.versionRow', {
                  n: String(v.version),
                  status:
                    v.status === 'PUBLISHED'
                      ? t('custom.statusPublished')
                      : t('custom.statusDraft'),
                  who: v.createdByName ? ` · ${v.createdByName}` : '',
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
