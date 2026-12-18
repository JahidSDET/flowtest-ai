import type { Step } from '@flowtest/test-format';

type Request = Extract<Step, { type: 'apiRequest' }>;
/** A request read from cURL or Postman, ready to become an "apiRequest" step. */
export type ParsedRequest = Omit<Request, 'id' | 'type'>;

export class CollectionError extends Error {}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;
type Method = (typeof METHODS)[number];
const asMethod = (m: string | undefined, fallback: Method): Method => {
  const up = (m ?? '').toUpperCase();
  return (METHODS as readonly string[]).includes(up) ? (up as Method) : fallback;
};

/** Splits a shell command into words, honoring quotes, $'..' strings and backslash line breaks. */
export function shellWords(text: string): string[] {
  const src = text.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ');
  const words: string[] = [];
  let cur = '';
  let has = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === "'" || c === '"') {
      const dollar = c === "'" && src[i - 1] === '$' && cur.endsWith('$');
      if (dollar) cur = cur.slice(0, -1);
      has = true;
      i++;
      for (; i < src.length && src[i] !== c; i++) {
        if (c === '"' && src[i] === '\\' && i + 1 < src.length) {
          const n = src[++i]!;
          cur += n === 'n' && dollar ? '\n' : '"\\$`'.includes(n) ? n : `\\${n}`;
        } else if (dollar && src[i] === '\\' && i + 1 < src.length) {
          const n = src[++i]!;
          cur += n === 'n' ? '\n' : n === 't' ? '\t' : n;
        } else cur += src[i];
      }
    } else if (/\s/.test(c)) {
      if (has || cur) words.push(cur);
      cur = '';
      has = false;
    } else if (c === '\\' && i + 1 < src.length) {
      cur += src[++i];
      has = true;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur) words.push(cur);
  return words;
}

function splitUrl(raw: string): { url: string; query: { name: string; value: string }[] } {
  const hash = raw.indexOf('#');
  const noHash = hash >= 0 ? raw.slice(0, hash) : raw;
  const q = noHash.indexOf('?');
  if (q < 0) return { url: noHash, query: [] };
  const query: { name: string; value: string }[] = [];
  for (const part of noHash.slice(q + 1).split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const dec = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    query.push({
      name: dec(eq < 0 ? part : part.slice(0, eq)),
      value: eq < 0 ? '' : dec(part.slice(eq + 1)),
    });
  }
  return { url: noHash.slice(0, q), query };
}

/** Reads one "curl ..." command, as copied from a browser's network tab or API docs. */
export function parseCurl(command: string): ParsedRequest {
  const words = shellWords(command.trim());
  if (words[0] !== 'curl')
    throw new CollectionError(
      'This does not start with "curl". Copy the whole command, including the word curl.',
    );
  let method: string | undefined;
  let rawUrl: string | undefined;
  const headers: { name: string; value: string }[] = [];
  const data: string[] = [];
  let json = false;
  let user: string | undefined;
  const forms: string[] = [];
  const take = (i: number) => words[i + 1] ?? '';
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    const eq = w.startsWith('--') ? w.indexOf('=') : -1;
    const flag = eq > 0 ? w.slice(0, eq) : w;
    const inline = eq > 0 ? w.slice(eq + 1) : undefined;
    const value = () => inline ?? (i++, take(i - 1));
    switch (flag) {
      case '-X':
      case '--request':
        method = value();
        break;
      case '-H':
      case '--header': {
        const h = value();
        const c = h.indexOf(':');
        if (c > 0) headers.push({ name: h.slice(0, c).trim(), value: h.slice(c + 1).trim() });
        break;
      }
      case '-d':
      case '--data':
      case '--data-raw':
      case '--data-binary':
      case '--data-ascii':
      case '--data-urlencode':
        data.push(value());
        break;
      case '--json':
        data.push(value());
        json = true;
        break;
      case '-F':
      case '--form':
        forms.push(value());
        break;
      case '-u':
      case '--user':
        user = value();
        break;
      case '--url':
        rawUrl = value();
        break;
      case '-G':
      case '--get':
        method = 'GET';
        break;
      case '-I':
      case '--head':
        method = 'HEAD';
        break;
      case '-A':
      case '--user-agent': {
        headers.push({ name: 'user-agent', value: value() });
        break;
      }
      case '-b':
      case '--cookie':
        headers.push({ name: 'cookie', value: value() });
        break;
      case '-e':
      case '--referer':
        headers.push({ name: 'referer', value: value() });
        break;
      case '-o':
      case '--output':
      case '-m':
      case '--max-time':
      case '--connect-timeout':
      case '--proxy':
      case '-x':
      case '--cacert':
      case '--cert':
      case '--key':
        value();
        break;
      default:
        if (!w.startsWith('-') && !rawUrl) rawUrl = w;
    }
  }
  if (!rawUrl) throw new CollectionError('No web address was found in the cURL command.');
  if (forms.length)
    throw new CollectionError(
      'File uploads (-F) are not supported yet. Remove the -F parts, or send the file another way.',
    );
  const { url, query } = splitUrl(rawUrl);
  const hasBody = data.length > 0;
  const m = asMethod(method, hasBody ? 'POST' : 'GET');
  const out: ParsedRequest = { method: m, url, headers: [], query, save: [] };
  let auth: ParsedRequest['auth'];
  for (const h of headers) {
    const lower = h.name.toLowerCase();
    if (lower === 'authorization') {
      const bearer = /^bearer\s+(.+)$/i.exec(h.value);
      if (bearer) auth = { kind: 'bearer', token: bearer[1]! };
      else out.headers.push(h);
    } else out.headers.push(h);
  }
  if (user !== undefined && !auth) {
    const c = user.indexOf(':');
    auth = {
      kind: 'basic',
      username: c < 0 ? user : user.slice(0, c),
      password: c < 0 ? '' : user.slice(c + 1),
    };
  }
  if (auth) out.auth = auth;
  if (hasBody && m !== 'GET' && m !== 'HEAD') {
    const content = data.join('&');
    const ct = out.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
    let kind: 'json' | 'form' | 'text' = 'text';
    if (json || /json/i.test(ct)) kind = 'json';
    else if (/x-www-form-urlencoded/i.test(ct) || ct === '')
      kind = ct === '' ? guess(content) : 'form';
    if (kind === 'json') {
      try {
        JSON.parse(content);
      } catch {
        kind = 'text';
      }
    }
    // The body kind sets the content type, so a matching header is not repeated.
    out.headers = out.headers.filter(
      (h) =>
        !(
          h.name.toLowerCase() === 'content-type' &&
          ((kind === 'json' && /json/i.test(h.value)) ||
            (kind === 'form' && /x-www-form-urlencoded/i.test(h.value)))
        ),
    );
    out.body = { kind, content: kind === 'form' ? content.split('&').join('\n') : content };
  } else if (hasBody && m === 'GET') {
    for (const d of data)
      for (const p of d.split('&')) {
        const eq = p.indexOf('=');
        if (p)
          out.query.push({
            name: eq < 0 ? p : p.slice(0, eq),
            value: eq < 0 ? '' : p.slice(eq + 1),
          });
      }
  }
  return out;
}

function guess(content: string): 'json' | 'form' | 'text' {
  const t = content.trim();
  if (t.startsWith('{') || t.startsWith('[')) return 'json';
  return /^[^=\s&]+=[^&]*(&[^=\s&]+=[^&]*)*$/.test(t) ? 'form' : 'text';
}

// ---- Postman ----

export interface CollectionItem {
  name: string;
  request: ParsedRequest;
}
export interface CollectionFolder {
  name: string;
  items: CollectionItem[];
  folders: CollectionFolder[];
}
export interface ParsedCollection {
  name: string;
  root: CollectionFolder;
  /** Names of collection variables, so the person can set them on an environment. */
  variables: string[];
  /** Requests skipped, with the reason in plain words. */
  skipped: { name: string; reason: string }[];
  /** How many requests carried test or pre-request scripts, which are not imported. */
  scripts: number;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

function postmanUrl(u: unknown): { url: string; query: { name: string; value: string }[] } {
  if (typeof u === 'string') return splitUrl(u);
  if (!isObj(u)) return { url: '', query: [] };
  const query = list(u.query)
    .filter(isObj)
    .filter((q) => q.disabled !== true && str(q.key))
    .map((q) => ({ name: str(q.key), value: str(q.value) }));
  let raw = str(u.raw);
  if (raw) raw = splitUrl(raw).url;
  else {
    const host = Array.isArray(u.host) ? u.host.map(str).join('.') : str(u.host);
    const path = Array.isArray(u.path) ? u.path.map(str).join('/') : str(u.path);
    const proto = str(u.protocol);
    raw = `${proto ? `${proto}://` : ''}${host}${path ? `/${path.replace(/^\//, '')}` : ''}`;
  }
  return { url: raw, query };
}

function postmanRequest(r: Obj): ParsedRequest | string {
  const { url, query } = postmanUrl(r.url);
  if (!url) return 'it has no web address';
  const out: ParsedRequest = {
    method: asMethod(str(r.method), 'GET'),
    url,
    headers: list(r.header)
      .filter(isObj)
      .filter((h) => h.disabled !== true && str(h.key))
      .map((h) => ({ name: str(h.key), value: str(h.value) })),
    query,
    save: [],
  };
  const body = isObj(r.body) ? r.body : undefined;
  if (body && out.method !== 'GET' && out.method !== 'HEAD') {
    if (body.mode === 'raw') {
      const lang =
        isObj(body.options) && isObj(body.options.raw) ? str(body.options.raw.language) : '';
      const content = str(body.raw);
      let kind: 'json' | 'text' = lang === 'json' ? 'json' : 'text';
      if (kind === 'json') {
        // {{variables}} inside JSON may make it invalid until they are filled in; keep it as JSON text only when it parses.
        try {
          JSON.parse(content.replace(/\{\{\s*[\w.-]+\s*\}\}/g, '1'));
        } catch {
          kind = 'text';
        }
      }
      if (kind === 'text' && lang === 'json')
        out.headers.push({ name: 'content-type', value: 'application/json' });
      out.body = { kind, content };
    } else if (body.mode === 'urlencoded') {
      out.body = {
        kind: 'form',
        content: list(body.urlencoded)
          .filter(isObj)
          .filter((p) => p.disabled !== true)
          .map((p) => `${str(p.key)}=${str(p.value)}`)
          .join('\n'),
      };
    } else if (body.mode === 'formdata' || body.mode === 'file' || body.mode === 'graphql') {
      return `its body type "${str(body.mode)}" is not supported yet`;
    }
  }
  const auth = isObj(r.auth) ? r.auth : undefined;
  if (auth) {
    const pairs = (key: string) =>
      Object.fromEntries(
        list(auth[key])
          .filter(isObj)
          .map((p) => [str(p.key), str(p.value)]),
      );
    if (auth.type === 'bearer') out.auth = { kind: 'bearer', token: pairs('bearer').token ?? '' };
    else if (auth.type === 'basic') {
      const b = pairs('basic');
      out.auth = { kind: 'basic', username: b.username ?? '', password: b.password ?? '' };
    } else if (auth.type === 'apikey') {
      const k = pairs('apikey');
      out.auth = {
        kind: 'apiKey',
        name: k.key ?? 'x-api-key',
        value: k.value ?? '',
        in: k.in === 'query' ? 'query' : 'header',
      };
    }
  }
  return out;
}

/** Reads a Postman collection (v2.0 or v2.1 JSON). Folders stay folders; scripts are skipped. */
export function parsePostman(text: string): ParsedCollection {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new CollectionError(
      'This file is not valid JSON. Export the collection from Postman as "Collection v2.1" and try again.',
    );
  }
  if (!isObj(doc) || !Array.isArray(doc.item) || !isObj(doc.info))
    throw new CollectionError(
      'This is not a Postman collection (it has no "info" and "item"). Export it from Postman as "Collection v2.1".',
    );
  const skipped: ParsedCollection['skipped'] = [];
  let scripts = 0;
  let count = 0;
  const walk = (items: unknown[], name: string, depth: number): CollectionFolder => {
    const folder: CollectionFolder = { name, items: [], folders: [] };
    for (const raw of items) {
      if (!isObj(raw)) continue;
      const n = str(raw.name) || 'Untitled';
      if (Array.isArray(raw.item)) {
        if (depth < 6) folder.folders.push(walk(raw.item, n, depth + 1));
        else skipped.push({ name: n, reason: 'folders are nested too deeply' });
        continue;
      }
      if (!isObj(raw.request)) continue;
      if (list(raw.event).length) scripts++;
      const r = postmanRequest(raw.request);
      if (typeof r === 'string') skipped.push({ name: n, reason: r });
      else if (count >= 2000)
        skipped.push({ name: n, reason: 'only the first 2000 requests are imported' });
      else {
        count++;
        folder.items.push({ name: n, request: r });
      }
    }
    return folder;
  };
  const name = str((doc.info as Obj).name) || 'Imported collection';
  const root = walk(doc.item, name, 0);
  const variables = list(doc.variable)
    .filter(isObj)
    .map((v) => str(v.key))
    .filter(Boolean);
  return { name, root, variables, skipped, scripts };
}
