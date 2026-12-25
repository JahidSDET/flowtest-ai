import { Prisma } from '@flowtest/db';
import type { Step } from '@flowtest/test-format';
import type { Deps } from './execute.js';

/** A saved browser sign-in: Playwright storage state (JSON) and the page the sign-in ended on. */
export interface SavedLoginState {
  state: string;
  url?: string;
}

/** One saved login per project and environment. */
export const loginKey = (projectId: string, environmentId: string | null) =>
  `${projectId}:${environmentId ?? 'none'}`;

const plain = (s: Step) => {
  const { id: _id, note: _note, ...rest } = s as Step & { note?: string };
  void _id;
  void _note;
  return JSON.stringify(rest);
};

/**
 * Takes the sign-in off the start of a test that starts signed in. Two cases: the test begins with
 * the same steps as the sign-in test (same step group, or the same steps typed out), or both begin with
 * the same step group. Anything else is left alone, so a test never loses a step it needs.
 */
export function dropLoginSteps(steps: Step[], signIn: Step[]): Step[] {
  if (signIn.length === 0) return steps;
  if (signIn.length <= steps.length && signIn.every((s, i) => plain(s) === plain(steps[i]!)))
    return steps.slice(signIn.length);
  const first = signIn[0]!;
  if (first.type === 'useStepGroup' && steps[0] && plain(steps[0]) === plain(first))
    return steps.slice(1);
  return steps;
}

type Db = Pick<Deps['prisma'], 'savedLogin'>;

async function readFresh(deps: Deps, db: Db, key: string): Promise<SavedLoginState | undefined> {
  const row = await db.savedLogin.findUnique({ where: { key } });
  if (!row) return undefined;
  if (Date.now() - row.savedAt.getTime() > deps.env.SAVED_LOGIN_MINUTES * 60_000) return undefined;
  try {
    const parsed = JSON.parse(deps.secrets.decrypt(row.state)) as SavedLoginState;
    return typeof parsed.state === 'string' ? parsed : undefined;
  } catch {
    return undefined; // unreadable (for example the key changed): sign in again
  }
}

/**
 * The saved login for this project and environment, signing in first when there is none or it is old.
 * Runs that start together wait for one sign-in instead of each signing in.
 */
export async function ensureLogin(
  deps: Deps,
  where: { projectId: string; environmentId: string | null },
  signIn: () => Promise<SavedLoginState>,
): Promise<SavedLoginState> {
  const key = loginKey(where.projectId, where.environmentId);
  const hit = await readFresh(deps, deps.prisma, key);
  if (hit) return hit;
  return deps.prisma.$transaction(
    async (tx) => {
      // Held until this transaction ends; the cast keeps Prisma from reading the void result.
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`);
      const again = await readFresh(deps, tx, key);
      if (again) return again;
      const made = await signIn();
      const state = deps.secrets.encrypt(JSON.stringify(made));
      await tx.savedLogin.upsert({
        where: { key },
        create: { key, projectId: where.projectId, state },
        update: { state, savedAt: new Date() },
      });
      return made;
    },
    { timeout: 180_000, maxWait: 180_000 },
  );
}

/** Saved logins older than their lifetime are deleted, so no session lingers. */
export async function purgeOldLogins(deps: Deps): Promise<number> {
  const cutoff = new Date(Date.now() - deps.env.SAVED_LOGIN_MINUTES * 60_000);
  const r = await deps.prisma.savedLogin.deleteMany({ where: { savedAt: { lt: cutoff } } });
  return r.count;
}
