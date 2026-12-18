import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { AUTH, PRISMA } from '../common/tokens.js';
import type { PrismaClient } from '@flowtest/db';
import type { Auth } from './auth.factory.js';
import { takeToken } from './token-limit.js';
import { allows, targetOf, type Target } from './token-scopes.js';

/** `token` is set when the call came with an API token: its organization and project limit. */
export type AuthUser = {
  id: string;
  name: string;
  email: string;
  token?: { id: string; organizationId: string; projectIds: string[] };
  /** The call came from the Claude connector (it names itself in X-FlowTest-Client). */
  viaClaude?: boolean;
};
type AuthedRequest = Request & { authUser?: AuthUser };

const IS_PUBLIC = 'isPublic';
/** Marks a route that works without signing in (health, setup, invitation links). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<AuthedRequest>().authUser;
  if (!user) throw new UnauthorizedException('Sign in to continue.');
  return user;
});

/** Global guard: every route needs a valid session cookie unless it is marked @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) {
      return true;
    }
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const bearer = /^Bearer (ft_[A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (bearer) return this.viaToken(req, bearer);
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session)
      throw new UnauthorizedException('Your session has ended. Sign in again to continue.');
    req.authUser = { id: session.user.id, name: session.user.name, email: session.user.email };
    return true;
  }

  /**
   * An API token works like its creator, but only within its scopes (see token-scopes.ts) and, when it lists
   * projects, only inside them. A leaked CI token that has just the "run" scope cannot change tests,
   * members or settings.
   */
  private async viaToken(req: AuthedRequest, token: string): Promise<boolean> {
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
    });
    if (!row || row.revokedAt)
      throw new UnauthorizedException('That API token is not valid. Create a new one in Settings.');
    if (row.expiresAt && row.expiresAt < new Date())
      throw new UnauthorizedException(
        'This sign-in has expired. The app refreshes it by itself; if not, connect it again.',
      );
    const path = req.path.replace(/^\/api\/v1/, '');
    if (!allows(row.scopes, req.method, path))
      throw new ForbiddenException(
        'This API token is not allowed to do that. Create a token with the right access in Settings, or use a signed-in session.',
      );
    takeToken(row.id, req.method, path);
    await this.checkProject(row, path);
    const user = await this.prisma.user.findUnique({ where: { id: row.createdById } });
    if (!user) throw new UnauthorizedException('The person who made this token no longer exists.');
    const client = req.headers['x-flowtest-client'];
    const viaClaude = typeof client === 'string' && /^mcp(\/[a-z_]+)?$/.test(client);
    void this.prisma.apiToken
      .update({
        where: { id: row.id },
        data: { lastUsedAt: new Date(), ...(viaClaude && { lastClient: client }) },
      })
      .catch(() => undefined);
    if (row.oauthGrantId)
      void this.prisma.oAuthGrant
        .update({ where: { id: row.oauthGrantId }, data: { lastUsedAt: new Date() } })
        .catch(() => undefined);
    req.authUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      token: { id: row.id, organizationId: row.organizationId, projectIds: row.projectIds },
      viaClaude,
    };
    return true;
  }

  /** A token belongs to one organization and may be limited to some of its projects. */
  private async checkProject(
    row: { organizationId: string; projectIds: string[] },
    path: string,
  ): Promise<void> {
    const target = targetOf(path);
    if (target.kind === 'none') return; // lists are filtered by the controller
    const project = await this.projectOf(target);
    // A missing thing and one outside the token's reach answer the same, so ids cannot be probed.
    if (
      project &&
      (project.organizationId !== row.organizationId ||
        (row.projectIds.length > 0 && !row.projectIds.includes(project.id)))
    ) {
      throw new NotFoundException('That was not found, or this API token cannot reach it.');
    }
  }

  private async projectOf(
    t: Exclude<Target, { kind: 'none' }>,
  ): Promise<{ id: string; organizationId: string } | null> {
    const select = { project: { select: { id: true, organizationId: true } } } as const;
    switch (t.kind) {
      case 'project':
        return this.prisma.project.findUnique({
          where: { id: t.id },
          select: { id: true, organizationId: true },
        });
      case 'test':
        return (
          (await this.prisma.testCase.findUnique({ where: { id: t.id }, select }))?.project ?? null
        );
      case 'suite':
        return (
          (await this.prisma.testSuite.findUnique({ where: { id: t.id }, select }))?.project ?? null
        );
      case 'run':
        return (await this.prisma.run.findUnique({ where: { id: t.id }, select }))?.project ?? null;
      case 'page':
        return (
          (await this.prisma.page.findUnique({ where: { id: t.id }, select }))?.project ?? null
        );
      case 'suiteRun':
        return (
          (await this.prisma.suiteRun.findUnique({ where: { id: t.id }, select }))?.project ?? null
        );
    }
  }
}
