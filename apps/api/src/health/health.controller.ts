import { Controller, Get, HttpStatus, Res, Inject } from '@nestjs/common';
import type { Response } from 'express';
import type { HealthResponse, ReadyResponse } from '@flowtest/contracts';
import { Public } from '../auth/session.guard.js';
import { HealthService } from './health.service.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get()
  live(): HealthResponse {
    return {
      status: 'ok',
      version: process.env.APP_VERSION ?? '0.1.0',
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadyResponse> {
    const database = await this.health.database();
    const ready = database === 'up';
    if (!ready) res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ready ? 'ready' : 'not_ready', checks: { database } };
  }
}
