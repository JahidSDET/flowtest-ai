import type { Step } from '@flowtest/test-format';

export type ApiRequestStep = Extract<Step, { type: 'apiRequest' }>;
export type ApiAssertStep = Extract<Step, { type: 'apiAssert' }>;

/** What is kept of a request and its response for the run page. Secrets are already masked. */
export interface ApiRecord {
  request: { method: string; url: string; headers: Record<string, string>; body?: string };
  response?: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string;
    truncated: boolean;
  };
  durationMs: number;
}

/** The full exchange a later check can look at (the response body is capped at 1 MB). */
export interface ApiExchange {
  record: ApiRecord;
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  durationMs: number;
}

/** How much of a body is kept for the run page. */
export const MAX_RECORDED_BODY = 20_000;
const MAX_READ_BYTES = 1_000_000;
const SECRET_HEADERS = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key)$/i;

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const fill = (s: string, vars: Record<string, string>) =>
  s.replace(VAR, (whole, name: string) => vars[name] ?? whole);

export function maskText(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join('***');
  return out;
}

export interface SendOptions {
  baseUrl: string;
  variables: Record<string, string>;
  secrets: string[];
  timeoutMs: number;
  /** Returns null to allow an address or a reason to refuse it. Asked for the first address and every redirect. */
  checkUrl?: (url: string) => Promise<string | null>;
}

/** Sends one API request step. Throws a plain-language error when nothing came back. */
export async function sendApiRequest(
  step: ApiRequestStep,
  opts: SendOptions,
): Promise<ApiExchange> {
  const v = (s: string) => fill(s, opts.variables);
  let url: URL;
  try {
    url = new URL(v(step.url), opts.baseUrl);
  } catch {
    throw new Error(
      `"${maskText(v(step.url), opts.secrets)}" is not a web address. Start it with http:// or https://, or use a path like /users with a base URL set for the environment.`,
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('API steps only use http:// and https:// addresses.');
  for (const q of step.query) url.searchParams.append(v(q.name), v(q.value));
  const headers: Record<string, string> = {};
  for (const h of step.headers) headers[v(h.name).toLowerCase()] = v(h.value);
  const auth = step.auth;
  if (auth?.kind === 'bearer') headers['authorization'] = `Bearer ${v(auth.token)}`;
  else if (auth?.kind === 'basic')
    headers['authorization'] =
      `Basic ${Buffer.from(`${v(auth.username)}:${v(auth.password)}`).toString('base64')}`;
  else if (auth?.kind === 'apiKey') {
    if (auth.in === 'query') url.searchParams.set(v(auth.name), v(auth.value));
    else headers[v(auth.name).toLowerCase()] = v(auth.value);
  }
  let body: string | undefined;
  if (step.body && step.method !== 'GET' && step.method !== 'HEAD') {
    const content = v(step.body.content);
    if (step.body.kind === 'json') {
      try {
        JSON.parse(content);
      } catch {
        throw new Error(
          'The request body is not valid JSON. Check the commas and quotes, or choose "Text" for the body type.',
        );
      }
      body = content;
      headers['content-type'] ??= 'application/json';
    } else if (step.body.kind === 'form') {
      const form = new URLSearchParams();
      for (const line of content.split(/\r?\n/)) {
        const i = line.indexOf('=');
        if (line.trim() && i > 0) form.append(line.slice(0, i).trim(), line.slice(i + 1));
      }
      body = form.toString();
      headers['content-type'] ??= 'application/x-www-form-urlencoded';
    } else {
      body = content;
      headers['content-type'] ??= 'text/plain';
    }
  }

  const shownHeaders = (h: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(h).map(([k, val]) => [
        k,
        SECRET_HEADERS.test(k) ? '***' : maskText(val, opts.secrets),
      ]),
    );
  const request: ApiRecord['request'] = {
    method: step.method,
    url: maskText(url.toString(), opts.secrets),
    headers: shownHeaders(headers),
    ...(body !== undefined
      ? { body: maskText(body, opts.secrets).slice(0, MAX_RECORDED_BODY) }
      : {}),
  };
  const started = Date.now();
  let res: Response;
  try {
    // Redirects are followed by hand so every hop can be checked against the address policy.
    let target = url;
    let method: string = step.method;
    let payload = body;
    for (let hop = 0; ; hop++) {
      const refused = await opts.checkUrl?.(target.toString());
      if (refused) throw new Error(refused);
      res = await fetch(target, {
        method,
        headers,
        ...(payload !== undefined ? { body: payload } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, opts.timeoutMs)),
      });
      const next = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !next) break;
      if (hop >= 5) throw new Error('too many redirects');
      target = new URL(next, target);
      if (target.protocol !== 'http:' && target.protocol !== 'https:')
        throw new Error('the server redirected to an address that is not http or https');
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        payload = undefined;
      }
    }
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    const why = timedOut
      ? `no answer within ${Math.round(opts.timeoutMs / 1000)} seconds`
      : reason(e);
    throw new ApiSendError(
      `The request to ${request.url} failed: ${maskText(String(why), opts.secrets)}. Check the address, that the service is running, and that the worker can reach it.`,
      { record: request, durationMs: Date.now() - started },
    );
  }
  const raw = Buffer.from(await res.arrayBuffer());
  const durationMs = Date.now() - started;
  const bodyText = raw.subarray(0, MAX_READ_BYTES).toString('utf8');
  const resHeaders: Record<string, string> = {};
  res.headers.forEach((val, key) => (resHeaders[key] = val));
  const masked = maskText(bodyText, opts.secrets);
  return {
    status: res.status,
    headers: resHeaders,
    bodyText,
    durationMs,
    record: {
      request,
      durationMs,
      response: {
        status: res.status,
        statusText: res.statusText,
        headers: shownHeaders(resHeaders),
        body: masked.slice(0, MAX_RECORDED_BODY),
        truncated: masked.length > MAX_RECORDED_BODY || raw.length > MAX_READ_BYTES,
      },
    },
  };
}

/** The request went out but nothing came back; keeps what was sent for the run page. */
export class ApiSendError extends Error {
  constructor(
    message: string,
    readonly partial: { record: ApiRecord['request']; durationMs: number },
  ) {
    super(message);
    this.name = 'ApiSendError';
  }
}

/** Reads a value from parsed JSON with paths like $.data.items[0].id or $['a b']. */
export function readJsonPath(data: unknown, path: string): { found: boolean; value?: unknown } {
  const p = path.trim();
  if (p === '' || p === '$') return { found: true, value: data };
  const tokens: (string | number)[] = [];
  const re = /\.([A-Za-z_$][\w$-]*)|\[(\d+)\]|\[(?:'([^']*)'|"([^"]*)")\]/y;
  let i = p.startsWith('$') ? 1 : 0;
  if (i === 0 && !p.startsWith('.')) tokens.push(...p.split('.'));
  else {
    re.lastIndex = i;
    while (i < p.length) {
      re.lastIndex = i;
      const m = re.exec(p);
      if (!m)
        throw new Error(`"${path}" is not a valid path. Use something like $.data.items[0].id.`);
      if (m[1] !== undefined) tokens.push(m[1]);
      else if (m[2] !== undefined) tokens.push(Number(m[2]));
      else tokens.push(m[3] ?? m[4] ?? '');
      i = re.lastIndex;
    }
  }
  let cur: unknown = data;
  for (const t of tokens) {
    if (cur === null || typeof cur !== 'object') return { found: false };
    if (typeof t === 'number') {
      if (!Array.isArray(cur) || t >= cur.length) return { found: false };
      cur = cur[t];
    } else {
      const key = Array.isArray(cur) && /^\d+$/.test(t) ? Number(t) : t;
      if (!Object.prototype.hasOwnProperty.call(cur, key)) return { found: false };
      cur = (cur as Record<string | number, unknown>)[key];
    }
  }
  return { found: true, value: cur };
}

const asText = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x));

function parseBody(ex: ApiExchange): unknown {
  try {
    return JSON.parse(ex.bodyText);
  } catch {
    throw new Error(
      'The response is not JSON, so it has no values to read by path. Check the status and the Content-Type header first.',
    );
  }
}

/** Saves values from the response into variables. Throws when a value is missing. */
export function saveFromResponse(
  step: ApiRequestStep,
  ex: ApiExchange,
  vars: Record<string, string>,
): void {
  for (const s of step.save) {
    if (s.from === 'status') vars[s.variable] = String(ex.status);
    else if (s.from === 'header') {
      const val = ex.headers[s.path.toLowerCase()];
      if (val === undefined)
        throw new Error(
          `The response has no "${s.path}" header, so {{${s.variable}}} could not be saved.`,
        );
      vars[s.variable] = val;
    } else {
      const r = readJsonPath(parseBody(ex), s.path);
      if (!r.found || r.value === undefined)
        throw new Error(
          `The response has nothing at ${s.path}, so {{${s.variable}}} could not be saved.`,
        );
      vars[s.variable] = asText(r.value);
    }
  }
}

/** Checks the last response. Throws a plain-language error when the check fails. */
export function assertApi(
  step: ApiAssertStep,
  ex: ApiExchange | undefined,
  vars: Record<string, string>,
): void {
  if (!ex)
    throw new Error(
      'There is no response to check yet. Add a "Send request" step before this one.',
    );
  const expected = fill(step.expected, vars);
  let label: string;
  let found = true;
  let value: unknown;
  switch (step.check) {
    case 'status':
      label = 'The response status';
      value = ex.status;
      break;
    case 'responseTime':
      label = 'The response time';
      value = ex.durationMs;
      break;
    case 'header': {
      label = `The "${step.path}" header`;
      value = ex.headers[fill(step.path, vars).toLowerCase()];
      found = value !== undefined;
      break;
    }
    case 'jsonPath': {
      label = step.path ? `The value at ${step.path}` : 'The response body';
      const r = readJsonPath(parseBody(ex), fill(step.path, vars));
      found = r.found;
      value = r.value;
      break;
    }
  }
  const shown = found ? asText(value) : 'missing';
  switch (step.compare) {
    case 'exists':
      if (!found) throw new Error(`${label} is missing. Check the request, or the path.`);
      return;
    case 'equals':
      if (!found || asText(value) !== expected)
        throw new Error(`${label} is ${shown}, but it should be ${expected}.`);
      return;
    case 'contains':
      if (!found || !asText(value).includes(expected))
        throw new Error(`${label} is ${shown}, which does not contain ${expected}.`);
      return;
    case 'lessThan':
      if (!found || !(Number(value) < Number(expected)))
        throw new Error(`${label} is ${shown}, but it should be less than ${expected}.`);
      return;
  }
}

function reason(e: unknown): string {
  const cause = (e as { cause?: { code?: string; errors?: { code?: string }[]; message?: string } })
    .cause;
  const code = cause?.code ?? cause?.errors?.find((x) => x.code)?.code;
  const text: Record<string, string> = {
    ECONNREFUSED: 'the connection was refused',
    ENOTFOUND: 'the host name was not found',
    ECONNRESET: 'the connection was closed',
  };
  return (
    (code && text[code]) || code || cause?.message || (e instanceof Error ? e.message : String(e))
  );
}
