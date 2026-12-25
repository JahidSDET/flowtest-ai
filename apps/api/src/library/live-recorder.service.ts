import { BadGatewayException, HttpException, Inject, Injectable } from '@nestjs/common';
import type { Response as ExpressResponse } from 'express';
import type { z } from 'zod';
import * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { liveToken } from '@flowtest/server-kit';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import { RecordingsService } from './recordings.service.js';
import { RunsService } from './runs.service.js';

const UNREACHABLE =
  'The recorder is not available. Check that the FlowTest Genius worker is running, then try again.';

/** Passes the in-app recorder through to the worker, after checking who may use the recording. */
@Injectable()
export class LiveRecorderService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
    @Inject(RunsService) private readonly runs: RunsService,
  ) {}

  private call(path: string, init: RequestInit = {}) {
    return fetch(`${this.env.WORKER_URL.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        'x-flowtest-live': liveToken(this.env.ENCRYPTION_KEY),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
  }

  /** The worker's message, with its status when it is one a person can act on. */
  private async fail(r: globalThis.Response): Promise<never> {
    let message = UNREACHABLE;
    try {
      const body = (await r.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* not JSON: keep the generic message */
    }
    if ([400, 404, 409, 429].includes(r.status)) {
      throw new HttpException(message, r.status);
    }
    throw new BadGatewayException(message);
  }

  async start(
    userId: string,
    projectId: string,
    input: z.output<typeof C.StartLiveRecordingSchema>,
  ) {
    const rec = await this.recordings.create(userId, projectId, {
      startUrl: input.startUrl,
      ...(input.name ? { name: input.name } : {}),
    });
    try {
      const r = await this.call('/sessions', {
        method: 'POST',
        body: JSON.stringify({ recordingId: rec.id, viewport: input.viewport }),
        signal: AbortSignal.timeout(45_000),
      }).catch(() => {
        throw new BadGatewayException(UNREACHABLE);
      });
      if (!r.ok) return await this.fail(r);
      const size = (await r.json()) as { width: number; height: number };
      return { recordingId: rec.id, width: size.width, height: size.height };
    } catch (e) {
      // Nothing was recorded, so the empty recording is thrown away.
      await this.prisma.recording.updateMany({
        where: { id: rec.id, status: 'RECORDING' },
        data: { status: 'DISCARDED' },
      });
      throw e;
    }
  }

  async input(userId: string, id: string, input: z.output<typeof C.LiveInputSchema>) {
    await this.recordings.get(userId, id);
    const r = await this.call(`/sessions/${encodeURIComponent(id)}/input`, {
      method: 'POST',
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => {
      throw new BadGatewayException(UNREACHABLE);
    });
    if (!r.ok) return this.fail(r);
    return { ok: true };
  }

  /** Copies the worker's event stream to the browser until either side leaves. */
  async stream(
    userId: string,
    id: string,
    res: ExpressResponse,
    onClose: (fn: () => void) => void,
  ) {
    await this.recordings.get(userId, id);
    const abort = new AbortController();
    onClose(() => abort.abort());
    const r = await this.call(`/sessions/${encodeURIComponent(id)}/stream`, {
      signal: abort.signal,
    }).catch(() => {
      throw new BadGatewayException(UNREACHABLE);
    });
    if (!r.ok || !r.body) return this.fail(r);
    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    } catch {
      /* the browser left, or the worker stopped */
    } finally {
      res.end();
    }
  }

  /**
   * Shows the browser of a run that is queued or running, to anyone who may read the run. Look only:
   * nothing the viewer does reaches the page. A run that is over answers with one `closed` event.
   */
  async watchRun(
    userId: string,
    runId: string,
    res: ExpressResponse,
    onClose: (fn: () => void) => void,
  ) {
    const run = await this.runs.get(userId, runId);
    const sse = () => {
      res.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
    };
    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') {
      sse();
      res.write(`event: closed\ndata: ${JSON.stringify({ reason: 'This run has ended.' })}\n\n`);
      res.end();
      return;
    }
    const abort = new AbortController();
    onClose(() => abort.abort());
    const r = await this.call(`/watch/${encodeURIComponent(runId)}/stream`, {
      signal: abort.signal,
    }).catch(() => {
      throw new BadGatewayException(UNREACHABLE);
    });
    if (!r.ok || !r.body) return this.fail(r);
    sse();
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    } catch {
      /* the viewer left, or the worker stopped */
    } finally {
      res.end();
    }
  }
}
