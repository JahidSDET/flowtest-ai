import { lookAtPage, LookError } from '@flowtest/playwright-adapter';
import { VIEWPORT_SIZES, phoneOf, LookAtPageSchema } from '@flowtest/contracts';
import { checkTarget } from '@flowtest/server-kit';
import { z } from 'zod';
import type { WorkerEnv as Env } from './config.js';
import { LiveError } from './live.js';

const Input = z.object({
  url: z.string().url(),
  viewport: LookAtPageSchema.shape.viewport,
  testIdAttribute: z.string().min(1).max(60).default('data-testid'),
});

/** At most this many page looks at once on one worker, so a busy chat cannot starve test runs. */
const MAX_AT_ONCE = 2;
let busy = 0;

/** "Claude looks at a page": one private browser, read only, closed again straight away. */
export async function look(raw: unknown, env: Env) {
  const parsed = Input.safeParse(raw);
  if (!parsed.success) throw new LiveError('Send a full web address and a screen size.', 400);
  if (busy >= MAX_AT_ONCE) {
    throw new LiveError(
      'The worker is busy looking at other pages. Try again in a few seconds.',
      429,
    );
  }
  const policy = { blockPrivate: env.BLOCK_PRIVATE_TARGETS, allowHosts: env.TARGET_ALLOW_HOSTS };
  const first = await checkTarget(parsed.data.url, policy);
  if (!first.ok) throw new LiveError(first.reason, 400);
  busy++;
  try {
    return await lookAtPage({
      url: parsed.data.url,
      viewport: VIEWPORT_SIZES[parsed.data.viewport],
      ...(phoneOf(parsed.data.viewport) ? { phone: phoneOf(parsed.data.viewport)!.name } : {}),
      testIdAttribute: parsed.data.testIdAttribute,
      allowedHosts: env.LIVE_ALLOWED_HOSTS,
      headless: env.HEADLESS,
      ...(env.FLOWTEST_BROWSER_PATH ? { executablePath: env.FLOWTEST_BROWSER_PATH } : {}),
      checkUrl: async (u) => (await checkTarget(u, policy)).ok,
    });
  } catch (e) {
    if (e instanceof LookError) throw new LiveError(e.message, 400);
    throw e;
  } finally {
    busy--;
  }
}
