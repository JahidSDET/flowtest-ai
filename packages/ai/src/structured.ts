import type { z } from 'zod';
import { AiError } from './errors.js';
import type { AiProvider, AiRequest, AiUsage } from './types.js';

/** Finds the JSON in an answer: a whole answer, a fenced block, or the first object or array. */
export function extractJson(text: string): unknown {
  const candidates = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence?.[1]) candidates.push(fence[1].trim());
  const first = text.search(/[[{]/);
  if (first >= 0) {
    const close = text[first] === '{' ? '}' : ']';
    const last = text.lastIndexOf(close);
    if (last > first) candidates.push(text.slice(first, last + 1));
  }
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try the next shape */
    }
  }
  throw new AiError('invalid_output', 'The AI answer was not in the expected format.');
}

export type StructuredResult<T> = { value: T; usage: AiUsage; model: string; attempts: number };

/**
 * Asks for JSON, checks it against a schema and, if it does not fit, asks once more with the problems
 * listed. Output that still does not fit is an error: nothing unchecked is ever returned.
 */
export async function completeJson<T>(
  provider: AiProvider,
  schema: z.ZodType<T>,
  req: AiRequest,
): Promise<StructuredResult<T>> {
  const usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
  let messages = req.messages;
  let model = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await provider.complete({ ...req, messages });
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    model = res.model;
    let problem: string;
    try {
      const parsed = schema.safeParse(extractJson(res.text));
      if (parsed.success) return { value: parsed.data, usage, model, attempts: attempt };
      problem = parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`)
        .join('; ');
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      problem = 'the answer was not valid JSON';
    }
    messages = [
      ...req.messages,
      { role: 'assistant', content: res.text },
      {
        role: 'user',
        content: `That answer did not match the required format (${problem}). Reply again with only the corrected JSON.`,
      },
    ];
  }
  throw new AiError(
    'invalid_output',
    'The AI answer did not fit the expected format, even after a second try. Try again, or rephrase your request.',
  );
}
