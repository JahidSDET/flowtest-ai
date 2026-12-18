import {
  BarChart3,
  FileBarChart,
  Blocks,
  LayoutTemplate,
  FileText,
  Table2,
  Layers,
  FolderKanban,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  Webhook,
  Send,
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
  /** Part of API testing: hidden while that feature is switched off. */
  api?: boolean;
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
        color: '#a17317',
        icon: FolderKanban,
        href: '/projects',
        match: (p) => p === '/projects',
      },
      {
        label: 'nav.apiWorkspace',
        color: '#618a28',
        icon: Send,
        project: { path: '/api', section: 'apiw' },
        match: (p) => inProject(p, 'api'),
        apiOnly: true,
        api: true,
      },
      {
        label: 'nav.testSuites',
        color: '#288a7a',
        icon: Layers,
        project: { path: '/suites', section: 'suites' },
        match: (p) => inProject(p, 'suites'),
      },
      {
        label: 'nav.testCases',
        color: '#b66435',
        icon: FileText,
        project: { path: '', section: 'cases' },
        match: (p) => /^\/projects\/[^/]+$/.test(p) || inProject(p, 'tests'),
        uiOnly: true,
      },
      {
        label: 'nav.testGroups',
        color: '#945fdd',
        icon: Blocks,
        project: { path: '/step-groups', section: 'groups' },
        match: (p) => inProject(p, 'step-groups'),
        uiOnly: true,
      },
      {
        label: 'nav.pages',
        color: '#c2548f',
        icon: LayoutTemplate,
        project: { path: '/pages', section: 'pages' },
        match: (p) => inProject(p, 'pages'),
        uiOnly: true,
      },
      {
        label: 'nav.dataTables',
        color: '#16869c',
        icon: Table2,
        project: { path: '/data-tables', section: 'data' },
        match: (p) => inProject(p, 'data-tables'),
      },
      {
        label: 'nav.runs',
        color: '#288a49',
        icon: BarChart3,
        project: { path: '/runs', section: 'runs' },
        match: (p) =>
          inProject(p, 'runs') || inProject(p, 'suite-runs') || inProject(p, 'schedules'),
      },
      {
        label: 'nav.reports',
        color: '#6c6cea',
        icon: FileBarChart,
        project: { path: '/reports', section: 'reports' },
        match: (p) => inProject(p, 'reports'),
      },
      {
        label: 'nav.apiTesting',
        color: '#618a28',
        icon: Webhook,
        project: { path: '/import', section: 'api' },
        match: (p) => inProject(p, 'import'),
        api: true,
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
        match: (p) =>
          p === '/settings' ||
          p.startsWith('/settings/members') ||
          p.startsWith('/settings/audit') ||
          p === '/recorder' ||
          inProject(p, 'settings'),
      },
      {
        label: 'nav.admin',
        color: '#d8465e',
        icon: ShieldCheck,
        href: '/admin',
        match: (p) => p.startsWith('/admin'),
        adminOnly: true,
      },
    ],
  },
];

/** Where a project-scoped item goes: straight into the project when one is known, else to the picker. */
export function navHref(item: NavItem, projectId: string | null): string {
  if (item.href) return item.href;
  const p = item.project!;
  return projectId ? `/projects/${projectId}${p.path}` : `/p/${p.section}`;
}

export const PICKER_TARGETS: Record<string, { path: string; title: MessageKey }> = {
  suites: { path: '/suites', title: 'nav.testSuites' },
  cases: { path: '', title: 'nav.testCases' },
  data: { path: '/data-tables', title: 'nav.dataTables' },
  groups: { path: '/step-groups', title: 'nav.testGroups' },
  pages: { path: '/pages', title: 'nav.pages' },
  runs: { path: '/runs', title: 'nav.runs' },
  reports: { path: '/reports', title: 'nav.reports' },
  api: { path: '/import', title: 'nav.apiTesting' },
  apiw: { path: '/api', title: 'nav.apiWorkspace' },
  integrations: { path: '/settings/integrations', title: 'nav.integrations' },
};
