'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/page-header';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorNote } from '@/components/form';
import { t } from '@/lib/i18n';
import { useProject, useProjectId } from '@/lib/library';

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const projectId = useProjectId();
  const path = usePathname();
  const project = useProject(projectId);
  const base = `/projects/${projectId}`;
  const tabs = [
    {
      href: base,
      label: t('tab.tests'),
      active: path === base || path.startsWith(`${base}/tests`),
    },
    {
      href: `${base}/suites`,
      label: t('suites.tab'),
      active: path.startsWith(`${base}/suites`),
    },
    {
      href: `${base}/record`,
      label: t('rec.tab'),
      active: path.startsWith(`${base}/record`),
    },
    {
      href: `${base}/runs`,
      label: t('runs.history'),
      active: path.startsWith(`${base}/runs`) || path.startsWith(`${base}/suite-runs`),
    },
    {
      href: `${base}/reports`,
      label: t('reports.tab'),
      active: path.startsWith(`${base}/reports`),
    },
    {
      href: `${base}/schedules`,
      label: t('sched.tab'),
      active: path.startsWith(`${base}/schedules`),
    },
    {
      href: `${base}/integrations`,
      label: t('int.tab'),
      active: path.startsWith(`${base}/integrations`),
    },
    {
      href: `${base}/step-groups`,
      label: t('tab.stepGroups'),
      active: path.startsWith(`${base}/step-groups`),
    },
    {
      href: `${base}/data-tables`,
      label: t('tab.dataTables'),
      active: path.startsWith(`${base}/data-tables`),
    },
    {
      href: `${base}/environments`,
      label: t('tab.environments'),
      active: path.startsWith(`${base}/environments`),
    },
    {
      href: `${base}/settings`,
      label: t('tab.settings'),
      active: path.startsWith(`${base}/settings`),
    },
  ];
  if (project.isError) return <ErrorNote>{t('lib.projectMissing')}</ErrorNote>;
  if (!project.data) return <p className="text-muted">{t('common.loading')}</p>;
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
          project.data.archived && (
            <StatusBadge tone="neutral">{t('projects.archivedBadge')}</StatusBadge>
          )
        }
      />
      {project.data.archived && <p className="text-sm text-muted">{t('projects.archivedNote')}</p>}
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
      {children}
    </div>
  );
}
