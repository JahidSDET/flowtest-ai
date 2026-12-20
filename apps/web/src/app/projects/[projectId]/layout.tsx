'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { FolderTabs } from '@/components/ui/folder-tabs';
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
  const integrations = is('integrations');
  const config = is('environments') || is('settings') || is('git');
  // The menu has four items, so the parts of testing are tabs: Tests, Suites, Groups, Pages, Data tables.
  const isApiProject = project.data?.kind === 'API';
  const tabs = library
    ? [
        tab('suites', 'tab.suites', '#288a7a'),
        ...(isApiProject
          ? [tab('api', 'tab.apiTests', '#7c5cd6')]
          : [
              {
                href: base,
                label: t('tab.tests'),
                color: '#b66435',
                active: path === base || is('tests'),
              },
            ]),
        ...(isApiProject
          ? []
          : [tab('step-groups', 'tab.groups', '#945fdd'), tab('pages', 'tab.pages', '#c2548f')]),
        tab('data-tables', 'tab.dataTables', '#16869c'),
      ]
    : execution
      ? [
          tab('runs', 'exec.tab', '#288a49', is('runs') || is('suite-runs')),
          tab('schedules', 'sched.tab', '#3f76e4'),
          tab('reports', 'tab.reports', '#6c6cea'),
          tab('metrics', 'tab.metrics', '#c2548f'),
        ]
      : config
        ? [
            tab('environments', 'tab.environments', '#288a7a'),
            tab('git', 'tab.git', '#b66435'),
            tab('settings', 'tab.settings', '#3580b6'),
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
        title={integrations ? t('nav.integrations') : project.data.name}
        description={
          integrations
            ? t('int.forProject', { project: project.data.name })
            : (project.data.description ?? undefined)
        }
        crumbs={[
          { label: t('nav.dashboard'), href: '/' },
          ...(integrations
            ? [{ label: t('nav.integrations') }]
            : [{ label: t('nav.projects'), href: '/projects' }, { label: project.data.name }]),
        ]}
        actions={
          <>
            {project.data.kind === 'API' && (
              <StatusBadge tone="info">{t('projects.badge.api')}</StatusBadge>
            )}
            {project.data.archived && (
              <StatusBadge tone="neutral">{t('projects.archivedBadge')}</StatusBadge>
            )}
            {!config && !integrations && (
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
