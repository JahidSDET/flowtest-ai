'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { Card, buttonClass } from '@/components/form';
import { ClaudeLogo, CodexLogo } from '@/components/ai-logos';
import { useSetupProgress, type Totals } from '@/components/get-started-checklist';
import { t } from '@/lib/i18n';

/** The Get started page in short: the same three steps and names, a tick on each finished one, one button to the full page. */
const OPEN_KEY = 'flowtest.cwcOpen';

export function CreateWithClaude({ totals }: { totals: Totals }) {
  const { steps } = useSetupProgress(totals);
  const done = (id: number) => steps.find((x) => x.id === id)?.done ?? false;
  // Same three steps as the Get started page; step 3 there counts as done once a test has passed.
  const list = [
    { n: 1, done: done(1), title: t('gs.s1.title') },
    { n: 2, done: done(2), title: t('gs.s3.title') },
    { n: 3, done: done(3) && done(4), title: t('gs.s4.title') },
  ];
  // Closed by default so the rest of the page stays near the top; the choice is remembered in this browser.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(localStorage.getItem(OPEN_KEY) === '1'), []);
  const toggle = () => {
    localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    setOpen(!open);
  };
  const Chevron = open ? ChevronUp : ChevronDown;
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
          className={buttonClass('secondary', '!min-h-8 !px-3 !py-1 !text-xs')}
        >
          {open ? t('cwc.hide') : t('cwc.show')}
          <Chevron aria-hidden className="size-4" />
        </button>
      </div>
      {open && (
        <>
          <p className="mt-1 text-sm text-muted">{t('cwc.intro')}</p>
          <ol className="mt-3 space-y-2 text-sm">
            {list.map((x) => (
              <li key={x.n} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-contrast"
                >
                  {x.n}
                </span>
                {x.title}
                {x.done && (
                  <span className="flex items-center gap-1 text-xs text-ok">
                    <CheckCircle2 aria-hidden className="size-4" /> {t('gs.done')}
                  </span>
                )}
              </li>
            ))}
          </ol>
          <Link href="/get-started" className={buttonClass('primary', 'mt-3')}>
            {t('gs.dash.open')}
          </Link>
        </>
      )}
    </Card>
  );
}
