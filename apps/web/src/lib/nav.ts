import {
  BarChart3,
  Compass,
  FileText,
  FolderKanban,
  LayoutDashboard,
  MessageSquareText,
  Plug,
  Puzzle,
  Settings,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/lib/i18n';

type NavItem = {
  label: MessageKey;
  icon: LucideIcon;
  /** The icon's own colour. Each is readable on the dark sidebar and on the light active row. */
  color: string;
  /** A fixed page, or the part of a project's address after /projects/<id>. */
  href?: string;
  project?: { path: string; section: string };
  /** Which paths light this item up. */
  match: (path: string) => boolean;
  adminOnly?: boolean;
  /** Browser features: hidden while an API project is open. */
  uiOnly?: boolean;
  /** Shown only while an API project is open. */
  apiOnly?: boolean;
};

const inProject = (path: string, sub: string) =>
  new RegExp(`^/projects/[^/]+/${sub}(/|$)`).test(path);

export const NAV_GROUPS: { label: MessageKey; items: NavItem[] }[] = [
  {
    label: 'nav.group.work',
    items: [
      {
        label: 'nav.dashboard',
        color: '#3f76e4',
        icon: LayoutDashboard,
        href: '/',
        match: (p) => p === '/',
      },
      {
        label: 'nav.projects',
        color: '#945fdd',
        icon: FolderKanban,
        href: '/projects',
        match: (p) => p === '/projects',
      },
      {
        label: 'nav.tests',
        color: '#b66435',
        icon: FileText,
        project: { path: '/suites', section: 'suites' },
        // Suites, step groups, pages and data tables are tabs inside Tests, so the menu stays short.
        match: (p) =>
          /^\/projects\/[^/]+$/.test(p) ||
          ['tests', 'suites', 'step-groups', 'pages', 'data-tables', 'api', 'import'].some((x) =>
            inProject(p, x),
          ),
      },
      {
        label: 'nav.runs',
        color: '#288a49',
        icon: BarChart3,
        project: { path: '/runs', section: 'runs' },
        // Reports and schedules are tabs inside Runs.
        match: (p) =>
          ['runs', 'suite-runs', 'schedules', 'reports', 'metrics'].some((x) => inProject(p, x)),
      },
      {
        label: 'nav.custom',
        color: '#c2548f',
        icon: Puzzle,
        project: { path: '/custom', section: 'custom' },
        match: (p) => inProject(p, 'custom'),
      },
      {
        label: 'nav.prompts',
        color: '#7ca62f',
        icon: MessageSquareText,
        href: '/prompts',
        match: (p) => p === '/prompts',
      },
    ],
  },
  {
    label: 'nav.group.workspace',
    items: [
      {
        label: 'nav.settings',
        color: '#3580b6',
        icon: Settings,
        href: '/settings',
        match: (p) => p === '/settings' || p === '/recorder' || inProject(p, 'settings'),
      },
      {
        label: 'nav.admin',
        color: '#d8465e',
        icon: ShieldCheck,
        href: '/admin',
        match: (p) => p.startsWith('/admin'),
        adminOnly: true,
      },
      {
        label: 'nav.integrations',
        color: '#16869c',
        icon: Plug,
        href: '/integrations',
        match: (p) => p.startsWith('/integrations'),
      },
      {
        label: 'nav.getStarted',
        color: '#e0a526',
        icon: Compass,
        href: '/get-started',
        match: (p) => p === '/get-started',
      },
    ],
  },
];

/** The colour of a menu item's icon. The tabs inside that section use the same one, so the two always match. */
export function navColor(label: MessageKey): string {
  return NAV_GROUPS.flatMap((g) => g.items).find((i) => i.label === label)!.color;
}

/** Where a project-scoped item goes: straight into the project when one is known, else to the picker. */
export function navHref(item: NavItem, projectId: string | null): string {
  if (item.href) return item.href;
  const p = item.project!;
  return projectId ? `/projects/${projectId}${p.path}` : `/p/${p.section}`;
}

export const PICKER_TARGETS: Record<string, { path: string; title: MessageKey }> = {
  suites: { path: '/suites', title: 'nav.testSuites' },
  cases: { path: '', title: 'nav.tests' },
  data: { path: '/data-tables', title: 'nav.dataTables' },
  groups: { path: '/step-groups', title: 'nav.testGroups' },
  pages: { path: '/pages', title: 'nav.pages' },
  runs: { path: '/runs', title: 'nav.runs' },
  custom: { path: '/custom', title: 'nav.custom' },
  reports: { path: '/reports', title: 'nav.reports' },
  api: { path: '/import', title: 'nav.apiTesting' },
  apiw: { path: '/api', title: 'nav.apiWorkspace' },
};
