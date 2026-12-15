'use client';
import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { t } from '@/lib/i18n';
import { authPost } from '@/lib/session';

function Reset() {
  const params = useSearchParams();
  const token = params.get('token');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = await authPost('reset-password', { token, newPassword: password });
    if (res.ok) setDone(true);
    else setError(res.message ?? t('reset.invalid'));
  }
  if (!token || params.get('error'))
    return (
      <Card>
        <ErrorNote>{t('reset.invalid')}</ErrorNote>
      </Card>
    );
  if (done) {
    return (
      <Card>
        <p className="mb-3 text-sm">{t('reset.done')}</p>
        <Link href="/sign-in" className="text-sm font-medium text-primary underline">
          {t('signin.submit')}
        </Link>
      </Card>
    );
  }
  return (
    <Card>
      <h1 className="mb-4 text-xl font-semibold">{t('reset.title')}</h1>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label={t('common.password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={10}
          autoComplete="new-password"
          hint={t('password.hint')}
        />
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" className="w-full">
          {t('reset.submit')}
        </Button>
      </form>
    </Card>
  );
}
export default function Page() {
  return (
    <Suspense>
      <Reset />
    </Suspense>
  );
}
