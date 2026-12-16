import { HttpException } from '@nestjs/common';

/** Calls a minute per API token: looking is cheap, changing is not, starting a run is dearest. */
export const TOKEN_LIMITS = { read: 120, write: 30, run: 10 } as const;

const hits = new Map<string, number[]>();

export function resetTokenLimits(): void {
  hits.clear();
}

export function limitClass(method: string, path: string): keyof typeof TOKEN_LIMITS {
  if (method.toUpperCase() === 'POST' && /\/runs$/.test(path)) return 'run';
  return method.toUpperCase() === 'GET' ? 'read' : 'write';
}

export function takeToken(tokenId: string, method: string, path: string, now = Date.now()): void {
  const kind = limitClass(method, path);
  const key = `${tokenId}:${kind}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= TOKEN_LIMITS[kind]) {
    throw new HttpException(
      `This API token has made too many ${kind === 'run' ? 'run starts' : kind === 'write' ? 'changes' : 'requests'} in the last minute (the limit is ${TOKEN_LIMITS[kind]}). Wait a minute and try again.`,
      429,
    );
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear();
}
