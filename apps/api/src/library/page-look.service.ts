import {
  BadGatewayException,
  HttpException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PrismaClient } from '@flowtest/db';
import { liveToken } from '@flowtest/server-kit';
import type * as C from '@flowtest/contracts';
import type { z } from 'zod';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

/** "Look at a page": the worker opens it in a private browser and reads it. Nothing is saved. */
@Injectable()
export class PageLookService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
  ) {}

  async look(userId: string, projectId: string, input: z.output<typeof C.LookAtPageSchema>) {
    await this.lib.project(userId, projectId, 'runs.start');
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { testIdAttribute: true },
    });
    let url = input.url;
    if (!/^https?:\/\//i.test(url)) {
      if (!url.startsWith('/')) {
        throw new UnprocessableEntityException(
          'Enter a full address like https://example.com/login, or a path like /login.',
        );
      }
      const env = input.environmentId
        ? await this.prisma.environment.findFirst({ where: { id: input.environmentId, projectId } })
        : await this.prisma.environment.findFirst({ where: { projectId, isDefault: true } });
      if (!env?.baseUrl) {
        throw new UnprocessableEntityException(
          'This project has no environment address yet. Add an environment, or send a full address.',
        );
      }
      url = `${env.baseUrl.replace(/\/$/, '')}${url}`;
    }
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.env.WORKER_URL.replace(/\/$/, '')}/look`, {
        method: 'POST',
        headers: {
          'x-flowtest-live': liveToken(this.env.ENCRYPTION_KEY),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          url,
          viewport: input.viewport,
          testIdAttribute: project?.testIdAttribute ?? 'data-testid',
        }),
        signal: AbortSignal.timeout(50_000),
      });
    } catch {
      throw new BadGatewayException(
        'The FlowTest Genius worker could not be reached, so the page was not opened. Check the system health page.',
      );
    }
    const body = (await res.json().catch(() => ({}))) as C.LookAtPageResult & { error?: string };
    if (!res.ok) {
      const message = body.error ?? 'The page could not be opened.';
      if ([400, 404, 409, 429].includes(res.status)) throw new HttpException(message, res.status);
      throw new BadGatewayException(message);
    }
    return body;
  }
}
