import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';
import type { Request, Response } from 'express';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { HealingService } from './healing.service.js';
import { RunsService } from './runs.service.js';

@Controller()
@UseGuards(RateLimitGuard)
export class RunsController {
  constructor(
    @Inject(RunsService) private readonly runs: RunsService,
    @Inject(HealingService) private readonly healing: HealingService,
  ) {}

  @Get('projects/:projectId/healed-locators')
  healed(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.healing.list(u.id, projectId);
  }
  @Post('projects/:projectId/healed-locators/apply')
  @HttpCode(200)
  applyHealed(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.ApplyHealedLocatorSchema))
    b: ReturnType<typeof C.ApplyHealedLocatorSchema.parse>,
  ) {
    return this.healing.apply(u.id, projectId, b);
  }

  @Post('tests/:testId/runs')
  @RateLimit(60)
  start(
    @CurrentUser() u: AuthUser,
    @Param('testId') testId: string,
    @Body(new ZodPipe(C.StartRunSchema)) b: ReturnType<typeof C.StartRunSchema.parse>,
  ) {
    return this.runs.start(u.id, testId, b);
  }
  @Get('tests/:testId/runs')
  list(@CurrentUser() u: AuthUser, @Param('testId') testId: string) {
    return this.runs.listForTest(u.id, testId);
  }
  @Get('run-browsers')
  browsers() {
    return this.runs.browsers();
  }
  @Get('runs/:runId')
  get(@CurrentUser() u: AuthUser, @Param('runId') id: string) {
    return this.runs.get(u.id, id);
  }
  @Post('runs/:runId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('runId') id: string) {
    return this.runs.cancel(u.id, id);
  }

  @Get('projects/:projectId/runs')
  history(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Query(new ZodPipe(C.RunHistoryQuerySchema))
    q: ReturnType<typeof C.RunHistoryQuerySchema.parse>,
  ) {
    return this.runs.history(u.id, projectId, q);
  }
  @Post('projects/:projectId/runs/delete')
  @HttpCode(200)
  deleteRuns(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.DeleteRunsSchema)) b: ReturnType<typeof C.DeleteRunsSchema.parse>,
  ) {
    return this.runs.deleteMany(u.id, projectId, b);
  }
  @Post('suites/:suiteId/runs')
  @RateLimit(30)
  startSuite(
    @CurrentUser() u: AuthUser,
    @Param('suiteId') suiteId: string,
    @Body(new ZodPipe(C.StartRunSchema)) b: ReturnType<typeof C.StartRunSchema.parse>,
  ) {
    return this.runs.startSuite(u.id, suiteId, b);
  }
  @Post('projects/:projectId/tag-runs')
  @RateLimit(30)
  startTagRun(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.StartTagRunSchema)) b: ReturnType<typeof C.StartTagRunSchema.parse>,
  ) {
    return this.runs.startByTags(u.id, projectId, b);
  }
  @Get('projects/:projectId/suite-runs')
  suiteRuns(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Query(new ZodPipe(C.SuiteRunListQuerySchema))
    q: ReturnType<typeof C.SuiteRunListQuerySchema.parse>,
  ) {
    return this.runs.listSuiteRuns(u.id, projectId, q.limit ?? 20);
  }
  @Get('suite-runs/:id')
  suiteRun(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.runs.getSuiteRun(u.id, id);
  }
  @Delete('suite-runs/:id')
  @HttpCode(204)
  async deleteSuiteRun(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.runs.deleteSuiteRun(u.id, id);
  }
  @Post('suite-runs/:id/cancel')
  @HttpCode(200)
  cancelSuite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.runs.cancelSuiteRun(u.id, id);
  }

  /** Server-Sent Events. The browser falls back to polling GET /runs/:id if this connection fails. */
  @Get('runs/:runId/events')
  async events(
    @CurrentUser() u: AuthUser,
    @Param('runId') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // Check access before switching to a stream, so errors still come back as normal JSON.
    await this.runs.get(u.id, id);
    res.status(200).set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let closed = false;
    req.on('close', () => (closed = true));
    try {
      await this.runs.stream(
        u.id,
        id,
        (d) => res.write(`data: ${JSON.stringify(d)}\n\n`),
        () => closed,
      );
    } finally {
      res.end();
    }
  }

  @Get('organizations/:orgId/run-stats')
  stats(@CurrentUser() u: AuthUser, @Param('orgId') orgId: string) {
    return this.runs.stats(u.id, orgId);
  }
}
