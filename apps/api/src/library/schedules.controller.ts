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
} from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { SchedulesService } from './schedules.service.js';

@Controller()
export class SchedulesController {
  constructor(@Inject(SchedulesService) private readonly schedules: SchedulesService) {}

  @Get('projects/:projectId/schedules')
  list(@CurrentUser() u: AuthUser, @Param('projectId') projectId: string) {
    return this.schedules.list(u.id, projectId);
  }
  @Post('projects/:projectId/schedules')
  create(
    @CurrentUser() u: AuthUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(C.CreateScheduleSchema)) b: ReturnType<typeof C.CreateScheduleSchema.parse>,
  ) {
    return this.schedules.create(u.id, projectId, b);
  }
  @Patch('schedules/:id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body(new ZodPipe(C.UpdateScheduleSchema)) b: ReturnType<typeof C.UpdateScheduleSchema.parse>,
  ) {
    return this.schedules.update(u.id, id, b);
  }
  @Delete('schedules/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.schedules.remove(u.id, id);
  }
}
