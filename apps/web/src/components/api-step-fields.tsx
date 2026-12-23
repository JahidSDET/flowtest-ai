'use client';
import { useState } from 'react';
import type { SendApiResult } from '@flowtest/contracts';
import type { TestHeaderRow } from '@/components/test-headers';
import { API_CHECKS, API_COMPARES, API_METHODS, type Step } from '@flowtest/test-format';
import { Button, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { inferSchema } from '@/lib/infer-schema';
import { t, type MessageKey } from '@/lib/i18n';
import { errorMessage, useCan } from '@/lib/session';

type Req = Extract<Step, { type: 'apiRequest' }>;
export type SendResult = SendApiResult;
type Assert = Extract<Step, { type: 'apiAssert' }>;
type Pair = { name: string; value: string };

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';
const inputClass = 'min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 text-sm';

function Pairs({
  label,
  list,
  onChange,
  disabled,
}: {
  label: string;
  list: Pair[];
  onChange: (next: Pair[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      {list.map((p, i) => (
        <div key={i} className="flex gap-2">
          <input
            className={inputClass}
            aria-label={`${label}: ${t('api.name')} ${i + 1}`}
            placeholder={t('api.name')}
            value={p.name}
            disabled={disabled}
            onChange={(e) =>
              onChange(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
            }
          />
          <input
            className={inputClass}
            aria-label={`${label}: ${t('api.value')} ${i + 1}`}
            placeholder={t('api.value')}
            value={p.value}
            disabled={disabled}
            onChange={(e) =>
              onChange(list.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
            }
          />
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => onChange(list.filter((_, j) => j !== i))}
          >
            {t('api.remove')}
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() => onChange([...list, { name: '', value: '' }])}
      >
        {t('api.add')}
      </Button>
    </fieldset>
  );
}

/** Edit and try one "Send request" step. */
export function ApiRequestFields({
  step,
  set,
  disabled,
  projectId,
  environmentId,
  variables,
  headers,
  onResult,
}: {
  step: Req;
  set: (patch: object) => void;
  disabled?: boolean;
  projectId?: string | undefined;
  /** Send with this environment instead of the default one. */
  environmentId?: string | undefined;
  /** Values kept by earlier sends, for {{variables}}. */
  variables?: Record<string, string> | undefined;
  /** The test's own request headers, sent along with the environment's. */
  headers?: TestHeaderRow[] | undefined;
  /** When set, the answer goes to the caller (the workspace's response panel) instead of showing below the button. */
  onResult?: ((r: SendResult) => void) | undefined;
}) {
  const canSend = useCan('runs.start');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<SendResult>();

  async function send() {
    if (!projectId) return;
    setBusy(true);
    setError(undefined);
    setOut(undefined);
    const res = await api.POST('/api/v1/projects/{projectId}/api-requests/send', {
      params: { path: { projectId } },
      body: {
        step,
        ...(environmentId ? { environmentId } : {}),
        ...(variables && Object.keys(variables).length ? { variables } : {}),
        ...(headers?.length ? { headers } : {}),
      },
    });
    setBusy(false);
    if (!res.data) return setError(errorMessage(res.error));
    setOut(res.data);
    onResult?.(res.data);
  }
  const auth = step.auth;
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[8rem_1fr]">
        <label className="block text-sm font-medium">
          {t('api.method')}
          <select
            className={selectClass}
            value={step.method}
            disabled={disabled}
            onChange={(e) => set({ method: e.target.value })}
          >
            {API_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <Field
          label={t('api.url')}
          hint={t('api.urlHint')}
          value={step.url}
          onChange={(e) => set({ url: e.target.value })}
          disabled={disabled}
        />
      </div>
      <Pairs
        label={t('api.query')}
        list={step.query}
        onChange={(query) => set({ query })}
        disabled={disabled}
      />
      <Pairs
        label={t('api.headers')}
        list={step.headers}
        onChange={(headers) => set({ headers })}
        disabled={disabled}
      />
      <label className="block text-sm font-medium">
        {t('api.auth')}
        <select
          className={selectClass}
          value={auth?.kind ?? 'none'}
          disabled={disabled}
          onChange={(e) => {
            const k = e.target.value;
            set({
              auth:
                k === 'bearer'
                  ? { kind: 'bearer', token: '' }
                  : k === 'basic'
                    ? { kind: 'basic', username: '', password: '' }
                    : k === 'apiKey'
                      ? { kind: 'apiKey', name: 'x-api-key', value: '', in: 'header' }
                      : undefined,
            });
          }}
        >
          <option value="none">{t('api.auth.none')}</option>
          <option value="bearer">{t('api.auth.bearer')}</option>
          <option value="basic">{t('api.auth.basic')}</option>
          <option value="apiKey">{t('api.auth.apiKey')}</option>
        </select>
      </label>
      {auth?.kind === 'bearer' && (
        <Field
          label={t('api.token')}
          hint={t('api.secretHint')}
          value={auth.token}
          disabled={disabled}
          onChange={(e) => set({ auth: { ...auth, token: e.target.value } })}
        />
      )}
      {auth?.kind === 'basic' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label={t('api.username')}
            value={auth.username}
            disabled={disabled}
            onChange={(e) => set({ auth: { ...auth, username: e.target.value } })}
          />
          <Field
            label={t('api.password')}
            hint={t('api.secretHint')}
            value={auth.password}
            disabled={disabled}
            onChange={(e) => set({ auth: { ...auth, password: e.target.value } })}
          />
        </div>
      )}
      {auth?.kind === 'apiKey' && (
        <div className="grid gap-2 sm:grid-cols-3">
          <Field
            label={t('api.keyName')}
            value={auth.name}
            disabled={disabled}
            onChange={(e) => set({ auth: { ...auth, name: e.target.value } })}
          />
          <Field
            label={t('api.keyValue')}
            hint={t('api.secretHint')}
            value={auth.value}
            disabled={disabled}
            onChange={(e) => set({ auth: { ...auth, value: e.target.value } })}
          />
          <label className="block text-sm font-medium">
            {t('api.keyIn')}
            <select
              className={selectClass}
              value={auth.in}
              disabled={disabled}
              onChange={(e) => set({ auth: { ...auth, in: e.target.value } })}
            >
              <option value="header">{t('api.keyIn.header')}</option>
              <option value="query">{t('api.keyIn.query')}</option>
            </select>
          </label>
        </div>
      )}
      {step.method !== 'GET' && step.method !== 'HEAD' && (
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            {t('api.bodyType')}
            <select
              className={selectClass}
              value={step.body?.kind ?? 'none'}
              disabled={disabled}
              onChange={(e) =>
                set({
                  body:
                    e.target.value === 'none'
                      ? undefined
                      : { kind: e.target.value, content: step.body?.content ?? '' },
                })
              }
            >
              <option value="none">{t('api.body.none')}</option>
              <option value="json">JSON</option>
              <option value="form">{t('api.body.form')}</option>
              <option value="text">{t('api.body.text')}</option>
            </select>
          </label>
          {step.body && (
            <textarea
              aria-label={t('api.body')}
              className={`${selectClass} h-32 font-mono`}
              value={step.body.content}
              disabled={disabled}
              onChange={(e) => set({ body: { ...step.body, content: e.target.value } })}
            />
          )}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Field
          label={t('api.timeout')}
          hint={t('api.timeoutHint')}
          type="number"
          min={1}
          max={120}
          value={step.timeoutSeconds ?? ''}
          disabled={disabled}
          onChange={(e) => {
            const n = Math.round(Number(e.target.value));
            set({ timeoutSeconds: e.target.value && n >= 1 ? Math.min(120, n) : undefined });
          }}
        />
        <label className="flex items-center gap-2 text-sm font-medium sm:mt-6">
          <input
            type="checkbox"
            checked={step.followRedirects !== false}
            disabled={disabled}
            onChange={(e) => set({ followRedirects: e.target.checked ? undefined : false })}
          />
          {t('api.followRedirects')}
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('api.save')}</legend>
        <p className="text-xs text-muted">{t('api.saveHint')}</p>
        {step.save.map((v, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input
              className={inputClass}
              aria-label={`${t('api.saveName')} ${i + 1}`}
              placeholder={t('api.saveName')}
              value={v.variable}
              disabled={disabled}
              onChange={(e) =>
                set({
                  save: step.save.map((x, j) => (j === i ? { ...x, variable: e.target.value } : x)),
                })
              }
            />
            <select
              className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
              aria-label={`${t('api.saveFrom')} ${i + 1}`}
              value={v.from}
              disabled={disabled}
              onChange={(e) =>
                set({
                  save: step.save.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)),
                })
              }
            >
              <option value="jsonPath">{t('api.from.jsonPath')}</option>
              <option value="header">{t('api.from.header')}</option>
              <option value="status">{t('api.from.status')}</option>
            </select>
            {v.from !== 'status' && (
              <input
                className={inputClass}
                aria-label={`${t('api.savePath')} ${i + 1}`}
                placeholder={v.from === 'header' ? 'location' : '$.data.id'}
                value={v.path}
                disabled={disabled}
                onChange={(e) =>
                  set({
                    save: step.save.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)),
                  })
                }
              />
            )}
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => set({ save: step.save.filter((_, j) => j !== i) })}
            >
              {t('api.remove')}
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() =>
            set({ save: [...step.save, { variable: '', from: 'jsonPath', path: '' }] })
          }
        >
          {t('api.addSave')}
        </Button>
      </fieldset>
      {projectId && canSend && (
        <div className="space-y-2 rounded border border-border p-2">
          <Button onClick={send} disabled={busy}>
            {busy ? t('api.sending') : t('api.send')}
          </Button>
          <p className="text-xs text-muted">{t('api.sendHint')}</p>
          <ErrorNote>{error}</ErrorNote>
          {out && !onResult && (
            <div className="space-y-1 text-sm">
              {out.record?.response && (
                <p className="font-medium">
                  {out.record.response.status} {out.record.response.statusText} ·{' '}
                  {Math.round(out.record.durationMs)} ms
                </p>
              )}
              {out.error && <p className="text-red-700 dark:text-red-400">{out.error}</p>}
              {Object.keys(out.saved).length > 0 && (
                <p className="text-xs">
                  {t('api.savedValues')}:{' '}
                  {Object.entries(out.saved)
                    .map(([k, val]) => `{{${k}}} = ${val}`)
                    .join(', ')}
                </p>
              )}
              {out.record?.response && (
                <pre className="max-h-64 overflow-auto rounded bg-surface p-2 text-xs">
                  {out.record.response.body}
                  {out.record.response.truncated ? `\n… ${t('api.truncated')}` : ''}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Edit one "Check the response" step. */
export function ApiAssertFields({
  step,
  set,
  disabled,
  lastBody,
}: {
  step: Assert;
  set: (patch: object) => void;
  disabled?: boolean;
  /** The body of the latest response, so a JSON Schema can be built from it. */
  lastBody?: string | undefined;
}) {
  const needsPath = step.check === 'header' || step.check === 'jsonPath';
  const noValue = step.compare === 'exists' || step.compare === 'notExists';
  // The checks that read one value or a list of values; the others make sense for any check.
  const LIST_ONLY: string[] = [
    'lengthEquals',
    'lengthAtLeast',
    'lengthAtMost',
    'everyHas',
    'jsonSchema',
  ];
  const compares = API_COMPARES.filter(
    (c) =>
      step.check === 'jsonPath' ||
      (!LIST_ONLY.includes(c) &&
        c !== 'isType' &&
        (c !== 'inRange' || step.check === 'status' || step.check === 'responseTime')),
  );
  const [schemaNote, setSchemaNote] = useState<string>();
  function buildSchema() {
    try {
      const sample: unknown = JSON.parse(lastBody ?? '');
      set({ expected: JSON.stringify(inferSchema(sample), null, 2), compare: 'jsonSchema' });
      setSchemaNote(undefined);
    } catch {
      setSchemaNote(t('api.schemaFromResponseNone'));
    }
  }
  const hint = [
    'matches',
    'oneOf',
    'lengthEquals',
    'lengthAtLeast',
    'lengthAtMost',
    'inRange',
    'isType',
    'everyHas',
  ].includes(step.compare)
    ? t(`api.hint.${step.compare}` as MessageKey)
    : undefined;
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          {t('api.check')}
          <select
            className={selectClass}
            value={step.check}
            disabled={disabled}
            onChange={(e) => set({ check: e.target.value })}
          >
            {API_CHECKS.map((c) => (
              <option key={c} value={c}>
                {t(`api.check.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          {t('api.compare')}
          <select
            className={selectClass}
            value={step.compare}
            disabled={disabled}
            onChange={(e) => set({ compare: e.target.value })}
          >
            {compares.map((c) => (
              <option key={c} value={c}>
                {t(`api.compare.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {needsPath && (
        <Field
          label={step.check === 'header' ? t('api.headerName') : t('api.jsonPath')}
          hint={step.check === 'jsonPath' ? t('api.jsonPathHint') : undefined}
          value={step.path}
          onChange={(e) => set({ path: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.compare === 'jsonSchema' ? (
        <div className="space-y-2">
          <label className="block text-sm font-medium">
            {t('api.compare.jsonSchema')}
            <textarea
              className={`${selectClass} h-40 font-mono`}
              value={step.expected}
              disabled={disabled}
              onChange={(e) => set({ expected: e.target.value })}
            />
            <span className="mt-1 block text-xs font-normal text-muted">
              {t('api.hint.jsonSchema')}
            </span>
          </label>
          {!disabled && (
            <Button variant="secondary" onClick={buildSchema}>
              {t('api.schemaFromResponse')}
            </Button>
          )}
          {schemaNote && <p className="text-xs text-muted">{schemaNote}</p>}
        </div>
      ) : (
        !noValue && (
          <Field
            label={t('api.expected')}
            hint={hint}
            value={step.expected}
            onChange={(e) => set({ expected: e.target.value })}
            disabled={disabled}
          />
        )
      )}
    </div>
  );
}

type Tok = Extract<Step, { type: 'apiToken' }>;

/** Edit a "Get a token" step: OAuth 2 client credentials or password grant. */
export function ApiTokenFields({
  step,
  set,
  disabled,
}: {
  step: Tok;
  set: (patch: object) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('apiToken.help')}</p>
      <label className="block text-sm font-medium">
        {t('apiToken.grant')}
        <select
          className={selectClass}
          value={step.grant}
          disabled={disabled}
          onChange={(e) => set({ grant: e.target.value })}
        >
          <option value="clientCredentials">{t('apiToken.grant.clientCredentials')}</option>
          <option value="password">{t('apiToken.grant.password')}</option>
        </select>
      </label>
      <Field
        label={t('apiToken.url')}
        hint={t('apiToken.urlHint')}
        value={step.tokenUrl}
        disabled={disabled}
        onChange={(e) => set({ tokenUrl: e.target.value })}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <Field
          label={t('apiToken.clientId')}
          value={step.clientId}
          disabled={disabled}
          onChange={(e) => set({ clientId: e.target.value })}
        />
        <Field
          label={t('apiToken.clientSecret')}
          hint={t('api.secretHint')}
          value={step.clientSecret}
          disabled={disabled}
          onChange={(e) => set({ clientSecret: e.target.value })}
        />
      </div>
      {step.grant === 'password' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label={t('api.username')}
            value={step.username}
            disabled={disabled}
            onChange={(e) => set({ username: e.target.value })}
          />
          <Field
            label={t('api.password')}
            hint={t('api.secretHint')}
            value={step.password}
            disabled={disabled}
            onChange={(e) => set({ password: e.target.value })}
          />
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Field
          label={t('apiToken.scope')}
          hint={t('apiToken.scopeHint')}
          value={step.scope}
          disabled={disabled}
          onChange={(e) => set({ scope: e.target.value })}
        />
        <Field
          label={t('apiToken.name')}
          hint={t('apiToken.nameHint')}
          value={step.name}
          disabled={disabled}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
    </div>
  );
}
