import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { RunsService } from './runs.service.js';

@Controller()
export class RunsController {
  constructor(@Inject(RunsService) private readonly runs: RunsService) {}

  @Post('tests/:testId/runs')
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
  @Get('runs/:runId')
  get(@CurrentUser() u: AuthUser, @Param('runId') id: string) {
    return this.runs.get(u.id, id);
  }
  @Post('runs/:runId/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('runId') id: string) {
    return this.runs.cancel(u.id, id);
  }
}
