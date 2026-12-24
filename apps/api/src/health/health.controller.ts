import { Controller, Get, HttpStatus, Res, Inject } from '@nestjs/common';
import type { Response } from 'express';
import type { HealthResponse, OperatorInfo, ReadyResponse } from '@flowtest/contracts';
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

  /** Public: the name and contact the install owner chose to show on the privacy and terms page. */
  @Get('operator')
  operator(): OperatorInfo {
    const clean = (v: string | undefined) => v?.trim().slice(0, 200) || null;
    return {
      name: clean(process.env.OPERATOR_NAME),
      email: clean(process.env.OPERATOR_EMAIL),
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
