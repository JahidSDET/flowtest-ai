'use client';
import { useState } from 'react';
import {
  LOCATOR_KINDS,
  STEP_TYPES,
  describeStep,
  type LocatorKind,
  type Step,
  type StepType,
  type Target,
} from '@flowtest/test-format';
import { Button, Field } from '@/components/form';
import { t, type MessageKey } from '@/lib/i18n';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';
/** Step groups arrive with the visual editor in a later milestone; the format already supports them. */
const OFFERED = STEP_TYPES.filter((s) => s !== 'useStepGroup');

const newId = () => `s_${Math.random().toString(36).slice(2, 10)}`;
const blankTarget = (): Target => ({ locators: [{ kind: 'role', value: 'button' }] });

export function newStep(type: StepType): Step {
  const id = newId();
  switch (type) {
    case 'navigate':
      return { id, type, url: '{{baseUrl}}/' };
    case 'click':
    case 'hover':
    case 'assertVisible':
      return { id, type, target: blankTarget() };
    case 'fill':
    case 'assertValue':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, value: '' };
    case 'select':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, option: '' };
    case 'check':
      return { id, type, target: { locators: [{ kind: 'label', value: '' }] }, checked: true };
    case 'pressKey':
      return { id, type, key: 'Enter' };
    case 'waitFor':
      return { id, type, milliseconds: 1000 };
    case 'assertText':
      return { id, type, target: blankTarget(), text: '', match: 'contains' };
    case 'assertUrl':
      return { id, type, url: '', match: 'contains' };
    case 'useStepGroup':
      return { id, type, stepGroupId: '' };
    case 'setVariable':
      return { id, type, name: '', value: '' };
  }
}

function TargetFields({
  target,
  onChange,
  disabled,
}: {
  target: Target;
  onChange: (t: Target) => void;
  disabled?: boolean;
}) {
  const loc = target.locators[0]!;
  const setLoc = (patch: Partial<typeof loc>) =>
    onChange({ ...target, locators: [{ ...loc, ...patch }, ...target.locators.slice(1)] });
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={disabled}>
      <legend className="px-1 text-sm font-medium">{t('step.element')}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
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

function StepFields({
  step,
  onChange,
  disabled,
}: {
  step: Step;
  onChange: (s: Step) => void;
  disabled?: boolean;
}) {
  const set = (patch: object) => onChange({ ...step, ...patch } as Step);
  const target = 'target' in step ? step.target : undefined;
  return (
    <div className="space-y-3">
      {(step.type === 'navigate' || step.type === 'assertUrl') && (
        <Field
          label={t('step.url')}
          hint={step.type === 'navigate' ? t('step.urlHint') : undefined}
          value={step.url}
          onChange={(e) => set({ url: e.target.value })}
          disabled={disabled}
        />
      )}
      {target && (
        <TargetFields target={target} onChange={(tg) => set({ target: tg })} disabled={disabled} />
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
      {step.type === 'setVariable' && (
        <Field
          label={t('step.varName')}
          value={step.name}
          onChange={(e) => set({ name: e.target.value })}
          disabled={disabled}
        />
      )}
      {step.type === 'select' && (
        <Field
          label={t('step.option')}
          value={step.option}
          onChange={(e) => set({ option: e.target.value })}
          disabled={disabled}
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
            variant="plain"
            disabled={disabled}
            onClick={() => onChange({ ...step, milliseconds: undefined, target: blankTarget() })}
          >
            {t('step.waitForElement')}
          </Button>
        </>
      )}
      {(step.type === 'assertText' || step.type === 'assertUrl') && (
        <div className="grid gap-2 sm:grid-cols-2">
          {step.type === 'assertText' && (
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

/** A plain-language list of steps with add, edit, remove and reorder. */
export function StepEditor({
  steps,
  onChange,
  readOnly,
  screenshots,
}: {
  steps: Step[];
  onChange: (steps: Step[]) => void;
  readOnly?: boolean;
  /** File ids of the screenshots taken while recording, by step id. */
  screenshots?: Record<string, string>;
}) {
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState<StepType>('click');
  const move = (i: number, d: -1 | 1) => {
    const next = [...steps];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {steps.length === 0 && <p className="text-sm text-muted">{t('test.noSteps')}</p>}
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.id} className="rounded-md border border-border bg-background p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-3 text-sm">
                <span className="text-muted">{i + 1}.</span>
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
                      className="h-10 w-16 rounded border border-border object-cover object-top"
                    />
                  </a>
                )}
                <span>{describeStep(s)}</span>
              </span>
              <span className="space-x-1">
                {!readOnly && (
                  <>
                    <Button
                      variant="plain"
                      aria-label={t('test.moveStepUp')}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="plain"
                      aria-label={t('test.moveStepDown')}
                      disabled={i === steps.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </Button>
                  </>
                )}
                <Button
                  variant="plain"
                  aria-expanded={open === s.id}
                  onClick={() => setOpen(open === s.id ? undefined : s.id)}
                >
                  {open === s.id
                    ? t('test.doneEditing')
                    : readOnly
                      ? t('test.view')
                      : t('test.editStep')}
                </Button>
                {!readOnly && (
                  <Button
                    variant="danger"
                    onClick={() => onChange(steps.filter((x) => x.id !== s.id))}
                  >
                    {t('test.removeStep')}
                  </Button>
                )}
              </span>
            </div>
            {open === s.id && (
              <div className="mt-3 border-t border-border pt-3">
                <StepFields
                  step={s}
                  disabled={readOnly}
                  onChange={(next) => onChange(steps.map((x) => (x.id === s.id ? next : x)))}
                />
              </div>
            )}
          </li>
        ))}
      </ol>
      {!readOnly && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-medium">
            {t('test.addStep')}
            <select
              className="mt-1 block rounded-md border border-border bg-surface px-3 py-2 text-sm"
              value={adding}
              onChange={(e) => setAdding(e.target.value as StepType)}
            >
              {OFFERED.map((type) => (
                <option key={type} value={type}>
                  {t(`step.type.${type}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <Button
            onClick={() => {
              const s = newStep(adding);
              onChange([...steps, s]);
              setOpen(s.id);
            }}
          >
            {t('test.addStepButton')}
          </Button>
        </div>
      )}
    </div>
  );
}
