'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { FolderTabs } from '@/components/ui/folder-tabs';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorNote, buttonClass } from '@/components/form';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';
import { navColor } from '@/lib/nav';

// Tabs take the color of their section's icon in the menu.
const LIBRARY = navColor('nav.tests');
const EXECUTION = navColor('nav.runs');
const CONFIG = navColor('nav.settings');

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const projectId = useProjectId();
  const path = usePathname();
  const project = useProject(projectId);
  const router = useRouter();
  const base = `/projects/${projectId}`;
  const is = (sub: string) => path.startsWith(`${base}/${sub}`);
  const tab = (sub: string, label: Parameters<typeof t>[0], color: string, active = is(sub)) => ({
    href: `${base}/${sub}`,
    label: t(label),
    color,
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
        tab('suites', 'tab.suites', LIBRARY),
        ...(isApiProject
          ? [tab('api', 'tab.apiTests', LIBRARY)]
          : [
              {
                href: base,
                label: t('tab.tests'),
                color: LIBRARY,
                active: path === base || is('tests'),
              },
            ]),
        ...(isApiProject
          ? []
          : [tab('step-groups', 'tab.groups', LIBRARY), tab('pages', 'tab.pages', LIBRARY)]),
        tab('data-tables', 'tab.dataTables', LIBRARY),
      ]
    : execution
      ? [
          tab('runs', 'exec.tab', EXECUTION, is('runs') || is('suite-runs')),
          tab('schedules', 'sched.tab', EXECUTION),
          tab('reports', 'tab.reports', EXECUTION),
          tab('metrics', 'tab.metrics', EXECUTION),
        ]
      : config
        ? [tab('environments', 'tab.environments', CONFIG), tab('settings', 'tab.settings', CONFIG)]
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
    <div className="space-y-4" style={{ '--ft-section': tabs[0]?.color } as CSSProperties}>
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
