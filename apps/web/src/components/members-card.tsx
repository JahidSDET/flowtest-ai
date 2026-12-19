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
          variant="secondary"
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

/** People in this workspace: roles, invitations and reset links. Lives in Settings. */
export function MembersCard() {
  const me = useMe().data;
  const qc = useQueryClient();
  const orgId = me?.organization?.id;
  const myRole = me?.role ?? null;
  const manage = myRole !== null && can(myRole, 'members.manage');
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<{ title: string; link: string }>();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('QA_ENGINEER');
  const [adding, setAdding] = useState(false);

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
    <Card>
      <div role="region" aria-label={t('members.title')} id="members" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="members-title" className="font-medium">
            {t('members.title')}
          </h2>
          {manage && (
            <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
              {t('members.add')}
            </Button>
          )}
        </div>
        <ErrorNote>{error}</ErrorNote>
        {link && <CopyBox {...link} />}
        {!manage && <p className="text-sm text-muted">{t('members.viewOnly')}</p>}
        <ul className="divide-y divide-border text-sm">
          {members.data?.map((m) => {
            const isMe = m.userId === me.user.id;
            const canEditRole =
              manage && myRole && !isMe && canChangeMemberRole(myRole, m.role, m.role);
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block break-words font-medium">{m.name}</span>
                  <span className="block break-all text-muted">{m.email}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {canEditRole && myRole ? (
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
                    <span>{t(`role.${m.role}`)}</span>
                  )}
                  {manage && myRole && !isMe && canRemoveMember(myRole, m.role) && (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          run.mutate(async () => {
                            const res = await api.POST('/api/v1/members/{memberId}/reset-link', {
                              params: { path: { memberId: m.id } },
                            });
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
                        variant="destructive"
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
                </span>
              </li>
            );
          })}
        </ul>

        {manage && myRole && (
          <div className="space-y-4 border-t border-border pt-4">
            {adding && (
              <div>
                <h3 className="mb-1 font-medium">{t('members.invite')}</h3>
                <p className="mb-3 text-sm text-muted">{t('members.inviteIntro')}</p>
                <form onSubmit={invite} className="flex flex-wrap items-end gap-3">
                  <div className="min-w-48 flex-1">
                    <Field
                      id="invite-email"
                      label={t('common.email')}
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <fieldset className="w-full space-y-2">
                    <legend className="mb-1 text-sm font-medium">{t('common.role')}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {ROLES.filter((r) => canInviteRole(myRole, r)).map((r) => (
                        <label
                          key={r}
                          className={`flex cursor-pointer gap-2 rounded-card border p-3 text-sm ${role === r ? 'border-primary bg-soft' : 'border-border bg-surface'}`}
                        >
                          <input
                            type="radio"
                            name="invite-role"
                            value={r}
                            checked={role === r}
                            onChange={() => setRole(r)}
                            className="mt-0.5"
                          />
                          <span>
                            <span className="block font-medium">{t(`role.${r}`)}</span>
                            <span className="block text-muted">{t(`role.${r}.help`)}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button type="submit">{t('members.inviteSubmit')}</Button>
                </form>
                <p className="mt-2 text-xs text-muted">{t(`role.${role}.help`)}</p>
              </div>
            )}

            {!!invites.data?.length && (
              <div>
                <h3 className="mb-2 font-medium">{t('members.pending')}</h3>
                <ul className="divide-y divide-border text-sm">
                  {invites.data.map((i) => (
                    <li
                      key={i.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="break-all">
                        {i.email} · {t(`role.${i.role}`)} · {t(`members.status.${i.status}`)}
                      </span>
                      <span className="space-x-2">
                        {i.status !== 'REVOKED' && (
                          <Button
                            variant="secondary"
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
                            variant="destructive"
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
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
