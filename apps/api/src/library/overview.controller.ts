import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { DashboardService } from './dashboard.service.js';
import { OverviewService } from './overview.service.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';

@Controller()
@UseGuards(RateLimitGuard)
export class OverviewController {
  constructor(
    @Inject(OverviewService) private readonly overview: OverviewService,
    @Inject(DashboardService) private readonly dashboards: DashboardService,
  ) {}

  @Get('dashboard/layout')
  layout(@CurrentUser() u: AuthUser) {
    return this.dashboards.layout(u.id);
  }
  @Put('dashboard/layout')
  saveLayout(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.SaveLayoutSchema)) b: C.SaveLayoutInput,
  ) {
    return this.dashboards.save(u.id, b, false);
  }
  @Delete('dashboard/layout')
  resetLayout(@CurrentUser() u: AuthUser) {
    return this.dashboards.reset(u.id);
  }
  @Put('dashboard/layout/default')
  saveDefaultLayout(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.SaveLayoutSchema)) b: C.SaveLayoutInput,
  ) {
    return this.dashboards.save(u.id, b, true);
  }
  @Get('dashboard/widgets/:widgetId')
  widget(
    @CurrentUser() u: AuthUser,
    @Param('widgetId') id: string,
    @Query(new ZodPipe(C.WidgetQuerySchema)) q: C.WidgetQuery,
  ) {
    return this.dashboards.widget(u.id, id, q);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() u: AuthUser) {
    return this.overview.dashboard(u.id);
  }

  @Post('dashboard/attention/dismiss')
  dismissAttention(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.DismissAttentionSchema)) b: C.DismissAttentionInput,
  ) {
    return this.overview.dismissAttention(u.id, b.testId);
  }

  @Get('search')
  @RateLimit(120)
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

  @Get('admin/run-settings')
  runSettings(@CurrentUser() u: AuthUser) {
    return this.overview.runSettings(u.id);
  }

  @Put('admin/run-settings')
  updateRunSettings(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.UpdateRunSettingsSchema)) b: C.RunSettings,
  ) {
    return this.overview.updateRunSettings(u.id, b.parallelRuns);
  }

  @Get('admin/bundle')
  @RateLimit(10)
  exportBundle(@CurrentUser() u: AuthUser) {
    return this.overview.exportBundle(u.id);
  }

  @Post('admin/bundle')
  @RateLimit(10)
  importBundle(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.BundleSchema)) body: ReturnType<typeof C.BundleSchema.parse>,
  ) {
    return this.overview.importBundle(u.id, body);
  }
}
