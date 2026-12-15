import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { PrismaClient } from '@flowtest/db';
import { AccountsModule } from './accounts/accounts.module.js';
import { AiModule } from './ai/ai.module.js';
import { LibraryModule } from './library/library.module.js';
import { PRISMA } from './common/tokens.js';
import { DB_PING, HealthService } from './health/health.service.js';
import { HealthController } from './health/health.controller.js';
import { loadEnv } from './config.js';

const env = loadEnv();

@Module({
  imports: [
    AccountsModule,
    LibraryModule,
    AiModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        autoLogging: { ignore: (req) => req.url?.includes('/health') ?? false },
      },
    }),
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    {
      provide: DB_PING,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) => async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
    },
  ],
})
export class AppModule {}
