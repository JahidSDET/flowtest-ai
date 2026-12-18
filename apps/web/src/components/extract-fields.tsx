'use client';
import { useState } from 'react';
import {
  EXTRACT_MODES,
  extractPart,
  extractProblem,
  type ExtractChoice,
  type ExtractMode,
} from '@flowtest/test-format';
import { Field } from '@/components/form';
import { t, type MessageKey } from '@/lib/i18n';

const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';
export const blankExtract = (): ExtractChoice => ({ mode: 'number', text: '', endText: '' });

/** Which part of a longer text to keep, in plain choices, with a live example. */
export function ExtractFields({
  value,
  onChange,
  disabled,
}: {
  value: ExtractChoice;
  onChange: (v: ExtractChoice) => void;
  disabled?: boolean | undefined;
}) {
  const [sample, setSample] = useState(t('extract.sampleText'));
  const set = (patch: Partial<ExtractChoice>) => onChange({ ...value, ...patch });
  const num = (s: string) => {
    const n = Math.round(Number(s));
    return Number.isFinite(n) && n >= 1 ? n : undefined;
  };
  const problem = extractProblem(value);
  let preview: string | null = null;
  if (!problem) {
    try {
      preview = extractPart(sample, value);
    } catch {
      preview = null;
    }
  }
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <label className="block text-sm font-medium">
        {t('extract.mode')}
        <select
          className={selectClass}
          value={value.mode}
          disabled={disabled}
          onChange={(e) => set({ mode: e.target.value as ExtractMode })}
        >
          {EXTRACT_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`extract.mode.${m}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      {(value.mode === 'after' || value.mode === 'before' || value.mode === 'between') && (
        <Field
          label={value.mode === 'between' ? t('extract.startPhrase') : t('extract.phrase')}
          value={value.text}
          onChange={(e) => set({ text: e.target.value })}
          disabled={disabled}
        />
      )}
      {value.mode === 'between' && (
        <Field
          label={t('extract.endPhrase')}
          value={value.endText}
          onChange={(e) => set({ endText: e.target.value })}
          disabled={disabled}
        />
      )}
      {value.mode === 'characters' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label={t('extract.from')}
            type="number"
            min={1}
            value={String(value.from ?? '')}
            onChange={(e) => {
              const from = num(e.target.value);
              onChange({ ...value, ...(from ? { from } : { from: undefined }) });
            }}
            disabled={disabled}
          />
          <Field
            label={t('extract.to')}
            type="number"
            min={1}
            value={String(value.to ?? '')}
            onChange={(e) => {
              const to = num(e.target.value);
              onChange({ ...value, ...(to ? { to } : { to: undefined }) });
            }}
            disabled={disabled}
          />
        </div>
      )}
      {value.mode === 'last' && (
        <Field
          label={t('extract.count')}
          type="number"
          min={1}
          value={String(value.count ?? '')}
          onChange={(e) => {
            const count = num(e.target.value);
            onChange({ ...value, ...(count ? { count } : { count: undefined }) });
          }}
          disabled={disabled}
        />
      )}
      {value.mode === 'pattern' && (
        <Field
          label={t('extract.pattern')}
          hint={t('extract.patternHint')}
          value={value.text}
          onChange={(e) => set({ text: e.target.value })}
          disabled={disabled}
        />
      )}
      <Field
        label={t('extract.try')}
        value={sample}
        onChange={(e) => setSample(e.target.value)}
        disabled={disabled}
      />
      <p role="status" className="text-sm text-muted">
        {problem
          ? problem
          : preview === null
            ? t('extract.noMatch')
            : t('extract.result', { value: preview })}
      </p>
    </div>
  );
}
