import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { AUTH } from '../common/tokens.js';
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
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) {
      return true;
    }
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session)
      throw new UnauthorizedException('Your session has ended. Sign in again to continue.');
    req.authUser = { id: session.user.id, name: session.user.name, email: session.user.email };
    return true;
  }
}
