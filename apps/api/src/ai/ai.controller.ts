import { Body, Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common';
import * as C from '@flowtest/contracts';
import { CurrentUser, type AuthUser } from '../auth/session.guard.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AiService } from './ai.service.js';

@Controller('settings/ai')
export class AiController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  @Get()
  get(@CurrentUser() u: AuthUser) {
    return this.ai.getSettings(u.id);
  }

  @Put()
  update(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(C.UpdateAiSettingsSchema))
    b: ReturnType<typeof C.UpdateAiSettingsSchema.parse>,
  ) {
    return this.ai.updateSettings(u.id, b);
  }

  @Post('test')
  @HttpCode(200)
  test(@CurrentUser() u: AuthUser) {
    return this.ai.testConnection(u.id);
  }

  @Get('usage')
  usage(@CurrentUser() u: AuthUser) {
    return this.ai.usage(u.id);
  }
}
