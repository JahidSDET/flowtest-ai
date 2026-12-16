import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  SetMetadata,
  Inject,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

/** Max requests per minute per client address for one route. */
export const RateLimit = (perMinute: number) => SetMetadata('rateLimit', perMinute);

@Injectable()
export class RateLimitGuard implements CanActivate {
  /** Shared by every guard instance, so one counter covers a route however it is wired. */
  private static readonly hits = new Map<string, number[]>();
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  /** Forget all counters (used by tests). */
  reset(): void {
    RateLimitGuard.hits.clear();
  }

  canActivate(ctx: ExecutionContext): boolean {
    const max = this.reflector.getAllAndOverride<number | undefined>('rateLimit', [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!max) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const who = (req as { authUser?: { id: string } }).authUser?.id ?? req.ip;
    const key = `${who}:${req.method}:${req.route?.path ?? req.path}`;
    const now = Date.now();
    const recent = (RateLimitGuard.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= max) {
      throw new HttpException('Too many attempts. Wait a minute and try again.', 429);
    }
    recent.push(now);
    RateLimitGuard.hits.set(key, recent);
    if (RateLimitGuard.hits.size > 10_000) RateLimitGuard.hits.clear();
    return true;
  }
}
