'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { authPost, errorMessage, useSetupStatus } from '@/lib/session';

export default function SetupPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const status = useSetupStatus();
  const [form, setForm] = useState({
    adminName: '',
    adminEmail: '',
    adminPassword: '',
    organizationName: '',
    createSampleProject: true,
  });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status.data?.setupComplete) router.replace('/sign-in');
  }, [status.data, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const res = await api.POST('/api/v1/setup', { body: form });
    if (res.error) {
      setError(errorMessage(res.error));
      setBusy(false);
      return;
    }
    const signedIn = await authPost('sign-in/email', {
      email: form.adminEmail,
      password: form.adminPassword,
    });
    await qc.invalidateQueries();
    router.replace(signedIn.ok ? '/' : '/sign-in');
  }
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });

  return (
    <Card>
      <h1 className="mb-1 text-xl font-semibold">{t('setup.title')}</h1>
      <p className="mb-4 text-sm text-muted">{t('setup.intro')}</p>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label={t('setup.adminName')}
          value={form.adminName}
          onChange={set('adminName')}
          required
          autoComplete="name"
        />
        <Field
          label={t('setup.adminEmail')}
          type="email"
          value={form.adminEmail}
          onChange={set('adminEmail')}
          required
          autoComplete="email"
        />
        <Field
          label={t('common.password')}
          type="password"
          value={form.adminPassword}
          onChange={set('adminPassword')}
          required
          minLength={10}
          autoComplete="new-password"
          hint={t('password.hint')}
        />
        <Field
          label={t('setup.orgName')}
          value={form.organizationName}
          onChange={set('organizationName')}
          required
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.createSampleProject}
            onChange={(e) => setForm({ ...form, createSampleProject: e.target.checked })}
          />
          {t('setup.sample')}
        </label>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" disabled={busy} className="w-full">
          {t('setup.submit')}
        </Button>
      </form>
    </Card>
  );
}
