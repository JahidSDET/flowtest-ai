import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { createPrisma } from '@flowtest/db';
import { DB_PING, HealthService } from './health/health.service.js';
import { HealthController } from './health/health.controller.js';
import { loadEnv } from './config.js';

const env = loadEnv();

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        redact: ['req.headers.authorization', 'req.headers.cookie'],
        autoLogging: { ignore: (req) => req.url?.includes('/health') ?? false },
      },
    }),
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    {
      provide: DB_PING,
      useFactory: () => {
        if (!env.DATABASE_URL) return undefined;
        const prisma = createPrisma(env.DATABASE_URL);
        return async () => {
          await prisma.$queryRaw`SELECT 1`;
        };
      },
    },
  ],
})
export class AppModule {}
