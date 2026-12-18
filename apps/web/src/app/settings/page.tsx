'use client';
import { FolderTabs } from '@/components/ui/folder-tabs';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can } from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { ApiTokens } from '@/components/api-tokens';
import { ConnectToClaude } from '@/components/connect-claude';
import { ConnectedApps } from '@/components/connected-apps';
import { AuditCard } from '@/components/audit-card';
import { MembersCard } from '@/components/members-card';
import { RunHealth } from '@/components/run-health';
import { api } from '@/lib/api';
import { contrastRatio, isSafeAccent, readableOn } from '@/lib/color';
import { t } from '@/lib/i18n';
import { useKnownProjectId } from '@/lib/current-project';
import { errorMessage, useMe } from '@/lib/session';

const TAB_COLORS = [
  '#288a49',
  '#945fdd',
  '#b66435',
  '#16869c',
  '#c2548f',
  '#3f76e4',
  '#6c6cea',
  '#a17317',
];

export default function Page() {
  const me = useMe().data;
  const projectId = useKnownProjectId();
  const qc = useQueryClient();
  const [orgName, setOrgName] = useState<string>();
  const [name, setName] = useState<string>();
  const [accent, setAccent] = useState<string>();
  const [logo, setLogo] = useState<string>();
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
  async function saveBranding(e: FormEvent, reset = false) {
    e.preventDefault();
    if (!me?.organization) return;
    setError(undefined);
    const color = reset ? null : (accent ?? me.organization.accentColor ?? null);
    if (color && !isSafeAccent(color)) return setError(t('brand.unsafe'));
    const logoValue = reset ? null : (logo ?? me.organization.logo ?? '').trim() || null;
    const res = await api.PATCH('/api/v1/organizations/{orgId}', {
      params: { path: { orgId: me.organization.id } },
      body: { accentColor: color, logo: logoValue },
    });
    if (res.error) return setError(errorMessage(res.error));
    if (reset) {
      setAccent(undefined);
      setLogo(undefined);
    }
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
  const canOrgAdmin = !!me.organization && me.role !== null && can(me.role, 'org.settings');
  const isAdmin = !!me.organization && me.role !== null && can(me.role, 'audit.view');
  const sections = [
    ...(isAdmin
      ? [
          { id: 'sec-runs', label: t('settings.sec.runs') },
          { id: 'sec-claude', label: t('settings.sec.claude') },
          { id: 'sec-tokens', label: t('settings.sec.tokens') },
        ]
      : []),
    { id: 'sec-integrations', label: t('settings.sec.integrations') },
    { id: 'sec-profile', label: t('settings.sec.profile') },
    ...(me.organization && canEditOrg
      ? [{ id: 'sec-branding', label: t('settings.sec.branding') }]
      : []),
    ...(me.organization ? [{ id: 'sec-org', label: t('settings.sec.org') }] : []),
    { id: 'sec-members', label: t('settings.sec.members') },
    { id: 'sec-audit', label: t('settings.sec.audit') },
  ];
  return (
    <div className="max-w-6xl space-y-4">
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
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur">
        <FolderTabs
          label={t('settings.jumpTo')}
          tabs={sections.map((s, n) => ({
            href: `#${s.id}`,
            label: s.label,
            color: TAB_COLORS[n % TAB_COLORS.length]!,
          }))}
        />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {me.organization && me.role !== null && can(me.role, 'audit.view') && (
            <>
              <div id="sec-runs" className="scroll-mt-16">
                <RunHealth orgId={me.organization.id} />
              </div>
              <div id="sec-claude" className="scroll-mt-16">
                <ConnectToClaude orgId={me.organization.id} />
              </div>
              <div id="sec-tokens" className="scroll-mt-16">
                <ApiTokens orgId={me.organization.id} />
              </div>
            </>
          )}
          {me.role !== null && !can(me.role, 'audit.view') && (
            <Card>
              <ConnectedApps canManageOthers={false} />
            </Card>
          )}
          <Card className="scroll-mt-16" id="sec-integrations">
            <h2 className="mb-1 font-medium">{t('nav.integrations')}</h2>
            <p className="mb-3 text-sm text-muted">{t('int.cardHelp')}</p>
            <Link
              href={projectId ? `/projects/${projectId}/settings/integrations` : '/p/integrations'}
              className="text-sm font-medium underline"
            >
              {t('int.open')}
            </Link>
          </Card>
          <Card className="scroll-mt-16" id="sec-profile">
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
          {me.organization && canEditOrg && (
            <Card className="scroll-mt-16" id="sec-branding">
              <h2 className="mb-1 font-medium">{t('brand.title')}</h2>
              <p className="mb-3 text-sm text-muted">{t('brand.intro')}</p>
              <form onSubmit={saveBranding} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="brand-color" className="block text-sm font-medium">
                    {t('brand.color')}
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="brand-color"
                      type="color"
                      value={accent ?? me.organization.accentColor ?? '#1d4ed8'}
                      onChange={(e) => setAccent(e.target.value)}
                      className="h-9 w-14 rounded-md border border-border bg-surface"
                    />
                    <span
                      className="rounded-md px-3 py-1.5 text-sm font-medium"
                      style={{
                        background: accent ?? me.organization.accentColor ?? '#1d4ed8',
                        color: readableOn(accent ?? me.organization.accentColor ?? '#1d4ed8').text,
                      }}
                    >
                      {t('brand.preview')}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {t('brand.contrast', {
                      ratio: contrastRatio(
                        accent ?? me.organization.accentColor ?? '#1d4ed8',
                        readableOn(accent ?? me.organization.accentColor ?? '#1d4ed8').text,
                      ).toFixed(1),
                    })}
                  </p>
                </div>
                <Field
                  label={t('brand.logo')}
                  hint={t('brand.logoHint')}
                  type="url"
                  value={logo ?? me.organization.logo ?? ''}
                  onChange={(e) => setLogo(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button type="submit">{t('common.save')}</Button>
                  <Button variant="plain" onClick={(e) => void saveBranding(e, true)}>
                    {t('brand.reset')}
                  </Button>
                </div>
              </form>
            </Card>
          )}
          {me.organization && (
            <Card className="scroll-mt-16" id="sec-org">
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
        <div className="min-w-0 space-y-4">
          <div id="sec-members" className="scroll-mt-16">
            {canOrgAdmin ? (
              <Card>
                <h2 className="font-medium">{t('members.title')}</h2>
                <p className="mt-1 text-sm text-muted">{t('members.movedHint')}</p>
                <Link
                  href="/admin#members"
                  className="mt-3 inline-block rounded-control border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-soft"
                >
                  {t('members.openAdmin')}
                </Link>
              </Card>
            ) : (
              <MembersCard />
            )}
          </div>
          <div id="sec-audit" className="scroll-mt-16">
            <AuditCard />
          </div>
        </div>
      </div>
    </div>
  );
}
