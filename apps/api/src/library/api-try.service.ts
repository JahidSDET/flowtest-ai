import {
  Inject,
  Injectable,
  UnprocessableEntityException,
  BadGatewayException,
} from '@nestjs/common';
import {
  environmentLogin,
  liveToken,
  requestHeaderRules,
  type SecretBox,
} from '@flowtest/server-kit';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import type { z } from 'zod';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

/** The editor's "Send" button: runs one request from the worker with the project's variables. */
@Injectable()
export class ApiTryService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
  ) {}

  async send(userId: string, projectId: string, input: z.output<typeof C.SendApiRequestSchema>) {
    await this.lib.project(userId, projectId, 'runs.start');
    const environment = input.environmentId
      ? await this.prisma.environment.findFirst({ where: { id: input.environmentId, projectId } })
      : await this.prisma.environment.findFirst({ where: { projectId, isDefault: true } });
    if (input.environmentId && !environment)
      throw new UnprocessableEntityException('That environment was not found in this project.');
    const rows = await this.prisma.variable.findMany({
      where: {
        projectId,
        OR: [{ environmentId: null }, { environmentId: environment?.id ?? '-' }],
      },
    });
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const v of rows.sort((a, b) => Number(!!a.environmentId) - Number(!!b.environmentId)))
      byKey.set(v.key, v);
    const variables: Record<string, string> = { baseUrl: environment?.baseUrl ?? '' };
    const secretValues: string[] = [];
    for (const v of byKey.values()) {
      if (v.isSecret) {
        const plain = this.secrets.decrypt(v.value);
        variables[v.key] = plain;
        secretValues.push(plain);
      } else variables[v.key] = v.value;
    }
    const login = environmentLogin(environment, this.secrets);
    Object.assign(variables, login.variables);
    secretValues.push(...login.secretValues);
    Object.assign(variables, input.variables ?? {});
    const headerRows = environment
      ? await this.prisma.environmentHeader.findMany({
          where: { environmentId: environment.id, enabled: true },
          orderBy: { position: 'asc' },
        })
      : [];
    const headers = requestHeaderRules(headerRows, input.headers ?? [], this.secrets);
    secretValues.push(...headers.secretValues);
    const waitMs = (input.step.type === 'apiRequest' ? (input.step.timeoutSeconds ?? 0) : 0) * 1000;
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.env.WORKER_URL.replace(/\/$/, '')}/api-send`, {
        method: 'POST',
        headers: {
          'x-flowtest-live': liveToken(this.env.ENCRYPTION_KEY),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          step: input.step,
          baseUrl: environment?.baseUrl ?? 'http://localhost',
          variables,
          secrets: secretValues,
          headerRules: headers.rules,
        }),
        // Leaves the worker time to answer after the step's own timeout (up to 120 seconds).
        signal: AbortSignal.timeout(Math.max(40_000, waitMs + 10_000)),
      });
    } catch {
      throw new BadGatewayException(
        'The FlowTest Genius worker could not be reached, so the request was not sent. Check the system health page.',
      );
    }
    const body = (await res.json().catch(() => ({}))) as C.SendApiResult & { error?: string };
    if (!res.ok) throw new BadGatewayException(body.error ?? 'The request could not be sent.');
    return body;
  }
}
