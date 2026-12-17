/**
 * Where to go after signing in, from `?next=`. Only a path on this site is accepted, so a link cannot use the
 * sign-in page to send someone to another website.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  try {
    const u = new URL(raw, 'http://local.invalid');
    if (u.origin !== 'http://local.invalid') return '/';
    return `${u.pathname}${u.search}`;
  } catch {
    return '/';
  }
}
