import { createHash, timingSafeEqual } from 'node:crypto';

/** The port the worker listens on for the in-app recorder. Only the API talks to it. */
export const LIVE_PORT_DEFAULT = 4100;

/**
 * The shared secret between the API and the worker for the in-app recorder, derived from the install's
 * ENCRYPTION_KEY so nobody has to configure a second secret. Without a key (development only) a fixed value is used.
 */
export function liveToken(encryptionKey: string | undefined): string {
  return createHash('sha256')
    .update(`flowtest-live:${encryptionKey ?? 'development'}`)
    .digest('hex');
}

export function sameToken(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
