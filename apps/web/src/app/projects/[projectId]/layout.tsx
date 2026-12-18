'use client';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorNote } from '@/components/form';
import { API_TESTING_ENABLED } from '@/lib/features';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const projectId = useProjectId();
  const path = usePathname();
  const project = useProject(projectId);
  const router = useRouter();
  const base = `/projects/${projectId}`;
  const is = (sub: string) => path.startsWith(`${base}/${sub}`);
  const tab = (sub: string, label: Parameters<typeof t>[0], active = is(sub)) => ({
    href: `${base}/${sub}`,
    label: t(label),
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
  const execution = is('runs') || is('suite-runs') || is('schedules') || is('reports');
  const config = is('environments') || is('settings') || is('git');
  // The menu has four items, so the parts of testing are tabs: Tests, Suites, Groups, Pages, Data tables.
  const isApiProject = project.data?.kind === 'API';
  const tabs = library
    ? [
        ...(isApiProject
          ? []
          : [{ href: base, label: t('tab.tests'), active: path === base || is('tests') }]),
        tab('suites', 'tab.suites'),
        ...(isApiProject ? [] : [tab('step-groups', 'tab.groups'), tab('pages', 'tab.pages')]),
        tab('data-tables', 'tab.dataTables'),
      ]
    : execution
      ? [
          tab('runs', 'exec.tab', is('runs') || is('suite-runs')),
          tab('schedules', 'sched.tab'),
          tab('reports', 'tab.reports'),
        ]
      : config
        ? [
            tab('environments', 'tab.environments'),
            tab('git', 'tab.git'),
            tab('settings', 'tab.settings'),
          ]
        : [];
  // An API project has no list of browser tests to start from: its home is the API workspace.
  const toApi = API_TESTING_ENABLED && project.data?.kind === 'API' && path === base;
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
            {API_TESTING_ENABLED && project.data.kind === 'API' && (
              <StatusBadge tone="info">{t('projects.badge.api')}</StatusBadge>
            )}
            {project.data.archived && (
              <StatusBadge tone="neutral">{t('projects.archivedBadge')}</StatusBadge>
            )}
            {!config && (
              <Link
                href={`${base}/settings`}
                className="inline-flex min-h-10 items-center rounded-control border border-border bg-surface px-3 text-sm font-medium hover:bg-soft"
              >
                {t('tab.settings')}
              </Link>
            )}
          </>
        }
      />
      {project.data.archived && <p className="text-sm text-muted">{t('projects.archivedNote')}</p>}
      {tabs.length > 0 && (
        <nav
          aria-label="Project"
          className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0"
        >
          {tabs.map((x) => (
            <Link
              key={x.href}
              href={x.href}
              aria-current={x.active ? 'page' : undefined}
              className={`-mb-px flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm ${x.active ? 'border-primary font-medium' : 'border-transparent text-muted hover:text-text'}`}
            >
              {x.label}
            </Link>
          ))}
        </nav>
      )}
      {children}
    </div>
  );
}
