'use client';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ROLES,
  can,
  canChangeMemberRole,
  canRemoveMember,
  canInviteRole,
  type Role,
} from '@flowtest/contracts';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { errorMessage, useMe } from '@/lib/session';

function CopyBox({ title, link }: { title: string; link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="space-y-2 rounded-md border border-border bg-background p-3">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex gap-2">
        <input
          readOnly
          value={link}
          aria-label={title}
          className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
          onFocus={(e) => e.target.select()}
        />
        <Button
          variant="plain"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          }}
        >
          {copied ? t('common.copied') : t('common.copy')}
        </Button>
      </div>
    </div>
  );
}

export default function Page() {
  const me = useMe().data;
  const qc = useQueryClient();
  const orgId = me?.organization?.id;
  const myRole = me?.role ?? null;
  const manage = myRole !== null && can(myRole, 'members.manage');
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<{ title: string; link: string }>();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('QA_ENGINEER');

  const members = useQuery({
    queryKey: ['members', orgId],
    enabled: !!orgId,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/members', {
          params: { path: { orgId: orgId! } },
        })
      ).data?.items ?? [],
  });
  const invites = useQuery({
    queryKey: ['invitations', orgId],
    enabled: !!orgId && manage,
    queryFn: async () =>
      (
        await api.GET('/api/v1/organizations/{orgId}/invitations', {
          params: { path: { orgId: orgId! } },
        })
      ).data?.items ?? [],
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['members'] }),
      qc.invalidateQueries({ queryKey: ['invitations'] }),
    ]);
  const run = useMutation({
    mutationFn: async (fn: () => Promise<{ error?: unknown }>) => {
      setError(undefined);
      const res = await fn();
      if (res.error) setError(errorMessage(res.error));
      await refresh();
    },
  });

  if (!me || !orgId) return null;

  function invite(e: FormEvent) {
    e.preventDefault();
    run.mutate(async () => {
      const res = await api.POST('/api/v1/organizations/{orgId}/invitations', {
        params: { path: { orgId: orgId! } },
        body: { email, role },
      });
      if (res.data) {
        setLink({
          title: t('members.linkReady', { email: res.data.invitation.email }),
          link: res.data.link,
        });
        setEmail('');
      }
      return res;
    });
  }

  return (
    <div className="max-w-4xl space-y-4">
      <Breadcrumbs
        items={[
          { label: t('nav.dashboard'), href: '/' },
          { label: t('nav.settings'), href: '/settings' },
          { label: t('nav.members') },
        ]}
      />
      <h1 className="text-2xl font-semibold">{t('members.title')}</h1>
      <ErrorNote>{error}</ErrorNote>
      {link && <CopyBox {...link} />}
      {!manage && <p className="text-sm text-muted">{t('members.viewOnly')}</p>}

      <Card>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('nav.members')}>
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="text-muted">
                <th className="py-2">{t('common.name')}</th>
                <th>{t('common.email')}</th>
                <th>{t('common.role')}</th>
                {manage && <th>{t('common.actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {members.data?.map((m) => {
                const isMe = m.userId === me.user.id;
                return (
                  <tr key={m.id} className="border-t border-border">
                    <td className="py-2">{m.name}</td>
                    <td>{m.email}</td>
                    <td>
                      {manage && myRole && !isMe && canChangeMemberRole(myRole, m.role, m.role) ? (
                        <select
                          aria-label={`${t('common.role')}: ${m.name}`}
                          value={m.role}
                          className="rounded-md border border-border bg-surface px-2 py-1"
                          onChange={(e) =>
                            run.mutate(() =>
                              api.PATCH('/api/v1/members/{memberId}', {
                                params: { path: { memberId: m.id } },
                                body: { role: e.target.value as Role },
                              }),
                            )
                          }
                        >
                          {ROLES.filter((r) => canChangeMemberRole(myRole, m.role, r)).map((r) => (
                            <option key={r} value={r}>
                              {t(`role.${r}`)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        t(`role.${m.role}`)
                      )}
                    </td>
                    {manage && (
                      <td className="space-x-2 py-1">
                        {myRole && !isMe && canRemoveMember(myRole, m.role) && (
                          <>
                            <Button
                              variant="plain"
                              onClick={() =>
                                run.mutate(async () => {
                                  const res = await api.POST(
                                    '/api/v1/members/{memberId}/reset-link',
                                    { params: { path: { memberId: m.id } } },
                                  );
                                  if (res.data)
                                    setLink({
                                      title: t('members.resetLinkReady', { name: m.name }),
                                      link: res.data.link,
                                    });
                                  return res;
                                })
                              }
                            >
                              {t('members.resetLink')}
                            </Button>
                            <Button
                              variant="danger"
                              onClick={() => {
                                if (confirm(t('members.confirmRemove', { name: m.name })))
                                  run.mutate(() =>
                                    api.DELETE('/api/v1/members/{memberId}', {
                                      params: { path: { memberId: m.id } },
                                    }),
                                  );
                              }}
                            >
                              {t('common.remove')}
                            </Button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {manage && myRole && (
        <>
          <Card>
            <h2 className="mb-1 font-medium">{t('members.invite')}</h2>
            <p className="mb-3 text-sm text-muted">{t('members.inviteIntro')}</p>
            <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
              <div className="min-w-64 flex-1">
                <Field
                  label={t('common.email')}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="invite-role" className="block text-sm font-medium">
                  {t('common.role')}
                </label>
                <select
                  id="invite-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as Role)}
                  className="rounded-md border border-border bg-surface px-3 py-2 text-sm"
                >
                  {ROLES.filter((r) => canInviteRole(myRole, r)).map((r) => (
                    <option key={r} value={r}>
                      {t(`role.${r}`)}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit">{t('members.inviteSubmit')}</Button>
            </form>
            <p className="mt-2 text-xs text-muted">{t(`role.${role}.help`)}</p>
          </Card>

          {!!invites.data?.length && (
            <Card>
              <h2 className="mb-2 font-medium">{t('members.pending')}</h2>
              <ul className="divide-y divide-border text-sm">
                {invites.data.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {i.email} · {t(`role.${i.role}`)} · {t(`members.status.${i.status}`)}
                    </span>
                    <span className="space-x-2">
                      {i.status !== 'REVOKED' && (
                        <Button
                          variant="plain"
                          onClick={() =>
                            run.mutate(async () => {
                              const res = await api.POST(
                                '/api/v1/invitations/{invitationId}/resend',
                                { params: { path: { invitationId: i.id } } },
                              );
                              if (res.data)
                                setLink({
                                  title: t('members.linkReady', { email: i.email }),
                                  link: res.data.link,
                                });
                              return res;
                            })
                          }
                        >
                          {t('common.resend')}
                        </Button>
                      )}
                      {i.status === 'PENDING' && (
                        <Button
                          variant="danger"
                          onClick={() =>
                            run.mutate(() =>
                              api.POST('/api/v1/invitations/{invitationId}/revoke', {
                                params: { path: { invitationId: i.id } },
                              }),
                            )
                          }
                        >
                          {t('common.revoke')}
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
