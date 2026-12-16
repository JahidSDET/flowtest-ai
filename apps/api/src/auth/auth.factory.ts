import { trustedOrigins } from '../common/csrf.js';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { PrismaClient } from '@flowtest/db';
import type { Env } from '../config.js';

/** Reset links created for admins to copy. Email delivery is optional per install, so links are captured here. */
export const resetLinks = new Map<string, string>();

export type AuthHooks = {
  onSignIn: (userId: string) => Promise<void>;
  onPasswordReset: (userId: string) => Promise<void>;
};

export function createAuth(prisma: PrismaClient, env: Env, hooks: AuthHooks) {
  const origins = trustedOrigins(env);
  return betterAuth({
    appName: 'FlowTest',
    baseURL: env.APP_URL,
    basePath: '/api/v1/auth',
    secret: env.BETTER_AUTH_SECRET ?? 'dev-only-secret-change-me-please-0123456789',
    trustedOrigins: origins,
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      // No open signup: accounts come from the install wizard or an invitation.
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60 * 24,
      sendResetPassword: async ({ user, url }) => {
        resetLinks.set(user.email.toLowerCase(), url);
      },
      onPasswordReset: async ({ user }) => hooks.onPasswordReset(user.id),
    },
    // "Remember me" sessions last 30 days and renew daily while in use; without it the cookie ends with the browser session.
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: {
      enabled: env.NODE_ENV !== 'test',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 5 },
        '/reset-password': { window: 60, max: 10 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-forwarded-for'] },
      // Cookies the browser's scripts cannot read, and never sent along with cross-site requests.
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    databaseHooks: {
      session: { create: { after: async (session) => hooks.onSignIn(session.userId) } },
    },
  });
}
export type Auth = ReturnType<typeof createAuth>;
