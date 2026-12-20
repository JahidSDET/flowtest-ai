'use client';
import { useParams } from 'next/navigation';
import { can } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ApiTokens } from '@/components/api-tokens';
import { ConnectToClaude } from '@/components/connect-claude';
import { ConnectedApps } from '@/components/connected-apps';
import { Card } from '@/components/form';
import { GitPanel } from '@/components/integrations/git-panel';
import { CiSection, NotificationsPanel } from '@/components/integrations/notifications-panel';
import { ProjectScope } from '@/components/integrations/project-scope';
import { EmptyState } from '@/components/ui/empty-state';
import { t, type MessageKey } from '@/lib/i18n';
import { useProjectId } from '@/lib/library';
import { useMe } from '@/lib/session';

const TITLES: Record<string, MessageKey> = {
  slack: 'int.slack.title',
  email: 'int.email.title',
  git: 'int.git.title',
  claude: 'int.claude.title',
};

function Pipelines() {
  return <CiSection projectId={useProjectId()} />;
}

function ClaudePanel() {
  const me = useMe().data;
  if (!me?.organization || me.role === null) return null;
  const isAdmin = can(me.role, 'audit.view');
  return (
    <div className="max-w-3xl space-y-4">
      {isAdmin ? (
        <>
          <ConnectToClaude orgId={me.organization.id} />
          <ApiTokens orgId={me.organization.id} />
        </>
      ) : (
        <Card>
          <ConnectedApps canManageOthers={false} />
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  const { kind } = useParams<{ kind: string }>();
  const title = TITLES[kind];
  if (!title) return <EmptyState title={t('int.unknown')} />;
  return (
    <div className="space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.integrations'), href: '/integrations' },
          { label: t(title) },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t(title)}</h1>
      {kind === 'claude' && <ClaudePanel />}
      {kind === 'slack' && (
        <ProjectScope>
          <NotificationsPanel channelKind="WEBHOOK" />
        </ProjectScope>
      )}
      {kind === 'email' && (
        <ProjectScope>
          <NotificationsPanel channelKind="EMAIL" />
        </ProjectScope>
      )}
      {kind === 'git' && (
        <ProjectScope>
          <div className="space-y-6">
            <GitPanel />
            <Pipelines />
          </div>
        </ProjectScope>
      )}
    </div>
  );
}
