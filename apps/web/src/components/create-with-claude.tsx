'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Card } from '@/components/form';
import { ClaudeLogo, CodexLogo } from '@/components/ai-logos';
import { Command } from '@/components/connect-claude';
import { t } from '@/lib/i18n';

/** The shortest path to a first test: connect Claude, paste a message. Shown on the dashboard and on empty projects. */
const OPEN_KEY = 'flowtest.cwcOpen';

export function CreateWithClaude() {
  // Closed by default so the rest of the page stays near the top; the choice is remembered in this browser.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(localStorage.getItem(OPEN_KEY) === '1'), []);
  const toggle = () => {
    localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    setOpen(!open);
  };
  const Chevron = open ? ChevronUp : ChevronDown;
  // The browser only talks to its own origin, so this is the address Claude should use too.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <Card className="border-primary/40 bg-soft">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-medium">
          <span className="flex items-center gap-1">
            <CodexLogo className="size-[1.1em]" />
            <ClaudeLogo className="size-[1.1em]" />
          </span>
          {t('cwc.title')}
        </h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-3 text-xs font-medium hover:bg-soft"
        >
          {open ? t('cwc.hide') : t('cwc.show')}
          <Chevron aria-hidden className="size-4" />
        </button>
      </div>
      {open && (
        <>
          <p className="mt-1 text-sm text-muted">{t('cwc.intro')}</p>
          <ol className="mt-3 space-y-3 text-sm">
            <li>
              <p className="mb-1">1. {t('cwc.step1')}</p>
              <Command inline text={`${origin}/api/v1/mcp`} />
            </li>
            <li>2. {t('cwc.step2')}</li>
            <li>
              <p className="mb-1">3. {t('cwc.step3')}</p>
              <Command inline text={t('cwc.prompt')} />
            </li>
          </ol>
          <Link href="/settings#sec-claude" className="mt-3 inline-block text-xs underline">
            {t('cwc.more')}
          </Link>
        </>
      )}
    </Card>
  );
}
