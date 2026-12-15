import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';

/** Optional AI help. Nothing here talks to an AI service unless an install turns AI on. */
@Module({
  imports: [AccountsModule],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
