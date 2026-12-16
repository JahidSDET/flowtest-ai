'use client';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useEffect, useState } from 'react';
import { projectIdFromPath } from '@/lib/palette';

const KEY = 'ft-last-project';

/** The project in the address, else the one used last (an id only, nothing sensitive). */
export function useCurrentProjectId(): string | null {
  const path = usePathname();
  const fromPath = projectIdFromPath(path);
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    if (fromPath) localStorage.setItem(KEY, fromPath);
    else setLast(localStorage.getItem(KEY));
  }, [fromPath]);
  return fromPath ?? last;
}

/** Like useCurrentProjectId, but ignores a remembered project that no longer exists or is not visible. */
export function useKnownProjectId(): string | null {
  const id = useCurrentProjectId();
  const check = useQuery({
    queryKey: ['project', id],
    enabled: !!id,
    retry: false,
    queryFn: async () => {
      const res = await api.GET('/api/v1/projects/{projectId}', {
        params: { path: { projectId: id! } },
      });
      if (!res.data) throw new Error('project missing');
      return res.data;
    },
  });
  return id && check.data && !check.data.archived ? id : null;
}
