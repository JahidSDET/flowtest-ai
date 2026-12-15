import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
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

export type AuthUser = { id: string; name: string; email: string };
type AuthedRequest = Request & { authUser?: AuthUser };

export const IS_PUBLIC = 'isPublic';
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
   * An API token works like its creator, but only for starting and reading runs, so a leaked CI
   * token cannot change tests, members or settings.
   */
  private async viaToken(req: AuthedRequest, token: string): Promise<boolean> {
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
    });
    if (!row || row.revokedAt)
      throw new UnauthorizedException('That API token is not valid. Create a new one in Settings.');
    const path = req.path.replace(/^\/api\/v1/, '');
    const allowed =
      /^\/(tests|suites)\/[^/]+\/runs$/.test(path) ||
      /^\/(runs|suite-runs)\/[^/]+(\/(events|cancel|report))?$/.test(path) ||
      /^\/projects\/[^/]+\/runs$/.test(path);
    if (!allowed)
      throw new ForbiddenException(
        'API tokens can only start and read runs. Use a signed-in session for anything else.',
      );
    const user = await this.prisma.user.findUnique({ where: { id: row.createdById } });
    if (!user) throw new UnauthorizedException('The person who made this token no longer exists.');
    void this.prisma.apiToken
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
    req.authUser = { id: user.id, name: user.name, email: user.email };
    return true;
  }
}
