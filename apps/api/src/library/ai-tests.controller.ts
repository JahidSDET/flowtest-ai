import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AiTestsService } from './ai-tests.service.js';

@Controller()
export class AiTestsController {
  constructor(@Inject(AiTestsService) private readonly ai: AiTestsService) {}

  @Get('projects/:projectId/ai/status')
  status(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.ai.status(u.id, projectId);
  }
  @Post('projects/:projectId/ai/generate-test')
  @HttpCode(200)
  generate(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.GenerateTestSchema)) b: ReturnType<typeof C.GenerateTestSchema.parse>,
  ) {
    return this.ai.generate(u.id, projectId, b);
  }
  @Post('tests/:testId/ai/rewrite-step')
  @HttpCode(200)
  rewrite(
    @CurrentUser() u: AuthUser,
    @Param('testId') testId: string,
    @Body(new ZodPipe(C.RewriteStepSchema)) b: ReturnType<typeof C.RewriteStepSchema.parse>,
  ) {
    return this.ai.rewriteStep(u.id, testId, b);
  }
}
