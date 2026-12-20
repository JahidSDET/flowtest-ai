'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useProjectId } from '@/lib/library';

/** Old addresses keep working: remember the project, then open the new Integrations screen. */
export function RedirectToIntegration({ to }: { to: string }) {
  const projectId = useProjectId();
  const router = useRouter();
  useEffect(() => {
    if (projectId) localStorage.setItem('ft-last-project', projectId);
    router.replace(to);
  }, [projectId, router, to]);
  return null;
}
