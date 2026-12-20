'use client';
import { GENERATE_KINDS, tokenFor, type GenerateKind } from '@flowtest/test-format';
import { t, type MessageKey } from '@/lib/i18n';

const selectClass = 'h-9 rounded-md border border-border bg-surface px-2 text-sm';

/**
 * A "Random value" button for text boxes: choosing a kind adds a token such as {{random.email}}
 * after what is typed. The test makes a new value each time it runs.
 */
export function RandomValuePicker({
  onPick,
  disabled,
  compact,
}: {
  /** Receives the token to add, for example {{random.email}}. */
  onPick: (token: string) => void;
  disabled?: boolean | undefined;
  /** Hides the hint so the picker fits on one line of a table row. */
  compact?: boolean | undefined;
}) {
  if (disabled) return null;
  return (
    <label className={`flex items-center ${compact ? '' : 'flex-wrap'} gap-2 text-xs text-muted`}>
      <span className="sr-only">{t('random.label')}</span>
      <select
        className={selectClass}
        value=""
        aria-label={t('random.label')}
        onChange={(e) => e.target.value && onPick(tokenFor(e.target.value as GenerateKind))}
      >
        <option value="">{t('random.button')}</option>
        {GENERATE_KINDS.map((k) => (
          <option key={k} value={k}>
            {t(`generate.kind.${k}` as MessageKey)}
          </option>
        ))}
      </select>
      {!compact && <span>{t('random.hint')}</span>}
    </label>
  );
}
