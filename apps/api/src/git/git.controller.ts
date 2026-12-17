import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { GitService } from './git.service.js';

@Controller()
export class GitController {
  constructor(@Inject(GitService) private readonly svc: GitService) {}

  @Get('projects/:projectId/git')
  state(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.svc.get(u.id, id);
  }
  @Put('projects/:projectId/git')
  connect(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.ConnectGitSchema)) b: ReturnType<typeof C.ConnectGitSchema.parse>,
  ) {
    return this.svc.connect(u.id, id, b);
  }
  @Delete('projects/:projectId/git')
  @HttpCode(204)
  async disconnect(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    await this.svc.disconnect(u.id, id);
  }
  @Post('projects/:projectId/git/test')
  @HttpCode(200)
  test(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.svc.test(u.id, id);
  }
  @Post('projects/:projectId/git/push')
  @HttpCode(200)
  push(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.GitPushRequestSchema)) b: ReturnType<typeof C.GitPushRequestSchema.parse>,
  ) {
    return this.svc.push(u.id, id, b);
  }
  @Post('projects/:projectId/git/preview')
  @HttpCode(200)
  preview(
    @CurrentUser() u: AuthUser,
    @Param('projectId') id: string,
    @Body(new ZodPipe(C.GitPushRequestSchema)) b: ReturnType<typeof C.GitPushRequestSchema.parse>,
  ) {
    return this.svc.preview(u.id, id, b);
  }
  @Get('projects/:projectId/git/history')
  history(@CurrentUser() u: AuthUser, @Param('projectId') id: string) {
    return this.svc.history(u.id, id);
  }
}
