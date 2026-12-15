// Minimal i18n helper: all UI strings go through t() so translations can be added later.
const en = {
  'app.name': 'FlowTest',
  'nav.dashboard': 'Dashboard',
  'nav.tests': 'Test library',
  'nav.settings': 'Settings',
  'nav.collapse': 'Collapse sidebar',
  'nav.expand': 'Expand sidebar',
  'theme.toggle': 'Switch between light and dark theme',
  'dashboard.title': 'Dashboard',
  'dashboard.empty':
    'Nothing here yet. Projects and tests appear here once the setup wizard is finished.',
  'status.api': 'API status',
  'status.ok': 'Connected',
  'status.down': 'Not reachable. Check that the API service is running.',
} as const;

export type MessageKey = keyof typeof en;
const catalogs: Record<string, Record<string, string>> = { en };

export function t(key: MessageKey, locale = 'en'): string {
  return catalogs[locale]?.[key] ?? en[key];
}
