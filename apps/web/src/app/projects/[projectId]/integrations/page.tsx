'use client';
import { useQuery } from '@tanstack/react-query';
import { GitBranch, Mail, MessageSquare, Sparkles } from 'lucide-react';
import { FolderCard } from '@/components/folder-card';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';

/** The four ways FlowTest talks to other tools. Each card opens its own page. */
export default function Page() {
  const projectId = useProjectId();
  const base = `/projects/${projectId}/integrations`;
  const channels = useQuery({
    queryKey: ['channels', projectId],
    queryFn: async () =>
      (
        await api.GET('/api/v1/projects/{projectId}/notification-channels', {
          params: { path: { projectId } },
        })
      ).data,
  });
  const items = channels.data?.items;
  const count = (kind: 'WEBHOOK' | 'EMAIL') => {
    const n = items?.filter((c) => c.kind === kind).length;
    return n === undefined ? '' : t('int.hubCount', { n: String(n) });
  };
  return (
    <div className="max-w-5xl space-y-4">
      <p className="text-sm text-muted">{t('int.hubIntro')}</p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <FolderCard
          href={`${base}/slack`}
          icon={MessageSquare}
          title={t('int.slackTitle')}
          help={t('int.slackHelp')}
          meta={count('WEBHOOK')}
        />
        <FolderCard
          href={`${base}/email`}
          icon={Mail}
          title={t('int.emailTitle')}
          help={t('int.emailHelp')}
          meta={count('EMAIL')}
        />
        <FolderCard
          href={`${base}/git`}
          icon={GitBranch}
          title={t('int.gitTitle')}
          help={t('int.gitHelp')}
        />
        <FolderCard
          href={`${base}/claude`}
          icon={Sparkles}
          title={t('int.claudeTitle')}
          help={t('int.claudeHelp')}
        />
      </ul>
    </div>
  );
}
