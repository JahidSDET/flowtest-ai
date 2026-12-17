import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { OrganizeService } from './organize.service.js';

/** "Organize my tests": dry run, apply (only with confirm: true), list and undo. */
@Controller()
export class OrganizeController {
  constructor(@Inject(OrganizeService) private readonly svc: OrganizeService) {}

  @Post('projects/:projectId/organize/preview')
  @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.svc.preview(u.id, projectId);
  }

  @Post('projects/:projectId/organize/apply')
  @HttpCode(200)
  apply(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.OrganizeApplySchema)) b: ReturnType<typeof C.OrganizeApplySchema.parse>,
  ) {
    return this.svc.apply(u.id, projectId, b);
  }

  @Get('projects/:projectId/organize/runs')
  runs(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.svc.listRuns(u.id, projectId);
  }

  @Post('organize-runs/:id/undo')
  @HttpCode(200)
  undo(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.undo(u.id, id);
  }
}
