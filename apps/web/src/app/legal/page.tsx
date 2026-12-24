import Link from 'next/link';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { LEGAL, LEGAL_SECTIONS } from '@/lib/legal';
import { t, type MessageKey } from '@/lib/i18n';

/** Public page: privacy notice and terms. Needs no sign-in, so people can read it before they have an account. */
export default function LegalPage() {
  const vars = { operator: LEGAL.operatorName, email: LEGAL.contactEmail };
  const text = (key: string) => t(key as MessageKey, vars);
  return (
    <div className="min-h-dvh bg-sidebar p-4">
      <main className="mx-auto w-full max-w-3xl space-y-6 rounded-panel bg-background p-6 shadow-pop sm:p-10">
        <div className="flex items-center gap-2">
          <Logo className="w-36" />
          <span className="ml-auto">
            <ThemeToggle />
          </span>
        </div>
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold">{t('legal.title')}</h1>
          <p className="text-sm text-muted">{t('legal.updated', { date: LEGAL.lastUpdated })}</p>
          <p className="text-sm text-muted">{t('legal.draft')}</p>
        </header>
        {LEGAL_SECTIONS.map((s) => (
          <section key={s.title} className="space-y-2">
            <h2 className="text-lg font-medium">{text(s.title)}</h2>
            {s.body.map((k) => (
              <p key={k} className="text-sm leading-relaxed">
                {text(k)}
              </p>
            ))}
            {s.list && (
              <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
                {s.list.map((k) => (
                  <li key={k}>{text(k)}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <p className="text-sm">{t('legal.contact', { email: LEGAL.contactEmail })}</p>
        <Link className="text-sm underline" href="/">
          {t('legal.back')}
        </Link>
      </main>
    </div>
  );
}
