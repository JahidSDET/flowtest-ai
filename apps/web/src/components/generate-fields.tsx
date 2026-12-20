'use client';
import {
  DEFAULT_DATE_DAYS,
  DEFAULT_EMAIL_DOMAIN,
  DEFAULT_NUMBER_MAX,
  DEFAULT_NUMBER_MIN,
  DEFAULT_PASSWORD_LENGTH,
  DEFAULT_TEXT_LENGTH,
  GENERATE_KINDS,
  isSecretGenerated,
  type GenerateKind,
  type Step,
} from '@flowtest/test-format';
import { Field } from '@/components/form';
import { t, type MessageKey } from '@/lib/i18n';

type GenerateStep = Extract<Step, { type: 'generateValue' }>;
const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

/** A whole number from a text box, or undefined when empty or not a whole number. */
const whole = (s: string): number | undefined => {
  const n = Number(s);
  return s.trim() !== '' && Number.isInteger(n) ? n : undefined;
};

/** The fields of a "Generate a value" step: what to make, its name, and the few settings a kind has. */
export function GenerateFields({
  step,
  set,
  disabled,
}: {
  step: GenerateStep;
  set: (patch: Partial<GenerateStep>) => void;
  disabled?: boolean | undefined;
}) {
  const clearOptions = {
    length: undefined,
    min: undefined,
    max: undefined,
    daysFrom: undefined,
    daysTo: undefined,
    domain: undefined,
  };
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          {t('generate.kind')}
          <select
            className={selectClass}
            value={step.kind}
            disabled={disabled}
            onChange={(e) => set({ ...clearOptions, kind: e.target.value as GenerateKind })}
          >
            {GENERATE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`generate.kind.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </label>
        <Field
          label={t('generate.name')}
          hint={t('generate.nameHint')}
          value={step.name}
          placeholder="newEmail"
          onChange={(e) => set({ name: e.target.value })}
          disabled={disabled}
        />
      </div>
      {(step.kind === 'password' || step.kind === 'text') && (
        <Field
          label={t('generate.length')}
          type="number"
          min={4}
          max={128}
          placeholder={String(
            step.kind === 'password' ? DEFAULT_PASSWORD_LENGTH : DEFAULT_TEXT_LENGTH,
          )}
          value={step.length ?? ''}
          onChange={(e) => set({ length: whole(e.target.value) })}
          disabled={disabled}
        />
      )}
      {step.kind === 'number' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label={t('generate.min')}
            type="number"
            placeholder={String(DEFAULT_NUMBER_MIN)}
            value={step.min ?? ''}
            onChange={(e) => set({ min: whole(e.target.value) })}
            disabled={disabled}
          />
          <Field
            label={t('generate.max')}
            type="number"
            placeholder={String(DEFAULT_NUMBER_MAX)}
            value={step.max ?? ''}
            onChange={(e) => set({ max: whole(e.target.value) })}
            disabled={disabled}
          />
        </div>
      )}
      {step.kind === 'date' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label={t('generate.daysFrom')}
            hint={t('generate.daysHint')}
            type="number"
            placeholder={String(-DEFAULT_DATE_DAYS)}
            value={step.daysFrom ?? ''}
            onChange={(e) => set({ daysFrom: whole(e.target.value) })}
            disabled={disabled}
          />
          <Field
            label={t('generate.daysTo')}
            type="number"
            placeholder={String(DEFAULT_DATE_DAYS)}
            value={step.daysTo ?? ''}
            onChange={(e) => set({ daysTo: whole(e.target.value) })}
            disabled={disabled}
          />
        </div>
      )}
      {step.kind === 'email' && (
        <Field
          label={t('generate.domain')}
          hint={t('generate.domainHint')}
          placeholder={DEFAULT_EMAIL_DOMAIN}
          value={step.domain ?? ''}
          onChange={(e) => set({ domain: e.target.value.trim() || undefined })}
          disabled={disabled}
        />
      )}
      <p className="text-xs text-muted">
        {isSecretGenerated(step.kind, step.name)
          ? t('generate.secretNote')
          : t('generate.sameNote', { name: step.name || 'name' })}
      </p>
    </div>
  );
}
