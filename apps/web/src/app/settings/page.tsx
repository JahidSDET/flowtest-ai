'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { ApiTokens } from '@/components/api-tokens';
import { RunHealth } from '@/components/run-health';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useMe } from '@/lib/session';

export default function Page() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [orgName, setOrgName] = useState<string>();
  const [name, setName] = useState<string>();
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  if (!me) return null;
  const canEditOrg = me.role !== null && can(me.role, 'org.settings');

  async function saveOrg(e: FormEvent) {
    e.preventDefault();
    if (!me?.organization) return;
    setError(undefined);
    const res = await api.PATCH('/api/v1/organizations/{orgId}', {
      params: { path: { orgId: me.organization.id } },
      body: { name: orgName },
    });
    if (res.error) return setError(errorMessage(res.error));
    setNote(t('settings.saved'));
    await qc.invalidateQueries({ queryKey: ['me'] });
  }
  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const res = await api.PATCH('/api/v1/me', { body: { name: name ?? me?.user.name ?? '' } });
    if (res.error) return setError(errorMessage(res.error));
    setNote(t('settings.saved'));
    await qc.invalidateQueries({ queryKey: ['me'] });
  }
  return (
    <div className="max-w-xl space-y-4">
      <Breadcrumbs
        items={[{ label: t('nav.dashboard'), href: '/' }, { label: t('nav.settings') }]}
      />
      <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>
      <ErrorNote>{error}</ErrorNote>
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      {me.organization && me.role !== null && can(me.role, 'audit.view') && (
        <>
          <RunHealth orgId={me.organization.id} />
          <ApiTokens orgId={me.organization.id} />
        </>
      )}
      <Card>
        <h2 className="mb-3 font-medium">{t('settings.profile')}</h2>
        <form onSubmit={saveProfile} className="space-y-3">
          <Field
            label={t('common.name')}
            value={name ?? me.user.name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Field label={t('common.email')} value={me.user.email} readOnly />
          <Button type="submit">{t('common.save')}</Button>
        </form>
      </Card>
      {me.organization && (
        <Card>
          <h2 className="mb-3 font-medium">{t('settings.org')}</h2>
          <form onSubmit={saveOrg} className="space-y-3">
            <Field
              label={t('settings.orgName')}
              value={orgName ?? me.organization.name}
              onChange={(e) => setOrgName(e.target.value)}
              readOnly={!canEditOrg}
              required
            />
            {canEditOrg && <Button type="submit">{t('common.save')}</Button>}
          </form>
        </Card>
      )}
    </div>
  );
}
