'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FolderKanban } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { LoadingSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { PICKER_TARGETS } from '@/lib/nav';

/** Some areas live inside a project. This page asks which project, then opens that area. One project goes straight there. */
export default function ProjectPicker() {
  const { section } = useParams<{ section: string }>();
  const router = useRouter();
  const target = PICKER_TARGETS[section];
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: async () => (await api.GET('/api/v1/dashboard')).data,
  });
  const projects = q.data?.projects ?? [];
  useEffect(() => {
    if (target && projects.length === 1)
      router.replace(`/projects/${projects[0]!.id}${target.path}`);
  }, [target, projects, router]);

  if (!target) return <EmptyState title={t('picker.unknown')} />;
  const name = t(target.title);
  return (
    <>
      <PageHeader
        title={t('picker.title')}
        description={t('picker.description', { section: name })}
        crumbs={[{ label: t('nav.dashboard'), href: '/' }, { label: name }]}
      />
      {!q.data && <LoadingSkeleton label={t('common.loading')} />}
      {q.data && projects.length === 0 && (
        <EmptyState icon={<FolderKanban aria-hidden className="size-5" />} title={t('picker.none')}>
          {t('picker.noneHint')}
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {projects.map((p) => (
          <li key={p.id}>
            <Link
              href={`/projects/${p.id}${target.path}`}
              className="block h-full rounded-card border border-border bg-surface p-4 shadow-card hover:shadow-pop"
            >
              <span className="block break-words font-medium">{p.name}</span>
              {p.description && (
                <span className="mt-1 line-clamp-2 block text-sm text-muted">{p.description}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
