'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { t } from '@/lib/i18n';
import { useCan } from '@/lib/session';

/** Members now lives in Admin for owners and admins, and stays a read-only list in Settings for everyone else. */
export default function Page() {
  const router = useRouter();
  const admin = useCan('org.settings');
  useEffect(
    () => router.replace(admin ? '/admin#members' : '/settings#sec-members'),
    [router, admin],
  );
  return <p className="text-muted">{t('common.loading')}</p>;
}
