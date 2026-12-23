/** Headers that carry a sign-in. Their values are never kept, known secret or not. */
export const SECRET_HEADERS =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Every way a secret can be written in what a browser sends or stores: as it is, in an address or a form
 * body, inside JSON or HTML, or in base64. The longest come first, so none is cut short by another.
 */
export function secretForms(secrets: string[]): string[] {
  const forms = new Set<string>();
  for (const s of secrets) {
    if (s.length < 3) continue;
    forms.add(s);
    forms.add(JSON.stringify(s).slice(1, -1));
    forms.add(escapeHtml(s));
    forms.add(new URLSearchParams({ s }).toString().slice(2));
    try {
      forms.add(encodeURIComponent(s));
    } catch {
      // Half of a surrogate pair cannot be written in an address.
    }
    // Very short ones would match unrelated text.
    if (s.length >= 6) forms.add(Buffer.from(s).toString('base64').replace(/=+$/, ''));
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

export function maskForms(text: string, forms: string[]): string {
  let out = text;
  for (const f of forms) if (out.includes(f)) out = out.split(f).join('***');
  return out;
}

/** Replaces every secret in a text with ***, however it is written. */
export const maskSecrets = (text: string, secrets: string[]) =>
  maskForms(text, secretForms(secrets));
