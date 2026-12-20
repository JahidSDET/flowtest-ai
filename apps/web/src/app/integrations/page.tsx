'use client';
import { GitBranch, Mail, MessageSquare, Sparkles } from 'lucide-react';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { FolderCard } from '@/components/folder-card';
import { t } from '@/lib/i18n';

export default function Page() {
  return (
    <div className="max-w-5xl space-y-4">
      <Breadcrumbs
        items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.integrations') }]}
      />
      <h1 className="text-2xl font-semibold">{t('int.title')}</h1>
      <p className="text-sm text-muted">{t('int.hubHelp')}</p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <FolderCard
          href="/integrations/slack"
          icon={MessageSquare}
          title={t('int.slack.title')}
          help={t('int.slack.help')}
        />
        <FolderCard
          href="/integrations/email"
          icon={Mail}
          title={t('int.email.title')}
          help={t('int.email.help')}
        />
        <FolderCard
          href="/integrations/git"
          icon={GitBranch}
          title={t('int.git.title')}
          help={t('int.git.help')}
        />
        <FolderCard
          href="/integrations/claude"
          icon={Sparkles}
          title={t('int.claude.title')}
          help={t('int.claude.help')}
        />
      </ul>
    </div>
  );
}
