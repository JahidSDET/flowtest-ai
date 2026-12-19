'use client';
import { useEffect, useState } from 'react';
import { Card } from '@/components/form';
import { t } from '@/lib/i18n';

const STACK = [
  'Next.js and React',
  'NestJS',
  'PostgreSQL with Prisma',
  'Playwright',
  'Better Auth',
  'Zod and OpenAPI',
  'Tailwind CSS',
  'Docker',
];

/** What FlowTest is, which version is running, what it is built with, and who built it. */
export function AboutCard() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    // Same source as the sidebar line: the public health endpoint.
    fetch('/api/v1/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { version?: string } | null) => setVersion(h?.version ?? null))
      .catch(() => setVersion(null));
  }, []);
  return (
    <Card>
      <h2 className="mb-1 font-medium">{t('about.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('about.intro')}</p>
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="font-medium">{t('about.version')}</dt>
          <dd className="text-muted">{version ?? '—'}</dd>
        </div>
        <div>
          <dt className="font-medium">{t('about.stack')}</dt>
          <dd className="text-muted">{STACK.join(', ')}</dd>
        </div>
        <div className="rounded-lg border border-accent/30 bg-accent/10 p-3">
          <dt className="font-medium">{t('about.developer')}</dt>
          <dd className="mt-1 space-y-1">
            <div>Jahid</div>
            <div>
              <a className="underline" href="mailto:jislam.tester@gmail.com">
                jislam.tester@gmail.com
              </a>
            </div>
            <div>
              <a
                className="underline"
                href="https://www.linkedin.com/in/jahid-sdet/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('about.linkedin')}
              </a>
            </div>
          </dd>
        </div>
      </dl>
    </Card>
  );
}
