'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { can, type Action } from '@flowtest/contracts';
import { t } from '@/lib/i18n';

type ApiError = { error?: { message?: string } } | undefined;
/** Turns an API error body into a plain-language message. */
export function errorMessage(error: unknown): string {
  return (error as ApiError)?.error?.message ?? t('common.tryAgain');
}

export function useSetupStatus() {
  return useQuery({
    queryKey: ['setup-status'],
    queryFn: async () => (await api.GET('/api/v1/setup/status')).data,
  });
}

/** `data` is null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const res = await api.GET('/api/v1/me');
      if (res.response.status === 401) return null;
      if (!res.data) throw new Error('me failed');
      return res.data;
    },
    retry: false,
  });
}

export async function authPost(
  path: string,
  body: unknown,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(`/api/v1/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    return { ok: false, message: data?.message };
  } catch {
    return { ok: false, message: t('common.tryAgain') };
  }
}

/** True when the signed-in user's role allows `action`. The server still checks every request. */
export function useCan(action: Action): boolean {
  const role = useMe().data?.role;
  return role ? can(role, action) : false;
}
