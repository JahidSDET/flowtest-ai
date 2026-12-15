import { AiError, errorForException, errorForStatus } from './errors.js';

/** POSTs JSON and returns the parsed answer. Turns every failure into an AiError with a plain message. */
export async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    throw errorForException(e);
  }
  if (!res.ok) throw errorForStatus(res.status);
  try {
    return await res.json();
  } catch {
    throw new AiError('bad_response', 'The AI service sent an answer FlowTest could not read.');
  }
}

export const joinUrl = (base: string, path: string): string => `${base.replace(/\/+$/, '')}${path}`;
