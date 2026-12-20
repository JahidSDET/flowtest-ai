'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { FolderTabs, type TabTone } from '@/components/ui/folder-tabs';
import type { TabIconName } from '@/components/ui/tab-icons';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorNote, buttonClass } from '@/components/form';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const projectId = useProjectId();
  const path = usePathname();
  const project = useProject(projectId);
  const router = useRouter();
  const base = `/projects/${projectId}`;
  const is = (sub: string) => path.startsWith(`${base}/${sub}`);
  const tab = (
    sub: string,
    label: Parameters<typeof t>[0],
    tone: TabTone,
    icon: TabIconName,
    active = is(sub),
  ) => ({
    href: `${base}/${sub}`,
    label: t(label),
    tone,
    icon,
    active,
  });
  // Each section shows only its own tabs, never the other sections'.
  const library =
    path === base ||
    is('api') ||
    is('suites') ||
    is('tests') ||
    is('data-tables') ||
    is('pages') ||
    is('step-groups') ||
    is('import');
  const execution =
    is('runs') || is('suite-runs') || is('schedules') || is('reports') || is('metrics');
  const config = is('environments') || is('settings');
  // The menu has four items, so the parts of testing are tabs: Tests, Suites, Groups, Pages, Data tables.
  const isApiProject = project.data?.kind === 'API';
  const tabs = library
    ? [
        tab('suites', 'tab.suites', 'teal', 'suites'),
        ...(isApiProject
          ? [tab('api', 'tab.apiTests', 'teal', 'api')]
          : [
              {
                href: base,
                label: t('tab.tests'),
                tone: 'teal' as const,
                icon: 'tests' as const,
                active: path === base || is('tests'),
              },
            ]),
        ...(isApiProject
          ? []
          : [
              tab('step-groups', 'tab.groups', 'teal', 'groups'),
              tab('pages', 'tab.pages', 'teal', 'pages'),
            ]),
        tab('data-tables', 'tab.dataTables', 'teal', 'data-tables'),
      ]
    : execution
      ? [
          tab('runs', 'exec.tab', 'gold', 'runs', is('runs') || is('suite-runs')),
          tab('schedules', 'sched.tab', 'gold', 'schedules'),
          tab('reports', 'tab.reports', 'gold', 'reports'),
          tab('metrics', 'tab.metrics', 'gold', 'metrics'),
        ]
      : config
        ? [
            tab('environments', 'tab.environments', 'indigo', 'environments'),
            tab('settings', 'tab.settings', 'indigo', 'settings'),
          ]
        : [];
  // An API project has no list of browser tests to start from: its home is the API workspace.
  const toApi = project.data?.kind === 'API' && path === base;
  useEffect(() => {
    if (toApi) router.replace(`${base}/api`);
  }, [toApi, router, base]);
  if (toApi) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  if (project.isError) return <ErrorNote>{t('lib.projectMissing')}</ErrorNote>;
  if (!project.data) return <LoadingSkeleton label={t('common.loading')} rows={2} />;
  return (
    <div className="space-y-4">
      <PageHeader
        title={project.data.name}
        description={project.data.description ?? undefined}
        crumbs={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.projects'), href: '/projects' },
          { label: project.data.name },
        ]}
        actions={
          <>
            {project.data.kind === 'API' && (
              <StatusBadge tone="info">{t('projects.badge.api')}</StatusBadge>
            )}
            {project.data.archived && (
              <StatusBadge tone="neutral">{t('projects.archivedBadge')}</StatusBadge>
            )}
            {!config && (
              <Link href={`${base}/settings`} className={buttonClass('secondary')}>
                {t('tab.settings')}
              </Link>
            )}
          </>
        }
      />
      {project.data.archived && <p className="text-sm text-muted">{t('projects.archivedNote')}</p>}
      {tabs.length > 0 && <FolderTabs tabs={tabs} label="Project" />}
      {children}
    </div>
  );
}
