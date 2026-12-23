import { ApiSendError, sendApiRequest, saveFromResponse } from '@flowtest/playwright-adapter';
import { StepSchema } from '@flowtest/test-format';
import { targetGuard, type TargetPolicy } from '@flowtest/server-kit';
import { z } from 'zod';

const Input = z.object({
  step: StepSchema,
  baseUrl: z.string(),
  variables: z.record(z.string(), z.string()),
  secrets: z.array(z.string()),
  headerRules: z
    .array(
      z.object({
        name: z.string(),
        action: z.enum(['set', 'remove']),
        value: z.string(),
        appliesTo: z.enum(['site', 'all']),
      }),
    )
    .default([]),
});

/** The quick "Send" in the editor: one request, from the worker's network, nothing stored. */
export async function trySendApi(raw: unknown, policy: TargetPolicy) {
  const input = Input.parse(raw);
  const step = input.step;
  if (step.type !== 'apiRequest') throw new Error('Send an API request step.');
  const variables = { ...input.variables };
  try {
    const ex = await sendApiRequest(step, {
      baseUrl: input.baseUrl,
      variables,
      secrets: input.secrets,
      timeoutMs: 20_000,
      headerRules: input.headerRules,
      checkUrl: targetGuard(policy),
    });
    const saved: Record<string, string> = {};
    let error: string | null = null;
    try {
      saveFromResponse(step, ex, variables);
      for (const s of step.save) saved[s.variable] = variables[s.variable] ?? '';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    return { record: ex.record, error, saved };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      record:
        e instanceof ApiSendError
          ? { request: e.partial.record, durationMs: e.partial.durationMs }
          : null,
      error: mask(message, input.secrets),
      saved: {},
    };
  }
}

function mask(text: string, secrets: string[]) {
  let out = text;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join('***');
  return out;
}
