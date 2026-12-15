import { Inject, Injectable, Optional } from '@nestjs/common';

export const DB_PING = Symbol('DB_PING');
export type DbPing = () => Promise<void>;

@Injectable()
export class HealthService {
  constructor(@Optional() @Inject(DB_PING) private readonly ping?: DbPing) {}

  async database(): Promise<'up' | 'down'> {
    if (!this.ping) return 'down';
    try {
      await this.ping();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
