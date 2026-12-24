import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { LiveRecorderService } from './live-recorder.service.js';
import { PageLookService } from './page-look.service.js';

type Out<T extends { parse: (x: unknown) => unknown }> = ReturnType<T['parse']>;

@Controller()
@UseGuards(RateLimitGuard)
export class LiveRecorderController {
  constructor(
    @Inject(LiveRecorderService) private readonly live: LiveRecorderService,
    @Inject(PageLookService) private readonly looks: PageLookService,
  ) {}

  @Post('projects/:projectId/page-looks')
  @RateLimit(20)
  @HttpCode(200)
  look(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.LookAtPageSchema)) b: Out<typeof C.LookAtPageSchema>,
  ) {
    return this.looks.look(u.id, projectId, b);
  }

  @Post('projects/:projectId/live-recordings')
  @RateLimit(10)
  start(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.StartLiveRecordingSchema)) b: Out<typeof C.StartLiveRecordingSchema>,
  ) {
    return this.live.start(u.id, projectId, b);
  }

  @Post('live-recordings/:recordingId/input')
  @HttpCode(200)
  input(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Body(new ZodPipe(C.LiveInputSchema)) b: Out<typeof C.LiveInputSchema>,
  ) {
    return this.live.input(u.id, id, b);
  }

  @Get('live-recordings/:recordingId/stream')
  async stream(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.live.stream(u.id, id, res, (fn) => req.on('close', fn));
  }

  /** Server-Sent Events: the browser of a running test, to watch. */
  @Get('runs/:runId/watch')
  @RateLimit(30)
  async watch(
    @CurrentUser() u: AuthUser,
    @Param('runId') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.live.watchRun(u.id, id, res, (fn) => req.on('close', fn));
  }
}
