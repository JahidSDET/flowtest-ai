'use client';
import { useEffect, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { API_TESTING_ENABLED } from '@/lib/features';

/** Shows its page only while API testing is switched on; otherwise sends the person back to the project's tests. */
export function ApiTestingGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { projectId } = useParams<{ projectId: string }>();
  useEffect(() => {
    if (!API_TESTING_ENABLED) router.replace(`/projects/${projectId}`);
  }, [router, projectId]);
  return API_TESTING_ENABLED ? <>{children}</> : null;
}
