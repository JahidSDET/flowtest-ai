'use client';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { authPost, errorMessage } from '@/lib/session';

type Lookup = {
  organizationName: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'QA_ENGINEER' | 'VIEWER';
};

function AcceptInvite() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const qc = useQueryClient();
  const [invite, setInvite] = useState<Lookup | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api
      .GET('/api/v1/invitations/lookup', { params: { query: { token } } })
      .then((r) => setInvite(r.data ?? null));
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!invite) return;
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/invitations/accept', { body: { token, name, password } });
    if (res.error) {
      setError(errorMessage(res.error));
      setBusy(false);
      return;
    }
    const signedIn = await authPost('sign-in/email', { email: invite.email, password });
    await qc.invalidateQueries();
    router.replace(signedIn.ok ? '/' : '/sign-in');
  }

  if (invite === undefined) return <p className="text-muted">{t('common.loading')}</p>;
  if (invite === null)
    return (
      <Card>
        <ErrorNote>{t('invite.invalid')}</ErrorNote>
      </Card>
    );
  return (
    <Card>
      <h1 className="mb-1 text-xl font-semibold">{t('invite.title')}</h1>
      <p className="mb-4 text-sm text-muted">
        {t('invite.intro', { org: invite.organizationName, role: t(`role.${invite.role}`) })}
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('common.email')} value={invite.email} readOnly />
        <Field
          label={t('common.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          autoComplete="name"
        />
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
        <Button type="submit" disabled={busy} className="w-full">
          {t('invite.submit')}
        </Button>
      </form>
    </Card>
  );
}
export default function Page() {
  return (
    <Suspense>
      <AcceptInvite />
    </Suspense>
  );
}
