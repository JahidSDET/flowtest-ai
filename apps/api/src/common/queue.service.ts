import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { startQueue, type PgBoss } from '@flowtest/server-kit';
import { ENV } from './tokens.js';
import type { Env } from '../config.js';

/** One connection to the job queue, opened the first time something needs it. */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private queue: Promise<PgBoss> | undefined;
  constructor(@Inject(ENV) private readonly env: Env) {}

  boss(): Promise<PgBoss> {
    this.queue ??= startQueue(this.env.DATABASE_URL ?? '').catch((e: unknown) => {
      this.queue = undefined;
      throw e;
    });
    return this.queue;
  }

  async onModuleDestroy() {
    if (this.queue) await (await this.queue).stop({ graceful: false }).catch(() => undefined);
  }
}
