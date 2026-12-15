export type KnownValue = { name: string; value: string };

/** Values shorter than this are not replaced: they would also match ordinary words. */
const MIN_LENGTH = 4;

const PATTERNS: [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer {{token}}'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '{{api_key}}'],
  [/\bft_[A-Za-z0-9_-]{16,}/g, '{{flowtest_token}}'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '{{jwt}}'],
  [
    /\b(pass(?:word|wd)?|secret|token|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;&]{3,}/gi,
    '$1$2{{redacted}}',
  ],
  [/\/\/([^\s/:@]+):[^\s/@]{3,}@/g, '//$1:{{password}}@'],
];

/**
 * Takes secrets out of text before it goes to an AI service. Known values (secret variables, install
 * secrets) become {{name}}; common token and password shapes are masked as a second line of defence.
 */
export function redact(text: string, known: readonly KnownValue[] = []): string {
  let out = text;
  const values = known
    .filter((k) => k.value.length >= MIN_LENGTH)
    .sort((a, b) => b.value.length - a.value.length);
  for (const k of values) out = out.split(k.value).join(`{{${k.name}}}`);
  for (const [re, to] of PATTERNS) out = out.replace(re, to);
  return out;
}

/** True when redaction would change the text. Useful for telling a person "we hid something". */
export const hasSensitive = (text: string, known: readonly KnownValue[] = []): boolean =>
  redact(text, known) !== text;
