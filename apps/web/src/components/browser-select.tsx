'use client';
import { BROWSER_NAMES, phoneOf, type BrowserName } from '@flowtest/contracts';
import { t, type MessageKey } from '@/lib/i18n';
import { useRunBrowsers } from '@/lib/library';

/** A browser's name for people: "edge" is Edge, "webkit" is WebKit (Safari). */
export const browserLabel = (name: string) =>
  (BROWSER_NAMES as readonly string[]).includes(name) ? t(`browser.${name}` as MessageKey) : name;

/**
 * The browser choice for a run, a suite, a schedule or a project. Browsers this install does not have are
 * shown but cannot be chosen, so people know they exist. `emptyLabel` adds a "use the default" choice.
 */
export function BrowserSelect<Empty extends string = never>({
  value,
  onChange,
  emptyLabel,
  className = '',
  disabled,
  device = '',
}: {
  value: BrowserName | Empty;
  onChange: (value: BrowserName | Empty) => void;
  emptyLabel?: string;
  className?: string;
  disabled?: boolean;
  /** The device chosen next to it: Firefox cannot act as a phone. */
  device?: string;
}) {
  const known = useRunBrowsers().data ?? [];
  const missing = new Set(known.filter((b) => !b.available).map((b) => b.name));
  return (
    <select
      className={className}
      value={value}
      disabled={disabled}
      title={missing.size > 0 ? t('browser.missingHelp') : undefined}
      onChange={(e) => onChange(e.target.value as BrowserName | Empty)}
    >
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {BROWSER_NAMES.map((b) => (
        <option
          key={b}
          value={b}
          disabled={missing.has(b) || (b === 'firefox' && !!phoneOf(device))}
        >
          {missing.has(b)
            ? t('browser.missing', { browser: browserLabel(b) })
            : b === 'firefox' && phoneOf(device)
              ? t('browser.noPhone', { browser: browserLabel(b) })
              : browserLabel(b)}
        </option>
      ))}
    </select>
  );
}
