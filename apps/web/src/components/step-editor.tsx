'use client';
import type { TestHeaderRow } from '@/components/test-headers';
import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Copy, ListPlus, Pencil, PencilOff, Trash2 } from 'lucide-react';
import {
  CONDITION_KINDS,
  LOCATOR_KINDS,
  MAX_REPEAT,
  STEP_TYPES,
  SWIPE_DIRECTIONS,
  isTouchStep,
  matchBlocks,
  describeStep,
  type LocatorKind,
  type Step,
  type StepType,
  type Target,
} from '@flowtest/test-format';
import { ApiAssertFields, ApiRequestFields, ApiTokenFields } from '@/components/api-step-fields';
import { ApiTestPicker } from '@/components/api-test-picker';
import { ExtractFields, blankExtract } from '@/components/extract-fields';
import { GenerateFields } from '@/components/generate-fields';
import { RandomValuePicker } from '@/components/random-value-picker';
import { DataValuePicker } from '@/components/data-value-picker';
import { Button, Field } from '@/components/form';
import { PagePicker, type Picked } from '@/components/page-picker';
import { IconButton } from '@/components/ui/icon-button';
import { t, type MessageKey } from '@/lib/i18n';
import { useElements } from '@/lib/library';

/** The data table chosen for the test, so values can be swapped for its columns. */
type DataColumns = {
  hasTable: boolean;
  columns: string[];
  /** Names of saved values (project values and values saved by steps) a step can use as {{name}}. */
  savedNames?: string[];
  onCreateColumn?: (name: string, sample: string) => Promise<string | undefined>;
};

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';
const isCheck = (s: string) => s.startsWith('assert') || s === 'apiAssert';
const CHECKS = STEP_TYPES.filter(isCheck);
const API_ACTIONS: StepType[] = [
  'apiToken',
  'apiRequest',
  'setVariable',
  'generateValue',
  'callApiTest',
];
const ACTIONS = STEP_TYPES.filter((s) => !isCheck(s) && s !== 'useStepGroup' && s !== 'custom');

/** A published custom step or check, as the editor offers it. */
export type CustomChoice = {
  id: string;
  kind: 'step' | 'check';
  name: string;
  currentVersion: number;
  inputs: { name: string; label: string; defaultValue?: string | undefined }[];
  archived: boolean;
};
/** Ready-made API response checks, offered after an HTTP request step. */
type ApiAssert = Extract<Step, { type: 'apiAssert' }>;
const API_PRESETS: Record<string, Pick<ApiAssert, 'check' | 'path' | 'compare' | 'expected'>> = {
  status2xx: { check: 'status', path: '', compare: 'inRange', expected: '2xx' },
  statusOneOf: { check: 'status', path: '', compare: 'oneOf', expected: '200, 201' },
  headerExists: { check: 'header', path: 'content-type', compare: 'exists', expected: '' },
  headerEquals: { check: 'header', path: 'content-type', compare: 'equals', expected: '' },
  contentType: {
    check: 'header',
    path: 'content-type',
    compare: 'contains',
    expected: 'application/json',
  },
  timeUnder: { check: 'responseTime', path: '', compare: 'lessThan', expected: '1000' },
  fieldExists: { check: 'jsonPath', path: '$.id', compare: 'exists', expected: '' },
  fieldType: { check: 'jsonPath', path: '$.id', compare: 'isType', expected: 'string' },
  fieldPattern: { check: 'jsonPath', path: '$.email', compare: 'matches', expected: '^.+@.+$' },
  fieldCompare: { check: 'jsonPath', path: '$.name', compare: 'equals', expected: '' },
  listLength: { check: 'jsonPath', path: '$.items', compare: 'lengthAtLeast', expected: '1' },
  everyItemHas: { check: 'jsonPath', path: '$.items', compare: 'everyHas', expected: 'id' },
  schema: { check: 'jsonPath', path: '', compare: 'jsonSchema', expected: '{"type":"object"}' },
};
const API_PRESET_PREFIX = 'apipreset:';
/** The value of a dropdown choice that adds a custom item. */
const CUSTOM_PREFIX = 'custom:';

const BLOCK_TYPES = new Set<string>(['if', 'else', 'repeat', 'end']);
const newId = () => `s_${Math.random().toString(36).slice(2, 10)}`;
const blankTarget = (): Target => ({ locators: [{ kind: 'role', value: 'button' }] });

function newStep(type: StepType): Step {
  const id = newId();
  switch (type) {
    case 'navigate':
      return { id, type, url: '{{baseUrl}}/' };
    case 'click':
    case 'hover':
    case 'doubleTap':
    case 'assertVisible':
    case 'assertHidden':
      return { id, type, target: blankTarget() };
    case 'assertDisabled':
      return { id, type, target: blankTarget(), state: 'disabled' };
    case 'fill':
    case 'assertValue':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, value: '' };
    case 'select':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, option: '' };
    case 'check':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, checked: true };
    case 'dragDrop':
      return { id, type, target: blankTarget(), to: blankTarget() };
    case 'switchTab':
      return { id, type, which: 'newest' };
    case 'closeTab':
      return { id, type };
    case 'longPress':
      return { id, type, target: blankTarget(), milliseconds: 800 };
    case 'swipe':
      return { id, type, direction: 'up', distance: 'normal' };
    case 'rotate':
      return { id, type, orientation: 'landscape' };
    case 'uploadFile':
      return {
        id,
        type,
        target: { locators: [{ kind: 'label', value: '' }] },
        file: { name: 'sample.txt', content: 'Sample file', encoding: 'text' },
      };
    case 'downloadFile':
      return {
        id,
        type,
        target: blankTarget(),
        fileName: '',
        fileNameMatch: 'contains',
        extension: '',
      };
    case 'pressKey':
      return { id, type, key: 'Enter' };
    case 'waitFor':
      return { id, type, milliseconds: 1000 };
    case 'assertText':
      return { id, type, target: blankTarget(), text: '', match: 'contains' };
    case 'assertUrl':
      return { id, type, url: '', match: 'contains' };
    case 'assertTitle':
      return { id, type, text: '', match: 'contains' };
    case 'assertCount':
      return { id, type, target: blankTarget(), compare: 'equals', count: 1 };
    case 'useStepGroup':
      return { id, type, stepGroupId: '' };
    case 'setVariable':
      return { id, type, name: '', value: '' };
    case 'generateValue':
      return { id, type, kind: 'email', name: '' };
    case 'saveValue':
      return {
        id,
        type,
        target: blankTarget(),
        name: '',
        source: 'text',
        saveGlobal: false,
        secret: false,
      };
    case 'extractText':
      return {
        id,
        type,
        source: '',
        keep: blankExtract(),
        name: '',
        whenMissing: 'fail',
        saveGlobal: false,
        secret: false,
      };
    case 'addNote':
      return { id, type, text: '' };
    case 'apiToken':
      return {
        id,
        type,
        grant: 'clientCredentials',
        tokenUrl: '',
        clientId: '',
        clientSecret: '',
        username: '',
        password: '',
        scope: '',
        name: 'token',
      };
    case 'apiRequest':
      return { id, type, method: 'GET', url: '{{baseUrl}}/', headers: [], query: [], save: [] };
    case 'apiAssert':
      return { id, type, check: 'status', path: '', compare: 'equals', expected: '200' };
    case 'callApiTest':
      return { id, type, testId: '' };
    case 'custom':
      return { id, type, itemId: '', version: 1, name: '', kind: 'step', inputs: {} };
    case 'if':
      return { id, type, condition: { kind: 'visible', target: blankTarget(), text: '' } };
    case 'repeat':
      return { id, type, times: 3 };
    case 'else':
    case 'end':
      return { id, type };
  }
}

function TargetFields({
  target,
  onChange,
  onPicked,
  disabled,
  projectId,
  pageUrl = '',
}: {
  target: Target;
  onChange: (t: Target) => void;
  /** Also told the picked element's text, so a check can fill in its expected text. */
  onPicked?: (p: Picked) => void;
  disabled?: boolean;
  projectId?: string | undefined;
  pageUrl?: string;
}) {
  const elements = useElements(projectId).data ?? [];
  const linked = target.elementId ? elements.find((e) => e.id === target.elementId) : undefined;
  const loc = target.locators[0]!;
  const setLoc = (patch: Partial<typeof loc>) =>
    onChange({ ...target, locators: [{ ...loc, ...patch }, ...target.locators.slice(1)] });
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium">{t('step.element')}</legend>
      {projectId && !disabled && (
        <PagePicker
          projectId={projectId}
          startUrl={pageUrl}
          onPick={(p) => (onPicked ? onPicked(p) : onChange(p.target))}
        />
      )}
      {projectId && (elements.length > 0 || target.elementId) && (
        <label className="block text-sm font-medium">
          {t('step.savedElement')}
          <select
            className={selectClass}
            value={target.elementId ?? ''}
            onChange={(e) => {
              const el = elements.find((x) => x.id === e.target.value);
              if (!el) {
                // Unlink: keep the locators as plain locators in this step.
                const { elementId: _drop, ...rest } = target;
                void _drop;
                return onChange(rest);
              }
              onChange({
                elementId: el.id,
                description: el.name,
                locators: el.target.locators,
              });
            }}
          >
            <option value="">{t('step.savedElementNone')}</option>
            {target.elementId && !linked && (
              <option value={target.elementId}>{t('step.savedElementGone')}</option>
            )}
            {elements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.pageName} › {e.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs font-normal text-muted">
            {target.elementId ? t('step.savedElementHint') : t('step.savedElementOff')}
          </span>
        </label>
      )}
      <div className="grid gap-2 sm:grid-cols-3" hidden={!!target.elementId}>
        <div className="space-y-1">
          <label className="block text-sm font-medium">
            {t('step.locatorKind')}
            <select
              className={selectClass}
              value={loc.kind}
              onChange={(e) => setLoc({ kind: e.target.value as LocatorKind })}
            >
              {LOCATOR_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`step.kind.${k}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Field
          label={t('step.locatorValue')}
          value={loc.value}
          onChange={(e) => setLoc({ value: e.target.value })}
        />
        {loc.kind === 'role' && (
          <Field
            label={t('step.locatorName')}
            value={loc.name ?? ''}
            onChange={(e) => setLoc({ name: e.target.value || undefined })}
          />
        )}
      </div>
      <Field
        label={t('step.elementName')}
        value={target.description ?? ''}
        onChange={(e) => onChange({ ...target, description: e.target.value || undefined })}
      />
    </fieldset>
  );
}

/** What the API workspace listens to: answers of "Send now", for its response panel and checks. */
export type ApiHooks = {
  environmentId?: string | undefined;
  headers?: TestHeaderRow[] | undefined;
  variables?: Record<string, string> | undefined;
  onResult?: ((r: import('@/components/api-step-fields').SendResult) => void) | undefined;
  lastBody?: string | undefined;
};

type GroupChoice = { id: string; name: string; archived?: boolean };

function ConditionFields({
  step,
  set,
  disabled,
  projectId,
}: {
  step: Extract<Step, { type: 'if' }>;
  set: (patch: object) => void;
  disabled?: boolean | undefined;
  projectId?: string | undefined;
}) {
  const c = step.condition;
  const setC = (patch: object) => set({ condition: { ...c, ...patch } });
  const needsElement = c.kind === 'visible' || c.kind === 'notVisible' || c.kind === 'textContains';
  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">
        {t('step.condition')}
        <select
          className={selectClass}
          value={c.kind}
          disabled={disabled}
          onChange={(e) => {
            const kind = e.target.value as (typeof CONDITION_KINDS)[number];
            const wantsElement =
              kind === 'visible' || kind === 'notVisible' || kind === 'textContains';
            setC({
              kind,
              target: wantsElement ? (c.target ?? blankTarget()) : undefined,
            });
          }}
        >
          {CONDITION_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`step.cond.${k}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      {c.kind === 'variableEquals' && (
        <Field
          label={t('step.varName')}
          value={c.name ?? ''}
          onChange={(e) => setC({ name: e.target.value })}
          disabled={disabled}
        />
      )}
      {(c.kind === 'textContains' || c.kind === 'urlContains' || c.kind === 'variableEquals') && (
        <Field
          label={t('step.condValue')}
          value={c.text}
          onChange={(e) => setC({ text: e.target.value })}
          disabled={disabled}
        />
      )}
      {needsElement && c.target && (
        <TargetFields
          target={c.target}
          onChange={(tg) => setC({ target: tg })}
          disabled={disabled}
          projectId={projectId}
        />
      )}
    </div>
  );
}

/** The values a custom step or check asks for, and a nudge when a newer version has been added. */
function CustomStepFields({
  step,
  item,
  set,
  disabled,
}: {
  step: Extract<Step, { type: 'custom' }>;
  item: CustomChoice | undefined;
  set: (patch: object) => void;
  disabled?: boolean | undefined;
}) {
  if (!item)
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        {t('custom.step.missing', { kind: step.kind })}
      </p>
    );
  return (
    <div className="space-y-2">
      {item.archived && <p className="text-xs text-muted">{t('custom.step.archived')}</p>}
      {item.currentVersion > step.version && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            {t('custom.step.newer', {
              n: String(item.currentVersion),
              v: String(step.version),
            })}
          </span>
          {!disabled && (
            <Button variant="secondary" onClick={() => set({ version: item.currentVersion })}>
              {t('custom.step.update', { n: String(item.currentVersion) })}
            </Button>
          )}
        </div>
      )}
      {item.inputs.length === 0 && (
        <p className="text-sm text-muted">{t('custom.step.noInputs')}</p>
      )}
      {item.inputs.map((inp) => (
        <label key={inp.name} className="block text-sm font-medium">
          {inp.label || inp.name}
          <input
            className={`${selectClass} mt-1`}
            value={step.inputs[inp.name] ?? ''}
            placeholder={inp.defaultValue ?? ''}
            disabled={disabled}
            maxLength={2000}
            onChange={(e) => set({ inputs: { ...step.inputs, [inp.name]: e.target.value } })}
          />
        </label>
      ))}
    </div>
  );
}

function StepFields({
  step,
  onChange,
  disabled,
  groups,
  groupHref,
  projectId,
  data,
  api,
  pageUrl,
  customItems = [],
}: {
  step: Step;
  pageUrl?: string;
  customItems?: CustomChoice[];
  onChange: (s: Step) => void;
  data?: DataColumns;
  disabled?: boolean;
  groups: GroupChoice[];
  groupHref?: (id: string) => string;
  projectId?: string | undefined;
  api?: ApiHooks | undefined;
}) {
  const set = (patch: object) => onChange({ ...step, ...patch } as Step);
  const target = 'target' in step ? step.target : undefined;
  return (
    <div className="space-y-3">
      {step.type === 'apiToken' && <ApiTokenFields step={step} set={set} disabled={disabled} />}
      {step.type === 'apiRequest' && (
        <ApiRequestFields
          step={step}
          set={set}
          disabled={disabled}
          projectId={projectId}
          environmentId={api?.environmentId}
          headers={api?.headers}
          variables={api?.variables}
          onResult={api?.onResult}
        />
      )}
      {step.type === 'apiAssert' && (
        <ApiAssertFields step={step} set={set} disabled={disabled} lastBody={api?.lastBody} />
      )}
      {step.type === 'if' && (
        <ConditionFields step={step} set={set} disabled={disabled} projectId={projectId} />
      )}
      {step.type === 'repeat' && (
        <div className="space-y-3">
          <Field
            label={t('step.repeatTimes')}
            type="number"
            min={1}
            max={MAX_REPEAT}
            value={String(step.times)}
            onChange={(e) =>
              set({
                times: Math.min(MAX_REPEAT, Math.max(1, Math.round(Number(e.target.value)) || 1)),
              })
            }
            disabled={disabled}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!step.until}
              disabled={disabled}
              onChange={(e) => set({ until: e.target.checked ? blankTarget() : undefined })}
            />
            {t('step.repeatUntil')}
          </label>
          {step.until && (
            <TargetFields
              target={step.until}
              onChange={(tg) => set({ until: tg })}
              disabled={disabled}
              projectId={projectId}
            />
          )}
        </div>
      )}
      {step.type === 'callApiTest' && <ApiTestPicker step={step} set={set} disabled={disabled} />}
      {(step.type === 'navigate' || step.type === 'assertUrl') && (
        <Field
          label={t('step.url')}
          hint={step.type === 'navigate' ? t('step.urlHint') : undefined}
          value={step.url}
          onChange={(e) => set({ url: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.type === 'useStepGroup' && (
        <div className="space-y-1">
          <label className="block text-sm font-medium">
            {t('step.stepGroup')}
            <select
              className={selectClass}
              value={step.stepGroupId}
              disabled={disabled}
              onChange={(e) => set({ stepGroupId: e.target.value })}
            >
              <option value="">{t('step.pickGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          {step.stepGroupId && !groups.some((g) => g.id === step.stepGroupId) && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {t('step.groupMissing')}
            </p>
          )}
          {step.stepGroupId && groupHref && groups.some((g) => g.id === step.stepGroupId) && (
            <a className="text-sm underline" href={groupHref(step.stepGroupId)}>
              {t('step.openGroup')}
            </a>
          )}
        </div>
      )}
      {step.type === 'custom' && (
        <CustomStepFields
          step={step}
          item={customItems.find((c) => c.id === step.itemId)}
          set={set}
          disabled={disabled}
        />
      )}
      {step.type === 'dragDrop' && <p className="text-sm font-medium">{t('step.dragFrom')}</p>}
      {target && (
        <TargetFields
          target={target}
          onChange={(tg) => set({ target: tg })}
          onPicked={(p) =>
            set({
              target: p.target,
              // A text check starts with the text the element showed.
              ...(step.type === 'assertText' && !step.text ? { text: p.text } : {}),
            })
          }
          disabled={disabled}
          projectId={projectId}
          pageUrl={pageUrl ?? ''}
        />
      )}
      {step.type === 'dragDrop' && (
        <>
          <p className="text-sm font-medium">{t('step.dragOnto')}</p>
          <TargetFields
            target={step.to}
            onChange={(tg) => set({ to: tg })}
            onPicked={(p) => set({ to: p.target })}
            disabled={disabled}
            projectId={projectId}
            pageUrl={pageUrl ?? ''}
          />
        </>
      )}
      {step.type === 'switchTab' && (
        <div className="space-y-3">
          <label className="block text-sm font-medium">
            {t('step.tabWhich')}
            <select
              className={selectClass}
              value={step.which}
              disabled={disabled || !!step.urlContains}
              onChange={(e) => set({ which: e.target.value })}
            >
              <option value="newest">{t('step.tab.newest')}</option>
              <option value="first">{t('step.tab.first')}</option>
            </select>
          </label>
          <Field
            label={t('step.tabUrl')}
            hint={t('step.tabUrlHint')}
            value={step.urlContains ?? ''}
            onChange={(e) => set({ urlContains: e.target.value || undefined })}
            disabled={disabled}
          />
        </div>
      )}
      {step.type === 'assertCount' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            {t('step.countCompare')}
            <select
              className={selectClass}
              value={step.compare}
              disabled={disabled}
              onChange={(e) => set({ compare: e.target.value })}
            >
              <option value="equals">{t('step.count.equals')}</option>
              <option value="atLeast">{t('step.count.atLeast')}</option>
              <option value="atMost">{t('step.count.atMost')}</option>
            </select>
          </label>
          <Field
            label={t('step.countValue')}
            type="number"
            min={0}
            value={String(step.count)}
            onChange={(e) => set({ count: Math.max(0, Math.round(Number(e.target.value)) || 0) })}
            disabled={disabled}
          />
        </div>
      )}
      {step.type === 'assertDisabled' && (
        <label className="block text-sm font-medium">
          {t('step.disabledState')}
          <select
            className={selectClass}
            value={step.state}
            disabled={disabled}
            onChange={(e) => set({ state: e.target.value })}
          >
            <option value="disabled">{t('step.state.disabled')}</option>
            <option value="enabled">{t('step.state.enabled')}</option>
          </select>
        </label>
      )}
      {isTouchStep(step.type) && <p className="text-sm text-muted">{t('step.touchNote')}</p>}
      {step.type === 'longPress' && (
        <Field
          label={t('step.holdFor')}
          type="number"
          min={300}
          max={10000}
          value={String(step.milliseconds)}
          onChange={(e) => set({ milliseconds: Math.round(Number(e.target.value)) })}
          disabled={disabled}
        />
      )}
      {step.type === 'swipe' && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              {t('step.swipeDirection')}
              <select
                className={selectClass}
                value={step.direction}
                disabled={disabled}
                onChange={(e) => set({ direction: e.target.value })}
              >
                {SWIPE_DIRECTIONS.map((d) => (
                  <option key={d} value={d}>
                    {t(`step.swipe.${d}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              {t('step.swipeDistance')}
              <select
                className={selectClass}
                value={step.distance}
                disabled={disabled}
                onChange={(e) => set({ distance: e.target.value })}
              >
                {(['short', 'normal', 'long'] as const).map((d) => (
                  <option key={d} value={d}>
                    {t(`step.swipe.${d}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!step.target}
              disabled={disabled}
              onChange={(e) => set({ target: e.target.checked ? blankTarget() : undefined })}
            />
            {t('step.swipeOnElement')}
          </label>
        </>
      )}
      {step.type === 'rotate' && (
        <label className="block text-sm font-medium">
          {t('step.orientation')}
          <select
            className={selectClass}
            value={step.orientation}
            disabled={disabled}
            onChange={(e) => set({ orientation: e.target.value })}
          >
            <option value="landscape">{t('step.orientation.landscape')}</option>
            <option value="portrait">{t('step.orientation.portrait')}</option>
          </select>
        </label>
      )}
      {step.type === 'uploadFile' && (
        <UploadFields file={step.file} onChange={(file) => set({ file })} disabled={!!disabled} />
      )}
      {step.type === 'downloadFile' && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label={t('step.downloadName')}
              hint={t('step.downloadNameHint')}
              value={step.fileName}
              onChange={(e) => set({ fileName: e.target.value })}
              disabled={disabled}
            />
            <label className="block text-sm font-medium">
              {t('step.downloadMatch')}
              <select
                className={selectClass}
                value={step.fileNameMatch}
                disabled={disabled}
                onChange={(e) => set({ fileNameMatch: e.target.value })}
              >
                <option value="contains">{t('step.match.contains')}</option>
                <option value="equals">{t('step.match.equals')}</option>
              </select>
            </label>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Field
              label={t('step.downloadExt')}
              hint={t('step.downloadExtHint')}
              value={step.extension}
              onChange={(e) => set({ extension: e.target.value.replace(/^\./, '') })}
              disabled={disabled}
            />
            <Field
              label={t('step.downloadMin')}
              type="number"
              min={0}
              value={step.minBytes === undefined ? '' : String(step.minBytes)}
              onChange={(e) =>
                set({
                  minBytes:
                    e.target.value === ''
                      ? undefined
                      : Math.max(0, Math.round(Number(e.target.value))),
                })
              }
              disabled={disabled}
            />
            <Field
              label={t('step.downloadMax')}
              type="number"
              min={0}
              value={step.maxBytes === undefined ? '' : String(step.maxBytes)}
              onChange={(e) =>
                set({
                  maxBytes:
                    e.target.value === ''
                      ? undefined
                      : Math.max(0, Math.round(Number(e.target.value))),
                })
              }
              disabled={disabled}
            />
          </div>
          <Field
            label={t('step.downloadSave')}
            hint={t('step.downloadSaveHint')}
            value={step.saveName ?? ''}
            onChange={(e) => set({ saveName: e.target.value || undefined })}
            disabled={disabled}
          />
        </div>
      )}
      {step.type === 'pressKey' && (
        <Field
          label={t('step.key')}
          hint={t('step.keyHint')}
          value={step.key}
          onChange={(e) => set({ key: e.target.value })}
          disabled={disabled}
        />
      )}
      {(step.type === 'fill' || step.type === 'assertValue' || step.type === 'setVariable') && (
        <Field
          label={t('step.value')}
          value={step.value}
          onChange={(e) => set({ value: e.target.value })}
          disabled={disabled}
        />
      )}
      {(step.type === 'fill' || step.type === 'setVariable') && (
        <RandomValuePicker
          onPick={(token) => set({ value: `${step.value}${token}` })}
          disabled={disabled}
        />
      )}
      {(step.type === 'fill' || step.type === 'assertValue') && data && (
        <DataValuePicker
          value={step.value}
          onChange={(value) => set({ value })}
          columns={data.columns}
          hasTable={data.hasTable}
          hint={step.target.description}
          disabled={disabled}
          onCreateColumn={data.onCreateColumn}
        />
      )}
      {step.type === 'setVariable' && (
        <Field
          label={t('step.varName')}
          value={step.name}
          onChange={(e) => set({ name: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.type === 'generateValue' && (
        <GenerateFields step={step} set={(patch) => set(patch)} disabled={disabled} />
      )}
      {step.type === 'addNote' && (
        <Field
          label={t('step.noteText')}
          hint={t('step.noteTextHint')}
          value={step.text}
          onChange={(e) => set({ text: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.type === 'extractText' && (
        <div className="space-y-2">
          <Field
            label={t('step.extractSource')}
            hint={t('step.extractSourceHint')}
            value={step.source}
            onChange={(e) => set({ source: e.target.value })}
            disabled={disabled}
          />
          {!disabled && (data?.savedNames?.length ?? 0) > 0 && (
            <label className="block text-sm font-medium">
              {t('step.useSaved')}
              <select
                className={selectClass}
                value=""
                onChange={(e) =>
                  e.target.value && set({ source: `${step.source}{{${e.target.value}}}` })
                }
              >
                <option value="">{t('step.useSavedPick')}</option>
                {data!.savedNames!.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ExtractFields value={step.keep} onChange={(keep) => set({ keep })} disabled={disabled} />
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label={t('step.saveName')}
              hint={t('step.saveNameHint')}
              value={step.name}
              onChange={(e) => set({ name: e.target.value })}
              disabled={disabled}
            />
            <label className="block text-sm font-medium">
              {t('step.whenMissing')}
              <select
                className={selectClass}
                value={step.whenMissing}
                disabled={disabled}
                onChange={(e) => set({ whenMissing: e.target.value })}
              >
                <option value="fail">{t('step.whenMissing.fail')}</option>
                <option value="empty">{t('step.whenMissing.empty')}</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={step.saveGlobal}
              disabled={disabled}
              onChange={(e) => set({ saveGlobal: e.target.checked })}
            />
            {t('step.saveGlobal')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={step.secret}
              disabled={disabled}
              onChange={(e) => set({ secret: e.target.checked })}
            />
            {t('step.saveSecret')}
          </label>
        </div>
      )}
      {step.type === 'saveValue' && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field
              label={t('step.saveName')}
              hint={t('step.saveNameHint')}
              value={step.name}
              onChange={(e) => set({ name: e.target.value })}
              disabled={disabled}
            />
            <label className="block text-sm font-medium">
              {t('step.saveSource')}
              <select
                className={selectClass}
                value={step.source}
                disabled={disabled}
                onChange={(e) => set({ source: e.target.value })}
              >
                <option value="text">{t('step.saveSource.text')}</option>
                <option value="value">{t('step.saveSource.value')}</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!step.keep}
              disabled={disabled}
              onChange={(e) => set({ keep: e.target.checked ? blankExtract() : undefined })}
            />
            {t('step.keepPart')}
          </label>
          {step.keep && (
            <ExtractFields
              value={step.keep}
              onChange={(keep) => set({ keep })}
              disabled={disabled}
            />
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={step.saveGlobal}
              disabled={disabled}
              onChange={(e) => set({ saveGlobal: e.target.checked })}
            />
            {t('step.saveGlobal')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={step.secret}
              disabled={disabled}
              onChange={(e) => set({ secret: e.target.checked })}
            />
            {t('step.saveSecret')}
          </label>
        </div>
      )}
      {step.type === 'select' && (
        <Field
          label={t('step.option')}
          value={step.option}
          onChange={(e) => set({ option: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.type === 'select' && data && (
        <DataValuePicker
          value={step.option}
          onChange={(option) => set({ option })}
          columns={data.columns}
          hasTable={data.hasTable}
          hint={step.target.description}
          disabled={disabled}
          onCreateColumn={data.onCreateColumn}
        />
      )}
      {step.type === 'check' && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={step.checked}
            onChange={(e) => set({ checked: e.target.checked })}
            disabled={disabled}
          />
          {t('step.checked')}
        </label>
      )}
      {step.type === 'waitFor' && !step.target && (
        <>
          <Field
            label={t('step.seconds')}
            type="number"
            min={0}
            step={0.5}
            value={String((step.milliseconds ?? 0) / 1000)}
            onChange={(e) => set({ milliseconds: Math.round(Number(e.target.value) * 1000) })}
            disabled={disabled}
          />
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() => onChange({ ...step, milliseconds: undefined, target: blankTarget() })}
          >
            {t('step.waitForElement')}
          </Button>
        </>
      )}
      {(step.type === 'assertText' || step.type === 'assertUrl' || step.type === 'assertTitle') && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(step.type === 'assertText' || step.type === 'assertTitle') && (
            <Field
              label={t('step.expectedText')}
              value={step.text}
              onChange={(e) => set({ text: e.target.value })}
              disabled={disabled}
            />
          )}
          <label className="block text-sm font-medium">
            {t('step.match')}
            <select
              className={selectClass}
              value={step.match}
              disabled={disabled}
              onChange={(e) => set({ match: e.target.value })}
            >
              <option value="contains">{t('step.contains')}</option>
              <option value="equals">{t('step.equals')}</option>
            </select>
          </label>
        </div>
      )}
      <Field
        label={t('step.note')}
        value={step.note ?? ''}
        onChange={(e) => set({ note: e.target.value || undefined })}
        disabled={disabled}
      />
    </div>
  );
}

/** A plain-language list of steps with add, insert, duplicate, drag-and-drop and arrow-button reorder. */
export function StepEditor({
  steps,
  onChange,
  readOnly,
  screenshots,
  stepGroups = [],
  groupHref,
  projectId,
  onMakeGroup,
  beforeAdd,
  data,
  projectKind = 'UI',
  api,
  startOpen,
  customItems = [],
}: {
  steps: Step[];
  onChange: (steps: Step[]) => void;
  readOnly?: boolean;
  /** File ids of the screenshots taken while recording, by step id. */
  screenshots?: Record<string, string>;
  /** Step groups a step can run. Without any, the "Run a step group" choice is hidden. */
  stepGroups?: GroupChoice[];
  groupHref?: (id: string) => string;
  /** Lets an API step try its request. Without it the "Send" button is hidden. */
  projectId?: string;
  /** Saves the given steps as a new test step group and returns its id. Without it, steps cannot be picked for a group. */
  onMakeGroup?: (name: string, steps: Step[]) => Promise<string | undefined>;
  /** Shown in front of the add-step controls, e.g. a Record steps button. */
  beforeAdd?: ReactNode;
  data?: DataColumns;
  /** API projects only offer request, check, variable and "run an API test" steps. */
  projectKind?: 'UI' | 'API';
  api?: ApiHooks;
  /** Open the first step when the editor first shows. */
  startOpen?: boolean;
  /** The project's custom steps and checks (archived ones included, so existing steps can still name them). */
  customItems?: CustomChoice[];
}) {
  const [open, setOpen] = useState<string | undefined>(startOpen ? steps[0]?.id : undefined);
  const [picked, setPicked] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);
  const customChoices = customItems;
  // Only published, not archived items can be added to a test.
  const addable = (kind: 'step' | 'check') =>
    projectKind === 'API'
      ? []
      : customChoices.filter((c) => c.kind === kind && c.currentVersion > 0 && !c.archived);
  const makeStep = (value: string): Step => {
    if (value.startsWith(API_PRESET_PREFIX)) {
      const preset = API_PRESETS[value.slice(API_PRESET_PREFIX.length)];
      return { ...(newStep('apiAssert') as ApiAssert), ...preset };
    }
    if (!value.startsWith(CUSTOM_PREFIX)) return newStep(value as StepType);
    const c = customChoices.find((x) => x.id === value.slice(CUSTOM_PREFIX.length));
    const base = newStep('custom') as Extract<Step, { type: 'custom' }>;
    if (!c) return base;
    return {
      ...base,
      itemId: c.id,
      version: c.currentVersion,
      name: c.name,
      kind: c.kind,
      inputs: {},
    };
  };
  const [adding, setAdding] = useState<string>('click');
  const [addingCheck, setAddingCheck] = useState<string>(
    projectKind === 'API' ? 'apiAssert' : 'assertVisible',
  );
  const [dragging, setDragging] = useState<number>();
  const [over, setOver] = useState<number>();
  // Blocks (If, Repeat) are indented; a list whose blocks do not match is shown without indents.
  const blocks = matchBlocks(steps);
  const depths = blocks.ok ? blocks.info.depth : [];
  const groupNames = new Map(stepGroups.map((g) => [g.id, g.name]));
  const describe = (s: Step) => describeStep(s, { stepGroup: (id) => groupNames.get(id) });

  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= steps.length) return;
    const next = [...steps];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    onChange(next);
  };
  const insertAt = (index: number, step: Step) => {
    const next = [...steps];
    next.splice(index, 0, step);
    onChange(next);
    setOpen(step.id);
  };
  /** The address a step works on: the closest "Go to" step above it, as a path when it starts from the base address. */
  const pageUrlFor = (index: number) => {
    for (let k = index; k >= 0; k--) {
      const st = steps[k];
      if (st?.type === 'navigate') {
        const u = st.url.replace(/^\{\{\s*baseUrl\s*\}\}/, '');
        return /\{\{/.test(u) ? '' : u || '/';
      }
    }
    return '';
  };
  const duplicate = (i: number) => {
    const copy = { ...steps[i]!, id: newId() } as Step;
    insertAt(i + 1, copy);
  };
  const choices: StepType[] =
    projectKind === 'API'
      ? API_ACTIONS
      : [...(stepGroups.length ? (['useStepGroup'] as StepType[]) : []), ...ACTIONS];
  const checkChoices = projectKind === 'API' ? CHECKS.filter((c) => c === 'apiAssert') : CHECKS;
  // The ready-made API checks show once the test sends a request (any kind of project).
  const showApiChecks = projectKind !== 'API' && steps.some((x) => x.type === 'apiRequest');
  const canPick = !!onMakeGroup && !readOnly;
  const canSelect = !readOnly;
  const [undoSteps, setUndoSteps] = useState<{ steps: Step[]; count: number }>();
  /** Ticked steps, plus the other markers of any If/Repeat block that one of them belongs to, so no block is left half there. */
  function stepsToDelete(): Set<string> {
    const ids = new Set(picked);
    if (!blocks.ok) return ids;
    const { end, otherwise, opener } = blocks.info;
    steps.forEach((st, i) => {
      if (!picked.includes(st.id)) return;
      const o = BLOCK_TYPES.has(st.type) ? (opener.get(i) ?? i) : undefined;
      if (o === undefined) return;
      for (const j of [o, end.get(o), otherwise.get(o)]) {
        if (j !== undefined) ids.add(steps[j]!.id);
      }
    });
    return ids;
  }
  function deletePicked() {
    const ids = stepsToDelete();
    if (ids.size === 0) return;
    setUndoSteps({ steps, count: ids.size });
    onChange(steps.filter((x) => !ids.has(x.id)));
    setPicked([]);
    setGroupName('');
  }
  const extraBlockSteps = canSelect && picked.length > 0 ? stepsToDelete().size - picked.length : 0;
  async function makeGroup() {
    if (!onMakeGroup || !groupName.trim()) return;
    const chosen = steps.filter((s) => picked.includes(s.id));
    setGroupBusy(true);
    const id = await onMakeGroup(groupName.trim(), chosen);
    setGroupBusy(false);
    if (!id) return;
    const first = steps.findIndex((s) => picked.includes(s.id));
    const next: Step[] = [];
    steps.forEach((s, i) => {
      if (i === first) next.push({ id: newId(), type: 'useStepGroup', stepGroupId: id } as Step);
      if (!picked.includes(s.id)) next.push(s);
    });
    onChange(next);
    setPicked([]);
    setGroupName('');
  }

  return (
    <div className="space-y-3">
      {steps.length === 0 && <p className="text-sm text-muted">{t('test.noSteps')}</p>}
      {canPick && picked.length === 0 && steps.length > 1 && (
        <p className="text-xs text-muted">{t('step.groupHint')}</p>
      )}
      {canSelect && picked.length > 0 && (
        <div
          role="toolbar"
          aria-label={t('step.selectionBar')}
          className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-soft p-2 text-sm"
        >
          <span className="font-medium">
            {t('step.selectedCount', { n: String(picked.length) })}
          </span>
          {extraBlockSteps > 0 && (
            <span className="text-xs text-muted">
              {t('step.blockPartners', { n: String(extraBlockSteps) })}
            </span>
          )}
          <span className="flex-1" />
          <Button
            variant="secondary"
            onClick={() => setPicked(picked.length === steps.length ? [] : steps.map((x) => x.id))}
          >
            {picked.length === steps.length ? t('step.selectNone') : t('step.selectAll')}
          </Button>
          <Button variant="destructive" onClick={deletePicked}>
            {t('step.deleteSelected')}
          </Button>
          <Button variant="secondary" onClick={() => setPicked([])}>
            {t('step.clearSelection')}
          </Button>
        </div>
      )}
      {canSelect && undoSteps && picked.length === 0 && (
        <div
          role="status"
          className="flex items-center gap-3 rounded-md border border-border bg-soft p-2 text-sm"
        >
          <span>{t('step.deleted', { n: String(undoSteps.count) })}</span>
          <Button
            variant="secondary"
            onClick={() => {
              onChange(undoSteps.steps);
              setUndoSteps(undefined);
            }}
          >
            {t('step.undo')}
          </Button>
        </div>
      )}
      {canPick && picked.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-soft p-3 text-sm">
          <label className="block flex-1 font-medium">
            {t('step.groupNameLabel', { n: String(picked.length) })}
            <input
              className={`${selectClass} mt-1 block w-full`}
              value={groupName}
              maxLength={80}
              onChange={(e) => setGroupName(e.target.value)}
            />
          </label>
          <Button onClick={makeGroup} disabled={groupBusy || !groupName.trim()}>
            {t('step.makeGroup')}
          </Button>
          <Button variant="secondary" onClick={() => setPicked([])}>
            {t('common.cancel')}
          </Button>
        </div>
      )}
      <ol className="space-y-1">
        {steps.map((s, i) => (
          <li
            key={s.id}
            draggable={!readOnly}
            onDragStart={(e) => {
              setDragging(i);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (dragging === undefined) return;
              e.preventDefault();
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== undefined) reorder(dragging, i);
              setDragging(undefined);
              setOver(undefined);
            }}
            onDragEnd={() => {
              setDragging(undefined);
              setOver(undefined);
            }}
            style={{ marginLeft: `${String((depths[i] ?? 0) * 20)}px` }}
            className={`rounded-md border bg-background px-2 py-1 ${BLOCK_TYPES.has(s.type) ? 'border-l-4 border-l-primary' : ''} ${over === i && dragging !== i ? 'border-primary' : 'border-border'} ${dragging === i ? 'opacity-50' : ''}`}
          >
            <div className="flex items-center gap-2">
              {!readOnly && (
                <span
                  aria-hidden="true"
                  title={t('test.dragHandle')}
                  className="cursor-grab select-none text-muted"
                >
                  ⠿
                </span>
              )}
              {canSelect && (
                <input
                  type="checkbox"
                  aria-label={t(canPick ? 'step.pickForGroup' : 'step.pick', { n: String(i + 1) })}
                  checked={picked.includes(s.id)}
                  onChange={(e) =>
                    setPicked(
                      e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id),
                    )
                  }
                />
              )}
              <span className="w-6 shrink-0 text-right text-xs text-muted">{i + 1}.</span>
              {screenshots?.[s.id] && (
                <a
                  href={`/api/v1/artifacts/${screenshots[s.id]}/content`}
                  target="_blank"
                  rel="noreferrer"
                  title={t('test.openScreenshot')}
                >
                  <img
                    src={`/api/v1/artifacts/${screenshots[s.id]}/content`}
                    alt={t('test.screenshotAlt', { n: String(i + 1) })}
                    loading="lazy"
                    className="h-6 w-10 rounded border border-border object-cover object-top"
                  />
                </a>
              )}
              <span
                className={`min-w-0 flex-1 truncate text-sm ${BLOCK_TYPES.has(s.type) ? 'font-medium' : ''}`}
                title={describe(s)}
              >
                {describe(s)}
              </span>
              <span className="flex shrink-0 items-center">
                {!readOnly && (
                  <>
                    <IconButton
                      label={t('test.moveStepUp')}
                      disabled={i === 0}
                      onClick={() => reorder(i, i - 1)}
                    >
                      <ArrowUp size={15} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={t('test.moveStepDown')}
                      disabled={i === steps.length - 1}
                      onClick={() => reorder(i, i + 1)}
                    >
                      <ArrowDown size={15} aria-hidden="true" />
                    </IconButton>
                  </>
                )}
                <IconButton
                  label={
                    open === s.id
                      ? t('test.doneEditing')
                      : readOnly
                        ? t('test.view')
                        : t('test.editStep')
                  }
                  aria-expanded={open === s.id}
                  onClick={() => setOpen(open === s.id ? undefined : s.id)}
                >
                  {open === s.id ? (
                    <PencilOff size={15} aria-hidden="true" />
                  ) : (
                    <Pencil size={15} aria-hidden="true" />
                  )}
                </IconButton>
                {!readOnly && (
                  <>
                    <IconButton
                      label={t('test.insertBelow')}
                      onClick={() => insertAt(i + 1, makeStep(adding))}
                    >
                      <ListPlus size={15} aria-hidden="true" />
                    </IconButton>
                    <IconButton label={t('test.duplicate')} onClick={() => duplicate(i)}>
                      <Copy size={15} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={t('test.removeStep')}
                      tone="danger"
                      onClick={() => onChange(steps.filter((x) => x.id !== s.id))}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </IconButton>
                  </>
                )}
              </span>
            </div>
            {open === s.id && (
              <div className="mt-2 border-t border-border pt-2">
                <StepFields
                  step={s}
                  disabled={readOnly}
                  groups={stepGroups}
                  groupHref={groupHref}
                  projectId={projectId}
                  pageUrl={pageUrlFor(i)}
                  data={data}
                  api={api}
                  customItems={customChoices}
                  onChange={(next) => onChange(steps.map((x) => (x.id === s.id ? next : x)))}
                />
              </div>
            )}
          </li>
        ))}
      </ol>
      {!readOnly && (
        <div className="space-y-3">
          {beforeAdd}
          <div className="flex items-end gap-2">
            <label className="block min-w-0 text-sm font-medium">
              {t('test.addStep')}
              <select
                className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
              >
                {choices.map((type) => (
                  <option key={type} value={type}>
                    {t(`step.type.${type}` as MessageKey)}
                  </option>
                ))}
                {addable('step').length > 0 && (
                  <optgroup label={t('custom.pickMine')}>
                    {addable('step').map((c) => (
                      <option key={c.id} value={`${CUSTOM_PREFIX}${c.id}`}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <Button
              className="shrink-0 whitespace-nowrap"
              onClick={() => insertAt(steps.length, makeStep(adding))}
            >
              {t('test.addStepButton')}
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <label className="block min-w-0 text-sm font-medium">
              {t('check.kind')}
              <select
                className="mt-1 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
                value={addingCheck}
                onChange={(e) => setAddingCheck(e.target.value)}
              >
                {checkChoices.map((type) => (
                  <option key={type} value={type}>
                    {t(`step.type.${type}` as MessageKey)}
                  </option>
                ))}
                {showApiChecks && (
                  <optgroup label={t('check.apiGroup')}>
                    {Object.keys(API_PRESETS).map((id) => (
                      <option key={id} value={`${API_PRESET_PREFIX}${id}`}>
                        {t(`check.api.${id}` as MessageKey)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {addable('check').length > 0 && (
                  <optgroup label={t('custom.pickMyChecks')}>
                    {addable('check').map((c) => (
                      <option key={c.id} value={`${CUSTOM_PREFIX}${c.id}`}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <Button
              className="shrink-0 whitespace-nowrap"
              onClick={() => insertAt(steps.length, makeStep(addingCheck))}
            >
              {t('check.add')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const MAX_UPLOAD_BYTES = 1_000_000;

/** Choose a file from the computer, or type a small text file. The file is stored inside the test. */
function UploadFields({
  file,
  onChange,
  disabled,
}: {
  file: Extract<Step, { type: 'uploadFile' }>['file'];
  onChange: (f: Extract<Step, { type: 'uploadFile' }>['file']) => void;
  disabled: boolean;
}) {
  const [problem, setProblem] = useState('');
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_UPLOAD_BYTES) {
      setProblem(t('step.uploadTooBig'));
      return;
    }
    setProblem('');
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    onChange({
      name: f.name,
      content: btoa(bin),
      encoding: 'base64',
      ...(f.type ? { mimeType: f.type } : {}),
    });
  };
  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium">
        {t('step.uploadPick')}
        <input
          type="file"
          className="mt-1 block text-sm"
          disabled={disabled}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </label>
      {problem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {problem}
        </p>
      )}
      <Field
        label={t('step.uploadName')}
        value={file.name}
        onChange={(e) => onChange({ ...file, name: e.target.value })}
        disabled={disabled}
      />
      {file.encoding === 'text' ? (
        <label className="block text-sm font-medium">
          {t('step.uploadContent')}
          <textarea
            className={`${selectClass} font-mono`}
            rows={4}
            value={file.content}
            disabled={disabled}
            onChange={(e) => onChange({ ...file, content: e.target.value })}
          />
        </label>
      ) : (
        <p className="text-sm text-muted">
          {t('step.uploadBinary', {
            size: String(Math.round((file.content.length * 3) / 4 / 1024)),
          })}
        </p>
      )}
    </div>
  );
}
