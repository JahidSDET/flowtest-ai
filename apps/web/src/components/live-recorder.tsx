'use client';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { LiveInputSchema, VIEWPORTS } from '@flowtest/contracts';
import type { Step } from '@flowtest/test-format';
import { Button, Card, ErrorNote, Field } from '@/components/form';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useEnvironments, useProject } from '@/lib/library';
import { errorMessage, useCan } from '@/lib/session';

type Live = { recordingId: string; width: number; height: number };
type Input = ReturnType<typeof LiveInputSchema.parse>;
type Saved = { testId: string; stepCount: number; missingVariables: string[] };

const NAMED_KEYS = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const selectClass = 'w-full rounded-md border border-border bg-surface px-3 py-2 text-sm';

/**
 * The built-in browser recorder. On its own page it ends by saving a new test; inside the test editor
 * (`testId` set) it hands the recorded steps back through `onAdded` and the editor saves them.
 */
export function LiveRecorder({
  projectId,
  testId,
  onAdded,
  onCancel,
}: {
  projectId: string;
  testId?: string;
  onAdded?: (steps: Step[], missingVariables: string[]) => void;
  onCancel?: () => void;
}) {
  const project = useProject(projectId).data;
  const canWrite = useCan('tests.write') && !project?.archived;
  const environments = useEnvironments(projectId).data ?? [];
  const storeKey = `flowtest-live-${projectId}${testId ? `-${testId}` : ''}`;

  const [live, setLive] = useState<Live | null>(null);
  const [startUrl, setStartUrl] = useState('');
  const [name, setName] = useState('');
  const [viewport, setViewport] = useState<(typeof VIEWPORTS)[number]>('laptop');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const [steps, setSteps] = useState<{ id: string; text: string }[]>([]);
  const [address, setAddress] = useState('');
  const [closed, setClosed] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Saved>();

  // Pre-fill the first page from the project's default environment.
  useEffect(() => {
    const env = environments.find((e) => e.isDefault) ?? environments[0];
    if (env && !startUrl) setStartUrl(env.baseUrl);
  }, [environments, startUrl]);

  // A page reload picks the open recording back up.
  useEffect(() => {
    const raw = sessionStorage.getItem(storeKey);
    if (raw && !live) setLive(JSON.parse(raw) as Live);
  }, [storeKey, live]);

  const frame = useRef<HTMLImageElement>(null);
  const shell = useRef<HTMLDivElement>(null);

  // ---- sending input in order ----
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const typed = useRef('');
  const typeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const recordingId = live?.recordingId;
  const post = useCallback(
    (input: Input) => {
      if (!recordingId) return;
      chain.current = chain.current.then(async () => {
        const res = await api.POST('/api/v1/live-recordings/{recordingId}/input', {
          params: { path: { recordingId } },
          body: input,
        });
        if (res.error) setError(errorMessage(res.error));
      });
    },
    [recordingId],
  );
  const flushTyping = useCallback(() => {
    clearTimeout(typeTimer.current);
    if (typed.current) post({ kind: 'type', text: typed.current });
    typed.current = '';
  }, [post]);
  const send = useCallback(
    (input: Input) => {
      flushTyping();
      post(input);
    },
    [flushTyping, post],
  );

  // ---- the picture and the steps ----
  useEffect(() => {
    if (!recordingId) return;
    const es = new EventSource(`/api/v1/live-recordings/${recordingId}/stream`);
    es.addEventListener('frame', (e) => {
      if (frame.current) frame.current.src = `data:image/jpeg;base64,${(e as MessageEvent).data}`;
    });
    es.addEventListener('steps', (e) => {
      setSteps(JSON.parse((e as MessageEvent).data) as { id: string; text: string }[]);
      setPicking(false);
    });
    es.addEventListener('info', (e) => {
      setAddress((JSON.parse((e as MessageEvent).data) as { url: string }).url);
    });
    es.addEventListener('closed', (e) => {
      setClosed((JSON.parse((e as MessageEvent).data) as { reason: string }).reason);
      es.close();
    });
    es.onerror = () => {
      // The server answers 404 when the browser is already gone; EventSource cannot tell us, so say so once.
      if (es.readyState === EventSource.CLOSED) setClosed(t('rec.closed'));
    };
    return () => es.close();
  }, [recordingId]);

  useEffect(() => {
    const el = shell.current;
    if (!el || !live) return;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (Date.now() - last < 50) return;
      last = Date.now();
      const p = toPage(e.clientX, e.clientY);
      if (p) send({ kind: 'scroll', ...p, dx: e.deltaX, dy: e.deltaY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [live, send]);

  function toPage(clientX: number, clientY: number) {
    const img = frame.current;
    if (!img || !live) return null;
    const r = img.getBoundingClientRect();
    const x = Math.round(((clientX - r.left) * live.width) / r.width);
    const y = Math.round(((clientY - r.top) * live.height) / r.height);
    if (x < 0 || y < 0 || x > live.width || y > live.height) return null;
    return { x, y };
  }

  async function start(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setStarting(true);
    const res = await api.POST('/api/v1/projects/{projectId}/live-recordings', {
      params: { path: { projectId } },
      body: { startUrl, viewport, ...(name.trim() && { name: name.trim() }) },
    });
    setStarting(false);
    if (res.error || !res.data) return setError(errorMessage(res.error));
    sessionStorage.setItem(storeKey, JSON.stringify(res.data));
    setSteps([]);
    setClosed(undefined);
    setSaved(undefined);
    setLive(res.data);
  }

  function reset() {
    sessionStorage.removeItem(storeKey);
    setLive(null);
    setSteps([]);
    setClosed(undefined);
    setPicking(false);
  }

  async function save() {
    if (!live) return;
    flushTyping();
    await chain.current;
    setSaving(true);
    setError(undefined);
    if (testId) {
      const added = await api.POST('/api/v1/recordings/{recordingId}/add-to-test', {
        params: { path: { recordingId: live.recordingId } },
        body: { testId },
      });
      setSaving(false);
      if (added.error || !added.data) return setError(errorMessage(added.error));
      reset();
      onAdded?.(added.data.steps as Step[], added.data.missingVariables);
      return;
    }
    const res = await api.POST('/api/v1/recordings/{recordingId}/finish', {
      params: { path: { recordingId: live.recordingId } },
      body: name.trim() ? { name: name.trim() } : {},
    });
    setSaving(false);
    if (res.error || !res.data) return setError(errorMessage(res.error));
    setSaved(res.data);
    reset();
  }

  async function discard() {
    if (!live) return;
    await api.POST('/api/v1/recordings/{recordingId}/discard', {
      params: { path: { recordingId: live.recordingId } },
    });
    reset();
    onCancel?.();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      e.preventDefault();
      typed.current += e.key;
      clearTimeout(typeTimer.current);
      typeTimer.current = setTimeout(flushTyping, 40);
    } else if (NAMED_KEYS.has(e.key)) {
      e.preventDefault();
      send({ kind: 'key', key: e.key });
    }
  }

  if (!canWrite) return <p className="text-sm text-muted">{t('rec.noPermission')}</p>;

  if (!live) {
    return (
      <div className="max-w-xl space-y-4">
        <p className="text-sm text-muted">{t('rec.intro')}</p>
        <ErrorNote>{error}</ErrorNote>
        {saved && (
          <Card>
            <h2 className="font-semibold">{t('rec.savedTitle')}</h2>
            <p className="text-sm">{t('rec.savedSteps', { n: String(saved.stepCount) })}</p>
            {saved.missingVariables.length > 0 && (
              <p className="text-sm text-muted">
                {t('rec.savedMissing', { names: saved.missingVariables.join(', ') })}
              </p>
            )}
            <Link
              className="mt-2 inline-block text-sm font-medium underline"
              href={`/projects/${projectId}/tests/${saved.testId}`}
            >
              {t('rec.openTest')}
            </Link>
          </Card>
        )}
        <form onSubmit={start} className="space-y-3">
          <Field
            label={t('rec.startUrl')}
            hint={t('rec.startUrlHint')}
            type="url"
            required
            value={startUrl}
            onChange={(e) => setStartUrl(e.target.value)}
          />
          {!testId && (
            <Field label={t('rec.name')} value={name} onChange={(e) => setName(e.target.value)} />
          )}
          <label className="block space-y-1 text-sm font-medium">
            {t('runs.viewport')}
            <select
              className={selectClass}
              value={viewport}
              onChange={(e) => setViewport(e.target.value as (typeof VIEWPORTS)[number])}
            >
              {VIEWPORTS.map((v) => (
                <option key={v} value={v}>
                  {t(`runs.viewport.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={starting}>
            {starting ? t('rec.starting') : t('rec.start')}
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <ErrorNote>{error}</ErrorNote>
      {closed && <ErrorNote>{closed || t('rec.closed')}</ErrorNote>}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send({ kind: 'navigate', url: address });
        }}
      >
        <Button variant="plain" disabled={!!closed} onClick={() => send({ kind: 'back' })}>
          {t('rec.back')}
        </Button>
        <Button variant="plain" disabled={!!closed} onClick={() => send({ kind: 'reload' })}>
          {t('rec.reload')}
        </Button>
        <input
          aria-label={t('rec.address')}
          className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3 py-2 text-sm"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button type="submit" variant="plain" disabled={!!closed}>
          {t('rec.go')}
        </Button>
      </form>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-2">
          <div
            ref={shell}
            tabIndex={0}
            role="application"
            aria-label={t('rec.canvasLabel')}
            onKeyDown={onKeyDown}
            className="overflow-hidden rounded-md border border-border bg-surface outline-offset-2 focus:outline focus:outline-2 focus:outline-primary"
            style={{ aspectRatio: `${live.width} / ${live.height}` }}
          >
            <img
              ref={frame}
              alt=""
              draggable={false}
              className="block h-full w-full select-none"
              onClick={(e) => {
                shell.current?.focus();
                const p = toPage(e.clientX, e.clientY);
                if (p) send({ kind: 'click', ...p });
              }}
              onDoubleClick={(e) => {
                const p = toPage(e.clientX, e.clientY);
                if (p) send({ kind: 'click', ...p, double: true });
              }}
            />
          </div>
          <p className="text-xs text-muted">{t('rec.hint')}</p>
        </div>
        <Card className="space-y-3">
          <h2 className="font-semibold">{t('rec.stepsTitle')}</h2>
          {steps.length === 0 ? (
            <p className="text-sm text-muted">{t('rec.noSteps')}</p>
          ) : (
            <ol className="max-h-72 list-decimal space-y-1 overflow-auto pl-5 text-sm">
              {steps.map((s) => (
                <li key={s.id}>{s.text}</li>
              ))}
            </ol>
          )}
          {picking && <p className="text-sm text-primary">{t('rec.picking')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="plain"
              disabled={!!closed}
              onClick={() => {
                setPicking(true);
                send({ kind: 'pick', mode: 'visible' });
              }}
            >
              {t('rec.checkVisible')}
            </Button>
            <Button
              variant="plain"
              disabled={!!closed}
              onClick={() => {
                setPicking(true);
                send({ kind: 'pick', mode: 'text' });
              }}
            >
              {t('rec.checkText')}
            </Button>
            <Button
              variant="plain"
              disabled={!!closed || steps.length === 0}
              onClick={() => send({ kind: 'undo' })}
            >
              {t('rec.undo')}
            </Button>
          </div>
          {!testId && (
            <Field label={t('rec.name')} value={name} onChange={(e) => setName(e.target.value)} />
          )}
          <div className="flex gap-2">
            <Button disabled={saving || steps.length === 0} onClick={() => void save()}>
              {saving ? t('rec.saving') : t('rec.save')}
            </Button>
            <Button variant="danger" onClick={() => void discard()}>
              {t('rec.discard')}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
