import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { maskForms, secretForms, SECRET_HEADERS } from './mask.js';

/** What a page snapshot needs to look right. Any other response is data from the site. */
const LOOKS = /^(text\/css|image\/|font\/|application\/(x-)?font)/i;

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === 'object' && x !== null;

/** Masks every text in a trace entry, and drops the value of every sign-in header and cookie. */
function clean(value: unknown, forms: string[]): unknown {
  if (typeof value === 'string') return maskForms(value, forms);
  if (Array.isArray(value)) return value.map((x) => clean(x, forms));
  if (!isObject(value)) return value;
  if (typeof value.name === 'string' && 'value' in value && SECRET_HEADERS.test(value.name))
    return { ...value, value: '***' };
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (SECRET_HEADERS.test(k) && typeof v === 'string') return [k, '***'];
      if (k === 'cookies' && Array.isArray(v))
        return [k, v.map((c) => (isObject(c) ? { ...c, value: '***' } : c))];
      return [maskForms(k, forms), clean(v, forms)];
    }),
  );
}

/**
 * Makes a Playwright trace safe to store and share. Playwright writes down everything it sees: typed
 * passwords, request headers, form bodies and whole responses. This rewrites the zip with the secrets
 * replaced by ***, and without the pictures FlowTest takes for its own replay in the list of actions.
 *
 * Throws when the trace cannot be read; the caller must then drop it, never store it as it was.
 */
export function maskTrace(
  zip: Uint8Array,
  secrets: string[],
  opts: { keepBodies: boolean },
): Buffer {
  const files = unzipSync(zip);
  const forms = secretForms(secrets);
  // Files are searched byte by byte, so any text encoding that keeps ASCII works and pictures survive.
  const byteForms = forms.map((f) => Buffer.from(f).toString('latin1'));
  const own = new Set<unknown>();
  const dropped = new Set<string>();
  const needed = new Set<string>();
  const out: Record<string, Uint8Array> = {};
  const isLog = (name: string) => /\.(trace|network|stacks)$/.test(name);

  for (const [name, bytes] of Object.entries(files)) {
    if (!isLog(name)) continue;
    const lines: string[] = [];
    for (const line of strFromU8(bytes).split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as Json;
      if (entry.type === 'before' && /^(screenshot|boundingBox)$/.test(String(entry.method)))
        own.add(entry.callId);
      if (/^(before|input|after|log)$/.test(String(entry.type)) && own.has(entry.callId)) continue;
      const response = isObject(entry.snapshot) ? entry.snapshot.response : undefined;
      const content = isObject(response) ? response.content : undefined;
      // Web socket messages are kept the same way, in a file of their own.
      if (isObject(content) && typeof content._file === 'string') {
        if (opts.keepBodies || LOOKS.test(String(content.mimeType))) needed.add(content._file);
        else {
          dropped.add(content._file);
          delete content._file;
        }
      }
      lines.push(JSON.stringify(clean(entry, forms)));
    }
    out[name] = strToU8(lines.join('\n') + '\n');
  }
  for (const [name, bytes] of Object.entries(files)) {
    if (isLog(name)) continue;
    if (dropped.has(name) && !needed.has(name)) continue;
    const text = Buffer.from(bytes).toString('latin1');
    const masked = maskForms(text, byteForms);
    out[name] = masked === text ? bytes : Buffer.from(masked, 'latin1');
  }
  return Buffer.from(zipSync(out, { level: 6 }));
}
