'use client';
import { PHONES, VIEWPORTS, phoneOf, type BrowserName, type Viewport } from '@flowtest/contracts';
import { browserLabel } from '@/components/browser-select';
import { t } from '@/lib/i18n';
import { useRunBrowsers } from '@/lib/library';

const isPhone = (v: Viewport) => v in PHONES;

/** What a run used, for people: "WebKit (Safari) · iPhone 17". A window size alone is not worth a mention. */
export const runsOnLabel = (browser: string, viewport: string) => {
  const phone = phoneOf(viewport);
  return phone ? `${browserLabel(browser)} · ${phone.name}` : browserLabel(browser);
};

/** The browser that fits a phone best on this install: its own engine, else Chromium. */
export function usePhoneBrowser() {
  const known = useRunBrowsers().data ?? [];
  return (viewport: string): BrowserName | undefined => {
    const phone = phoneOf(viewport);
    if (!phone) return undefined;
    return known.some((b) => b.name === phone.browser && b.available) ? phone.browser : 'chromium';
  };
}

/** The device choice for a run, a suite, a schedule or a project. `emptyLabel` adds a "use the default" choice. */
export function DeviceSelect<Empty extends string = never>({
  value,
  onChange,
  emptyLabel,
  className = '',
  disabled,
}: {
  value: Viewport | Empty;
  onChange: (value: Viewport | Empty) => void;
  emptyLabel?: string;
  className?: string;
  disabled?: boolean;
}) {
  const options = (items: readonly Viewport[]) =>
    items.map((v) => (
      <option key={v} value={v}>
        {t(`runs.viewport.${v}`)}
      </option>
    ));
  return (
    <select
      className={className}
      value={value}
      disabled={disabled}
      title={t('runs.deviceHelp')}
      onChange={(e) => onChange(e.target.value as Viewport | Empty)}
    >
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      <optgroup label={t('runs.deviceSizes')}>
        {options(VIEWPORTS.filter((v) => !isPhone(v)))}
      </optgroup>
      <optgroup label={t('runs.devicePhones')}>{options(VIEWPORTS.filter(isPhone))}</optgroup>
    </select>
  );
}
