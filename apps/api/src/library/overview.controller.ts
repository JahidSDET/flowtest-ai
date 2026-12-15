import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { OverviewService } from './overview.service.js';

@Controller()
export class OverviewController {
  constructor(@Inject(OverviewService) private readonly overview: OverviewService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() u: AuthUser) {
    return this.overview.dashboard(u.id);
  }

  @Get('search')
  search(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(C.SearchQuerySchema)) q: ReturnType<typeof C.SearchQuerySchema.parse>,
  ) {
    return this.overview.search(u.id, q.q);
  }

  @Get('admin/health')
  health(@CurrentUser() u: AuthUser) {
    return this.overview.health(u.id);
  }

  @Get('admin/bundle')
  exportBundle(@CurrentUser() u: AuthUser) {
    return this.overview.exportBundle(u.id);
  }

  @Post('admin/bundle')
  importBundle(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.BundleSchema)) body: ReturnType<typeof C.BundleSchema.parse>,
  ) {
    return this.overview.importBundle(u.id, body);
  }
}
