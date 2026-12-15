'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isFinishedRun } from '@flowtest/contracts';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/session';

/**
 * A run with live updates. The server pushes changes over Server-Sent Events; if the connection
 * cannot be made (a proxy that buffers, an old browser), it falls back to asking every 1.5 seconds.
 */
export function useRun(runId: string) {
  const qc = useQueryClient();
  const [streaming, setStreaming] = useState(false);
  const [failed, setFailed] = useState(false);
  const query = useQuery({
    queryKey: ['run', runId],
    queryFn: async () => {
      const res = await api.GET('/api/v1/runs/{runId}', { params: { path: { runId } } });
      if (!res.data) throw new Error(errorMessage(res.error));
      return res.data;
    },
    retry: false,
    refetchInterval: (q) =>
      q.state.data && isFinishedRun(q.state.data.status) ? false : streaming ? false : 1500,
  });
  const finished = query.data ? isFinishedRun(query.data.status) : false;
  useEffect(() => {
    if (finished || failed || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/runs/${runId}/events`);
    es.onopen = () => setStreaming(true);
    es.onmessage = (m) => {
      setStreaming(true);
      qc.setQueryData(['run', runId], JSON.parse(m.data as string));
    };
    es.onerror = () => {
      // The server closes the stream when the run ends; only a stream that never worked is a failure.
      es.close();
      setStreaming(false);
      setFailed(true);
    };
    return () => es.close();
  }, [runId, finished, failed, qc]);
  return { ...query, live: streaming && !finished };
}
