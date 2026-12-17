import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { OAuthService } from './oauth.service.js';

/** The signed-in side of OAuth: the consent screen and the Connected apps list. */
@Controller()
@UseGuards(RateLimitGuard)
export class OAuthController {
  constructor(@Inject(OAuthService) private readonly svc: OAuthService) {}

  @Get('oauth/requests/:id')
  @RateLimit(30)
  consent(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.consent(u, id);
  }

  @Post('oauth/requests/:id/decision')
  @HttpCode(200)
  @RateLimit(10)
  decide(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(new ZodPipe(C.OAuthDecisionSchema)) b: ReturnType<typeof C.OAuthDecisionSchema.parse>,
  ) {
    return this.svc.decide(u, id, b);
  }

  @Get('connected-apps')
  list(@CurrentUser() u: AuthUser) {
    return this.svc.listConnected(u.id);
  }

  @Delete('connected-apps/:id')
  @HttpCode(204)
  async revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.svc.revokeGrant(u, id);
  }
}
