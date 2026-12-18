import { tryCustomCode, TryCustomError } from '@flowtest/playwright-adapter';
import { CustomInputsSchema } from '@flowtest/test-format';
import { checkTarget } from '@flowtest/server-kit';
import { z } from 'zod';
import type { WorkerEnv as Env } from './config.js';
import { LiveError } from './live.js';

const Input = z.object({
  url: z.string().url(),
  code: z.string().min(1).max(20_000),
  inputs: z.record(z.string(), z.string().max(2000)).default({}),
  inputDefs: CustomInputsSchema.default([]),
  testIdAttribute: z.string().min(1).max(60).default('data-testid'),
});

/** At most this many "Test this step" runs at once on one worker. */
const MAX_AT_ONCE = 2;
let busy = 0;

/** "Test this step": one private browser, the code in the sandbox, closed again straight away. */
export async function tryCustom(raw: unknown, env: Env) {
  const parsed = Input.safeParse(raw);
  if (!parsed.success) throw new LiveError('Send an address, the code and its inputs.', 400);
  if (busy >= MAX_AT_ONCE)
    throw new LiveError('The worker is busy testing other steps. Try again in a few seconds.', 429);
  const policy = { blockPrivate: env.BLOCK_PRIVATE_TARGETS, allowHosts: env.TARGET_ALLOW_HOSTS };
  const first = await checkTarget(parsed.data.url, policy);
  if (!first.ok) throw new LiveError(first.reason, 400);
  busy++;
  try {
    return await tryCustomCode({
      url: parsed.data.url,
      code: parsed.data.code,
      inputs: parsed.data.inputs,
      inputDefs: parsed.data.inputDefs,
      testIdAttribute: parsed.data.testIdAttribute,
      allowedHosts: env.LIVE_ALLOWED_HOSTS,
      headless: env.HEADLESS,
      ...(env.FLOWTEST_BROWSER_PATH ? { executablePath: env.FLOWTEST_BROWSER_PATH } : {}),
      checkUrl: async (u) => (await checkTarget(u, policy)).ok,
    });
  } catch (e) {
    if (e instanceof TryCustomError) throw new LiveError(e.message, 400);
    throw e;
  } finally {
    busy--;
  }
}
