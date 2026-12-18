'use client';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { Card } from '@/components/form';
import { Command } from '@/components/connect-claude';
import { t } from '@/lib/i18n';

/** The shortest path to a first test: connect Claude, paste a message. Shown on the dashboard and on empty projects. */
export function CreateWithClaude() {
  // The browser only talks to its own origin, so this is the address Claude should use too.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <Card className="border-primary/40 bg-soft">
      <h2 className="flex items-center gap-2 font-medium">
        <Sparkles aria-hidden className="size-4 text-primary" /> {t('cwc.title')}
      </h2>
      <p className="mt-1 text-sm text-muted">{t('cwc.intro')}</p>
      <ol className="mt-3 space-y-3 text-sm">
        <li>
          <p className="mb-1">1. {t('cwc.step1')}</p>
          <Command text={`${origin}/api/v1/mcp`} />
        </li>
        <li>2. {t('cwc.step2')}</li>
        <li>
          <p className="mb-1">3. {t('cwc.step3')}</p>
          <Command text={t('cwc.prompt')} />
        </li>
      </ol>
      <Link href="/settings#sec-claude" className="mt-3 inline-block text-xs underline">
        {t('cwc.more')}
      </Link>
    </Card>
  );
}
