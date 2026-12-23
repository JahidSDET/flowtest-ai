'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Pause, Play, XCircle } from 'lucide-react';
import type { Replay } from '@flowtest/contracts';
import { Button, Card } from '@/components/form';
import { t } from '@/lib/i18n';

type Frame = Replay['frames'][number];
type Side = 'before' | 'after';
export type ReplayLog = { at: number; kind: string; text: string };

const PLAY_MS = 1100;
const seconds = (ms: number) => t('runs.duration', { n: (ms / 1000).toFixed(1) });

/** The step to open first: the one that failed (inside a step group, the inner one), else the last. */
export function firstFrame(frames: Frame[]): number {
  const failed = frames.findLastIndex((f) => f.status === 'FAILED');
  return failed >= 0 ? failed : Math.max(0, frames.length - 1);
}

/** Everything that happened from the start of a step until the next one, steps inside it included. */
export function frameWindow(frames: Frame[], index: number): { from: number; to: number } {
  const f = frames[index];
  if (!f) return { from: 0, to: 0 };
  const next = frames.slice(index + 1).find((x) => x.depth <= f.depth);
  return { from: index === 0 ? 0 : f.startMs, to: next?.startMs ?? Infinity };
}

/** Where to look first: a failure is about what the page ended up like, an action about what it was done to. */
const startSide = (f: Frame | undefined): Side =>
  f && f.status === 'PASSED' && f.box?.on === 'before' ? 'before' : 'after';

const canPlay = (f: Frame) =>
  f.before !== undefined && f.after !== undefined && f.before !== f.after;

/**
 * Plays a pass back step by step: the page before and after each step, the element it used, and what
 * the browser asked for and said meanwhile. Built from data only, so it works behind the strict CSP.
 */
export function ReplayViewer({
  replay,
  logs,
  skipped,
}: {
  replay: Replay;
  logs: ReplayLog[];
  /** How many steps never ran. */
  skipped: number;
}) {
  const { frames, pictures } = replay;
  const [index, setIndex] = useState(() => firstFrame(frames));
  const [side, setSide] = useState<Side>(() => startSide(frames[firstFrame(frames)]));
  // A step can turn the phone, so each picture brings its own shape.
  const [shape, setShape] = useState({ width: replay.width, height: replay.height });
  const [playing, setPlaying] = useState(false);
  const frame = frames[index];

  const go = (to: number, on?: Side) => {
    const i = Math.min(frames.length - 1, Math.max(0, to));
    setIndex(i);
    setSide(on ?? startSide(frames[i]));
  };
  const pick = (to: number) => {
    setPlaying(false);
    go(to);
  };

  useEffect(() => {
    if (!playing || !frame) return;
    const timer = setTimeout(() => {
      const next = frames[index + 1];
      if (side === 'before' && canPlay(frame)) setSide('after');
      else if (!next) setPlaying(false);
      else {
        setIndex(index + 1);
        setSide(canPlay(next) ? 'before' : 'after');
      }
    }, PLAY_MS);
    return () => clearTimeout(timer);
  }, [playing, index, side, frame, frames]);

  const during = useMemo(() => {
    const { from, to } = frameWindow(frames, index);
    const inside = (x: { at: number }) => x.at >= from && x.at < to;
    return {
      requests: replay.requests.filter(inside),
      // The request list already shows these, except addresses FlowTest itself refused.
      logs: logs.filter(
        (l) => inside(l) && (l.kind !== 'network' || l.text.startsWith('Blocked:')),
      ),
    };
  }, [frames, index, replay.requests, logs]);

  if (!frame) return <p className="text-sm text-muted">{t('replay.empty')}</p>;

  const shown = frame[side] ?? frame[side === 'before' ? 'after' : 'before'];
  const picture = shown === undefined ? null : pictures[shown];
  const togglePlay = () => {
    if (!playing && index === frames.length - 1 && side === 'after') go(0, 'before');
    setPlaying(!playing);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    pick(index + (e.key === 'ArrowRight' ? 1 : -1));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]" onKeyDown={onKey}>
      <Card className="order-2 self-start !p-2 lg:order-1">
        <h2 className="px-2 py-1 text-sm font-semibold">{t('runs.steps')}</h2>
        <ol className="max-h-[70vh] overflow-y-auto">
          {frames.map((f, i) => (
            <li key={i}>
              <button
                type="button"
                aria-current={i === index ? 'step' : undefined}
                onClick={() => pick(i)}
                style={{ paddingLeft: `${String(0.5 + f.depth * 1.25)}rem` }}
                className={`flex min-h-10 w-full items-start gap-2 rounded-control py-2 pr-2 text-left text-sm ${i === index ? 'bg-soft font-medium' : 'hover:bg-soft'}`}
              >
                {f.status === 'FAILED' ? (
                  <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />
                ) : (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
                )}
                <span className="min-w-0 flex-1 break-words">
                  {f.depth === 0 && <span className="text-muted">{f.position + 1}. </span>}
                  {f.description}
                  <span className="sr-only"> {t(`runs.step.${f.status}`)}</span>
                </span>
                <span className="shrink-0 text-xs font-normal text-muted">
                  {seconds(f.endMs - f.startMs)}
                </span>
              </button>
            </li>
          ))}
        </ol>
        {skipped > 0 && (
          <p className="px-2 py-2 text-xs text-muted">
            {t(skipped === 1 ? 'replay.skippedOne' : 'replay.skipped', { n: String(skipped) })}
          </p>
        )}
      </Card>

      <div className="order-1 min-w-0 space-y-4 lg:order-2">
        <Card className="space-y-3 !p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => pick(index - 1)} disabled={index === 0}>
              <ChevronLeft aria-hidden className="size-4" />
              {t('replay.previous')}
            </Button>
            <Button onClick={togglePlay}>
              {playing ? (
                <Pause aria-hidden className="size-4" />
              ) : (
                <Play aria-hidden className="size-4" />
              )}
              {t(playing ? 'replay.pause' : 'replay.play')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => pick(index + 1)}
              disabled={index === frames.length - 1}
            >
              {t('replay.next')}
              <ChevronRight aria-hidden className="size-4" />
            </Button>
            <span className="text-sm text-muted">
              {t('replay.position', { n: String(index + 1), total: String(frames.length) })}
            </span>
            <div role="group" aria-label={t('replay.side')} className="ml-auto flex gap-1">
              {(['before', 'after'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={side === s}
                  disabled={frame[s] === undefined}
                  onClick={() => {
                    setPlaying(false);
                    setSide(s);
                  }}
                  className={`min-h-10 rounded-control border px-3 text-sm disabled:opacity-50 ${side === s ? 'border-primary bg-soft font-medium' : 'border-border bg-surface hover:bg-soft'}`}
                >
                  {t(`replay.${s}`)}
                </button>
              ))}
            </div>
          </div>
          <input
            type="range"
            aria-label={t('replay.slider')}
            aria-valuetext={frame.description}
            min={0}
            max={frames.length - 1}
            value={index}
            onChange={(e) => pick(Number(e.target.value))}
            className="w-full accent-[var(--color-primary)]"
          />
          <div
            className="relative mx-auto overflow-hidden rounded border border-border bg-soft"
            style={{
              aspectRatio: `${String(shape.width)} / ${String(shape.height)}`,
              maxWidth: `min(100%, calc(70vh * ${String(shape.width / shape.height)}))`,
            }}
          >
            {picture ? (
              <img
                src={`data:image/jpeg;base64,${picture}`}
                alt={t(side === 'before' ? 'replay.altBefore' : 'replay.altAfter', {
                  step: frame.description,
                })}
                onLoad={(e) => {
                  const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
                  if (width && height) setShape({ width, height });
                }}
                className="absolute inset-0 h-full w-full"
              />
            ) : (
              <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-muted">
                {t(picture === null && shown !== undefined ? 'replay.dropped' : 'replay.noPicture')}
              </p>
            )}
            {picture && frame.box?.on === side && (
              <span
                data-testid="replay-target"
                aria-hidden
                className="absolute rounded border-2 border-[#e11d48] bg-[#e11d48]/10 shadow-[0_0_0_3px_rgba(255,255,255,0.7)]"
                style={{
                  left: `${String(frame.box.x * 100)}%`,
                  top: `${String(frame.box.y * 100)}%`,
                  width: `${String(frame.box.width * 100)}%`,
                  height: `${String(frame.box.height * 100)}%`,
                }}
              />
            )}
          </div>
          <div className="space-y-1 text-sm">
            <p className="break-words font-medium">{frame.description}</p>
            {frame.pageUrl && (
              <p className="break-all text-xs text-muted">
                {t('fail.page')}: {frame.pageUrl}
              </p>
            )}
            {frame.error && (
              <p className="whitespace-pre-wrap break-words rounded-control border border-bad/40 bg-bad-soft p-3 text-bad">
                {frame.error}
              </p>
            )}
          </div>
        </Card>

        <Card className="!p-4">
          <h2 className="mb-2 text-sm font-semibold">
            {t('replay.requests')} ({during.requests.length})
          </h2>
          {during.requests.length === 0 ? (
            <p className="text-sm text-muted">{t('replay.noRequests')}</p>
          ) : (
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 pr-3 font-medium">{t('replay.colResult')}</th>
                    <th className="py-1 pr-3 font-medium">{t('replay.colMethod')}</th>
                    <th className="py-1 pr-3 font-medium">{t('replay.colAddress')}</th>
                    <th className="py-1 pr-3 font-medium">{t('replay.colType')}</th>
                    <th className="py-1 font-medium">{t('replay.colTime')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {during.requests.map((r, i) => {
                    const bad = r.failed !== undefined || (r.status ?? 0) >= 400;
                    return (
                      <tr key={i} className={bad ? 'text-bad' : ''}>
                        <td className="whitespace-nowrap py-1 pr-3 font-medium">
                          {r.failed ? t('replay.failed') : (r.status ?? t('replay.pending'))}
                        </td>
                        <td className="py-1 pr-3">{r.method}</td>
                        <td className="break-all py-1 pr-3 font-mono" title={r.failed}>
                          {r.url}
                        </td>
                        <td className="py-1 pr-3">{r.type}</td>
                        <td className="whitespace-nowrap py-1">
                          {r.durationMs === undefined ? '' : seconds(r.durationMs)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="!p-4">
          <h2 className="mb-2 text-sm font-semibold">
            {t('runs.logs')} ({during.logs.length})
          </h2>
          {during.logs.length === 0 ? (
            <p className="text-sm text-muted">{t('replay.noLogs')}</p>
          ) : (
            <ul className="max-h-60 overflow-auto font-mono text-xs">
              {during.logs.map((l, i) => (
                <li
                  key={i}
                  className={`break-words ${l.kind === 'error' ? 'text-bad' : l.kind === 'warning' ? 'text-warn' : ''}`}
                >
                  <span className="text-muted">{(l.at / 1000).toFixed(1)}s</span> [{l.kind}]{' '}
                  {l.text}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
