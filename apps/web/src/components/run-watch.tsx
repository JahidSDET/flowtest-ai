'use client';
import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/form';
import { t } from '@/lib/i18n';

type State =
  | { kind: 'connecting' }
  | { kind: 'waiting'; message: string }
  | { kind: 'unsupported'; message: string }
  | { kind: 'ended'; message: string }
  | { kind: 'error' }
  | { kind: 'showing' };

/**
 * A look-only window onto the browser of a running test, streamed from the worker.
 * Nothing done here reaches the page.
 */
export function RunWatch({ runId, onClose }: { runId: string; onClose: () => void }) {
  const [frame, setFrame] = useState<string>();
  const [info, setInfo] = useState<{ url: string; title: string }>();
  const [state, setState] = useState<State>({ kind: 'connecting' });

  useEffect(() => {
    const es = new EventSource(`/api/v1/runs/${runId}/watch`);
    const read = <T,>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;
    es.addEventListener('frame', (e) => {
      setFrame(read<string>(e));
      setState({ kind: 'showing' });
    });
    es.addEventListener('info', (e) => setInfo(read(e)));
    es.addEventListener('status', (e) => {
      const s = read<{ state: 'waiting' | 'unsupported' | 'api-only'; message: string }>(e);
      setState({ kind: s.state === 'waiting' ? 'waiting' : 'unsupported', message: s.message });
    });
    es.addEventListener('closed', (e) => {
      setState({ kind: 'ended', message: read<{ reason: string }>(e).reason });
      es.close();
    });
    // The browser retries by itself after a dropped connection; a refused one (turned off, too many viewers) stays closed.
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) setState({ kind: 'error' });
    };
    return () => es.close();
  }, [runId]);

  const note =
    state.kind === 'connecting'
      ? t('watch.connecting')
      : state.kind === 'error'
        ? t('watch.error')
        : state.kind === 'showing'
          ? null
          : state.message;

  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h3 className="font-medium">{t('watch.title')}</h3>
        {info && (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={info.url}>
            {info.title ? `${info.title} · ` : ''}
            {info.url}
          </span>
        )}
        <Button variant="secondary" onClick={onClose}>
          {t('watch.hide')}
        </Button>
      </div>
      {frame && (
        <img
          src={`data:image/jpeg;base64,${frame}`}
          alt={t('watch.alt')}
          className="w-full rounded border border-border"
        />
      )}
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}
      <p className="mt-2 text-xs text-muted">{t('watch.hint')}</p>
    </Card>
  );
}
