'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { t } from '@/lib/i18n';

/** The audit log now lives in Admin. Old links and bookmarks land there. */
export default function Page() {
  const router = useRouter();
  useEffect(() => router.replace('/admin#audit'), [router]);
  return <p className="text-muted">{t('common.loading')}</p>;
}
