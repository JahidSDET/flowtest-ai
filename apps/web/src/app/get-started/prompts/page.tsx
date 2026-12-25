'use client';
import { ClaudeLogo, CodexLogo } from '@/components/ai-logos';
import { GetStartedTabs } from '@/components/get-started-tabs';
import { PromptTemplates } from '@/components/prompt-templates';
import { PageHeader } from '@/components/ui/page-header';
import { t } from '@/lib/i18n';

export default function PromptTemplatesPage() {
  return (
    <>
      <PageHeader
        title={t('pt.title')}
        icon={
          <>
            <CodexLogo className="size-[1.1em]" />
            <ClaudeLogo className="size-[1.1em]" />
          </>
        }
      />
      <div className="space-y-4">
        <GetStartedTabs />
        <PromptTemplates />
      </div>
    </>
  );
}
