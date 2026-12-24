'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { t } from '@/lib/i18n';
import { authPost, useMe, useSetupStatus } from '@/lib/session';
import { safeNext } from '@/lib/safe-next';

/** After signing in, go back where the person came from (for example an app's consent screen). */
const nextPath = () => safeNext(new URLSearchParams(window.location.search).get('next'));

export default function SignInPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const setup = useSetupStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (me.data) router.replace(nextPath());
    else if (setup.data && !setup.data.setupComplete) router.replace('/setup');
  }, [me.data, setup.data, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const res = await authPost('sign-in/email', { email, password, rememberMe });
    if (!res.ok) {
      setError(t('signin.failed'));
      setBusy(false);
      return;
    }
    await qc.invalidateQueries();
    router.replace(nextPath());
  }
  return (
    <Card>
      <h1 className="mb-4 text-xl font-semibold">{t('signin.title')}</h1>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label={t('common.email')}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="username"
        />
        <Field
          label={t('common.password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
          />
          {t('signin.remember')}
        </label>
        <p className="-mt-2 text-xs text-muted">{t('signin.rememberHelp')}</p>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" disabled={busy} className="w-full">
          {t('signin.submit')}
        </Button>
        <p className="text-xs text-muted">{t('signin.forgot')}</p>
      </form>
      <p className="mt-4 text-xs text-muted">
        <Link className="underline" href="/legal">
          {t('legal.link')}
        </Link>
      </p>
    </Card>
  );
}
