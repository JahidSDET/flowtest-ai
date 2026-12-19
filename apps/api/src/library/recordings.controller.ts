import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { RecordingsService } from './recordings.service.js';

type Out<T extends { parse: (x: unknown) => unknown }> = ReturnType<T['parse']>;

@Controller()
export class RecordingsController {
  constructor(@Inject(RecordingsService) private readonly recordings: RecordingsService) {}

  @Post('projects/:projectId/recordings')
  createRecording(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.CreateRecordingSchema)) b: Out<typeof C.CreateRecordingSchema>,
  ) {
    return this.recordings.create(u.id, projectId, b);
  }
  @Get('recordings/:recordingId')
  getRecording(@CurrentUser() u: AuthUser, @Param('recordingId') id: string) {
    return this.recordings.get(u.id, id);
  }
  @Post('recordings/:recordingId/events')
  @HttpCode(200)
  postEvents(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Body(new ZodPipe(C.PostEventsSchema)) b: Out<typeof C.PostEventsSchema>,
  ) {
    return this.recordings.postEvents(u.id, id, b);
  }
  /** The raw image body is read by the image parser registered in setup.ts. */
  @Put('recordings/:recordingId/screenshots/:stepId')
  putScreenshot(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Param('stepId') stepId: string,
    @Req() req: Request,
  ) {
    return this.recordings.putScreenshot(u.id, id, stepId, req.body as unknown);
  }
  @Post('recordings/:recordingId/finish')
  @HttpCode(200)
  finish(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Body(new ZodPipe(C.FinishRecordingSchema)) b: Out<typeof C.FinishRecordingSchema>,
  ) {
    return this.recordings.finish(u.id, id, b);
  }
  @Post('recordings/:recordingId/add-to-test')
  @HttpCode(200)
  addToTest(
    @CurrentUser() u: AuthUser,
    @Param('recordingId') id: string,
    @Body(new ZodPipe(C.AddRecordingToTestSchema)) b: Out<typeof C.AddRecordingToTestSchema>,
  ) {
    return this.recordings.addToTest(u.id, id, b.testId);
  }
  @Post('recordings/:recordingId/discard')
  @HttpCode(200)
  discard(@CurrentUser() u: AuthUser, @Param('recordingId') id: string) {
    return this.recordings.discard(u.id, id);
  }
  @Get('tests/:testId/screenshots')
  testScreenshots(@CurrentUser() u: AuthUser, @Param('testId') id: string) {
    return this.recordings.testScreenshots(u.id, id);
  }
  @Get('artifacts/:artifactId/content')
  async artifact(
    @CurrentUser() u: AuthUser,
    @Param('artifactId') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { bytes, contentType } = await this.recordings.artifactContent(u.id, id);
    // Videos are played in the page, and browsers can only jump around in one when the server answers byte ranges.
    if (contentType.startsWith('video/')) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      let start = 0;
      let end = bytes.length - 1;
      if (range && (range[1] || range[2])) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) end = Math.min(Number(range[2]), end);
        } else {
          start = Math.max(0, bytes.length - Number(range[2])); // the last N bytes
        }
      }
      const base = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      };
      if (start > end || start >= bytes.length) {
        res
          .status(416)
          .set({ ...base, 'Content-Range': `bytes */${bytes.length}` })
          .end();
        return;
      }
      const part = bytes.subarray(start, end + 1);
      res
        .status(range ? 206 : 200)
        .set({
          ...base,
          'Content-Length': String(part.length),
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } : {}),
        })
        .end(part);
      return;
    }
    res
      .status(200)
      .set({
        'Content-Type': contentType,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        ...(contentType === 'application/zip'
          ? { 'Content-Disposition': 'attachment; filename="flowtest-trace.zip"' }
          : {}),
      })
      .end(bytes);
  }
}
