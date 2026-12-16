/** Only these schemes may become a clickable link or an image address. `javascript:` and `data:` text never do. */
const ALLOWED = new Set(['http:', 'https:']);

/** Returns the address when it is a plain web address, else undefined. Relative paths on this site are fine. */
export function safeUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\')) return v;
  try {
    const u = new URL(v);
    return ALLOWED.has(u.protocol) ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
