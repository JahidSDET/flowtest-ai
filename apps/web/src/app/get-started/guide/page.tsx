'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Command } from '@/components/connect-claude';
import { Card, buttonClass } from '@/components/form';
import { PageHeader } from '@/components/ui/page-header';
import { t, type MessageKey } from '@/lib/i18n';
import { useMe } from '@/lib/session';

const FLOW: MessageKey[] = [
  'guide.flow.1',
  'guide.flow.2',
  'guide.flow.3',
  'guide.flow.4',
  'guide.flow.5',
];
const PROMPTS: MessageKey[] = [
  'guide.say.create',
  'guide.say.several',
  'guide.say.fix',
  'guide.say.tag',
];
const TIPS: MessageKey[] = ['guide.tips.1', 'guide.tips.2', 'guide.tips.3'];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <div className="space-y-3 text-sm">
        <h2 className="text-base font-medium">{title}</h2>
        {children}
      </div>
    </Card>
  );
}

export default function ClaudeGuidePage() {
  const me = useMe().data;
  if (!me) return null;
  return (
    <>
      <PageHeader
        title={t('guide.title')}
        description={t('guide.subtitle')}
        crumbs={[{ label: t('nav.getStarted'), href: '/get-started' }, { label: t('guide.title') }]}
      />
      <div className="space-y-4">
        <Section title={t('guide.flow.title')}>
          <ol className="list-decimal space-y-1.5 pl-5">
            {FLOW.map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ol>
        </Section>
        <Section title={t('guide.say.title')}>
          <p>{t('guide.say.body')}</p>
          <div className="space-y-2">
            {PROMPTS.map((k) => (
              <Command key={k} inline text={t(k)} />
            ))}
          </div>
          <p>
            <Link href="/prompts" className="underline">
              {t('guide.say.templates')}
            </Link>
          </p>
        </Section>
        <Section title={t('guide.login.title')}>
          <p>{t('guide.login.body')}</p>
        </Section>
        <Section title={t('guide.random.title')}>
          <p>{t('guide.random.body')}</p>
          <Command inline text={t('guide.random.tokens')} />
          <p>{t('guide.random.same')}</p>
        </Section>
        <Section title={t('guide.reuse.title')}>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>{t('guide.reuse.pages')}</li>
            <li>{t('guide.reuse.groups')}</li>
            <li>{t('guide.reuse.tables')}</li>
          </ul>
          <Command inline text={t('guide.reuse.ask')} />
        </Section>
        <Section title={t('guide.tips.title')}>
          <ul className="list-disc space-y-1.5 pl-5">
            {TIPS.map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ul>
        </Section>
        <Link href="/get-started" className={buttonClass('secondary')}>
          {t('guide.back')}
        </Link>
      </div>
    </>
  );
}
