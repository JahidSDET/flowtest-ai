'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Breadcrumbs } from '@/components/breadcrumbs';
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
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.projects'), href: '/projects' },
          { label: project.data.name },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{project.data.name}</h1>
        {project.data.archived && (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs">
            {t('projects.archivedBadge')}
          </span>
        )}
      </div>
      {project.data.archived && <p className="text-sm text-muted">{t('projects.archivedNote')}</p>}
      <nav aria-label="Project" className="flex gap-1 border-b border-border">
        {tabs.map((x) => (
          <Link
            key={x.href}
            href={x.href}
            aria-current={x.active ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${x.active ? 'border-primary font-medium' : 'border-transparent text-muted hover:text-foreground'}`}
          >
            {x.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
