import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { IntegrationsService } from './integrations.service.js';
import { ReportsService } from './reports.service.js';

@Controller()
export class IntegrationsController {
  constructor(
    @Inject(IntegrationsService) private readonly svc: IntegrationsService,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @Get('organizations/:orgId/api-tokens')
  tokens(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Query(new ZodPipe(C.ApiTokenListQuerySchema))
    q: ReturnType<typeof C.ApiTokenListQuerySchema.parse>,
  ) {
    return this.svc.listTokens(u.id, orgId, q.includeRevoked === 'true');
  }
  @Post('organizations/:orgId/api-tokens')
  createToken(
    @CurrentUser() u: AuthUser,
    @Param('orgId') orgId: string,
    @Body(new ZodPipe(C.CreateApiTokenSchema)) b: ReturnType<typeof C.CreateApiTokenSchema.parse>,
  ) {
    return this.svc.createToken(u.id, orgId, b);
  }
  @Delete('api-tokens/:id')
  @HttpCode(204)
  async revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.svc.revokeToken(u.id, id);
  }

  @Get('projects/:projectId/notification-channels')
  channels(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.svc.listChannels(u.id, projectId);
  }
  @Post('projects/:projectId/notification-channels')
  createChannel(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.CreateNotificationChannelSchema))
    b: ReturnType<typeof C.CreateNotificationChannelSchema.parse>,
  ) {
    return this.svc.createChannel(u.id, projectId, b);
  }
  @Patch('notification-channels/:id')
  updateChannel(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(new ZodPipe(C.UpdateNotificationChannelSchema))
    b: ReturnType<typeof C.UpdateNotificationChannelSchema.parse>,
  ) {
    return this.svc.updateChannel(u.id, id, b);
  }
  @Delete('notification-channels/:id')
  @HttpCode(204)
  async deleteChannel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.svc.deleteChannel(u.id, id);
  }
  @Post('notification-channels/:id/test')
  @HttpCode(200)
  testChannel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.testChannel(u.id, id);
  }

  private send(res: Response, f: { bytes: Buffer; type: string; name: string }, view = false) {
    const inline = view && f.type.startsWith('text/html');
    res
      .status(200)
      .set({
        'Content-Type': f.type,
        'Content-Length': String(f.bytes.length),
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // The report is only text, styles and pictures, so nothing in it may run or load from elsewhere.
        ...(f.type.startsWith('text/html') && {
          'Content-Security-Policy':
            "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        }),
      })
      .end(f.bytes);
  }
  @Get('runs/:runId/report')
  async runReport(
    @CurrentUser() u: AuthUser,
    @Param('runId') id: string,
    @Query(new ZodPipe(C.ReportQuerySchema)) q: ReturnType<typeof C.ReportQuerySchema.parse>,
    @Res() res: Response,
  ) {
    this.send(res, await this.reports.runReport(u.id, id, q.format), q.view === '1');
  }
  @Get('suite-runs/:id/report')
  async suiteReport(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Query(new ZodPipe(C.ReportQuerySchema)) q: ReturnType<typeof C.ReportQuerySchema.parse>,
    @Res() res: Response,
  ) {
    this.send(res, await this.reports.suiteRunReport(u.id, id, q.format), q.view === '1');
  }
}
