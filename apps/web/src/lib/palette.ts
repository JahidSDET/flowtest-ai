import type { MessageKey } from '@/lib/i18n';

export interface PaletteAction {
  id: string;
  label: MessageKey;
  href: string;
  /** Extra words that also match, besides the label. */
  keywords?: string;
  adminOnly?: boolean;
}

/** Actions that are always offered. `projectId` adds the ones that only make sense inside a project. */
export function paletteActions(projectId: string | null): PaletteAction[] {
  return [
    { id: 'new-project', label: 'palette.newProject', href: '/projects', keywords: 'create add' },
    {
      id: 'record',
      label: 'palette.record',
      href: projectId ? `/projects/${projectId}/record` : '/recorder',
      keywords: 'start recording recorder',
    },
    ...(projectId
      ? [
          {
            id: 'new-test',
            label: 'palette.newTest' as const,
            href: `/projects/${projectId}`,
            keywords: 'create add',
          },
          {
            id: 'runs',
            label: 'palette.runs' as const,
            href: `/projects/${projectId}/runs`,
            keywords: 'history results',
          },
        ]
      : []),
    { id: 'go-dashboard', label: 'palette.goDashboard', href: '/' },
    { id: 'go-projects', label: 'palette.goProjects', href: '/projects' },
    {
      id: 'go-members',
      label: 'palette.goMembers',
      href: '/settings#members',
      keywords: 'team invite',
    },
    { id: 'go-audit', label: 'palette.goAudit', href: '/settings#audit', keywords: 'log history' },
    {
      id: 'go-settings',
      label: 'palette.goSettings',
      href: '/settings',
      keywords: 'branding profile',
    },
    {
      id: 'go-ai',
      label: 'palette.goAi',
      href: '/settings/ai',
      keywords: 'assistant claude model key',
      adminOnly: true,
    },
    {
      id: 'go-health',
      label: 'palette.goHealth',
      href: '/admin',
      keywords: 'system status',
      adminOnly: true,
    },
    {
      id: 'go-transfer',
      label: 'palette.goTransfer',
      href: '/admin/transfer',
      keywords: 'import export bundle backup',
      adminOnly: true,
    },
  ];
}

/** Every word typed must appear in the label or keywords. */
export function matchesQuery(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** The project the person is looking at, from the address. */
export function projectIdFromPath(path: string): string | null {
  return /^\/projects\/([^/]+)/.exec(path)?.[1] ?? null;
}
