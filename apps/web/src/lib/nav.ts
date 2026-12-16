import {
  BarChart3,
  FileBarChart,
  Blocks,
  FileText,
  Table2,
  Layers,
  FolderKanban,
  LayoutDashboard,
  Plug,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Webhook,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/lib/i18n';

export type NavItem = {
  label: MessageKey;
  icon: LucideIcon;
  /** A fixed page, or the part of a project's address after /projects/<id>. */
  href?: string;
  project?: { path: string; section: string };
  /** Which paths light this item up. */
  match: (path: string) => boolean;
  adminOnly?: boolean;
};

const inProject = (path: string, sub: string) =>
  new RegExp(`^/projects/[^/]+/${sub}(/|$)`).test(path);

export const NAV_GROUPS: { label: MessageKey; items: NavItem[] }[] = [
  {
    label: 'nav.group.work',
    items: [
      { label: 'nav.dashboard', icon: LayoutDashboard, href: '/', match: (p) => p === '/' },
      {
        label: 'nav.projects',
        icon: FolderKanban,
        href: '/projects',
        match: (p) => p === '/projects',
      },
      {
        label: 'nav.testSuites',
        icon: Layers,
        project: { path: '/suites', section: 'suites' },
        match: (p) => inProject(p, 'suites'),
      },
      {
        label: 'nav.testCases',
        icon: FileText,
        project: { path: '', section: 'cases' },
        match: (p) => /^\/projects\/[^/]+$/.test(p) || inProject(p, 'tests'),
      },
      {
        label: 'nav.dataTables',
        icon: Table2,
        project: { path: '/data-tables', section: 'data' },
        match: (p) => inProject(p, 'data-tables'),
      },
      {
        label: 'nav.testGroups',
        icon: Blocks,
        project: { path: '/step-groups', section: 'groups' },
        match: (p) => inProject(p, 'step-groups'),
      },
      {
        label: 'nav.runs',
        icon: BarChart3,
        project: { path: '/runs', section: 'runs' },
        match: (p) =>
          inProject(p, 'runs') || inProject(p, 'suite-runs') || inProject(p, 'schedules'),
      },
      {
        label: 'nav.reports',
        icon: FileBarChart,
        project: { path: '/reports', section: 'reports' },
        match: (p) => inProject(p, 'reports'),
      },
      {
        label: 'nav.recorder',
        icon: Radio,
        href: '/recorder',
        match: (p) => p === '/recorder' || inProject(p, 'record'),
      },
      {
        label: 'nav.apiTesting',
        icon: Webhook,
        project: { path: '/import', section: 'api' },
        match: (p) => inProject(p, 'import'),
      },
      {
        label: 'nav.aiGenerator',
        icon: Sparkles,
        project: { path: '/ai/new-test', section: 'ai' },
        match: (p) => inProject(p, 'ai'),
      },
      {
        label: 'nav.integrations',
        icon: Plug,
        project: { path: '/integrations', section: 'integrations' },
        match: (p) => inProject(p, 'integrations'),
      },
    ],
  },
  {
    label: 'nav.group.workspace',
    items: [
      {
        label: 'nav.members',
        icon: Users,
        href: '/settings/members',
        match: (p) => p.startsWith('/settings/members'),
      },
      {
        label: 'nav.audit',
        icon: ScrollText,
        href: '/settings/audit',
        match: (p) => p.startsWith('/settings/audit'),
      },
      {
        label: 'nav.settings',
        icon: Settings,
        href: '/settings',
        match: (p) => p === '/settings',
      },
      {
        label: 'nav.ai',
        icon: Sparkles,
        href: '/settings/ai',
        match: (p) => p.startsWith('/settings/ai'),
        adminOnly: true,
      },
      {
        label: 'nav.admin',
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
  runs: { path: '/runs', title: 'nav.runs' },
  reports: { path: '/reports', title: 'nav.reports' },
  api: { path: '/import', title: 'nav.apiTesting' },
  ai: { path: '/ai/new-test', title: 'nav.aiGenerator' },
  integrations: { path: '/integrations', title: 'nav.integrations' },
};
