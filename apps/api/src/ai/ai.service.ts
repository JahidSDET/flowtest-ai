import {
  BadGatewayException,
  ForbiddenException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AiError,
  DEFAULT_BASE_URLS,
  DEFAULT_MODELS,
  completeJson,
  createProvider,
  type StructuredResult,
  redact,
  type AiProvider,
  type AiRequest,
  type AiResponse,
  type KnownValue,
  type ProviderId,
} from '@flowtest/ai';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import type { SecretBox } from '@flowtest/server-kit';
import type { z } from 'zod';
import { AccessService } from '../accounts/access.service.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { Env } from '../config.js';

type Settings = Awaited<ReturnType<PrismaClient['installSettings']['upsert']>>;

export type AiCallContext = {
  userId: string;
  /** The project the call is for. When set, the project must have AI switched on. */
  projectId?: string;
  /** Short label for the usage list, for example "generate-test". */
  purpose: string;
  /** Secret and variable values to hide from the AI service, as well as the built-in checks. */
  known?: KnownValue[];
};

/** Turns a failure from the AI service into an answer the person can act on. */
export function httpError(e: unknown): Error {
  if (!(e instanceof AiError)) return e instanceof Error ? e : new Error(String(e));
  // Only 502 keeps its message on the way out, and these messages already say how to fix the problem.
  return e.code === 'not_configured'
    ? new UnprocessableEntityException(e.message)
    : new BadGatewayException(e.message);
}

const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/**
 * The only way FlowTest talks to an AI service. Every AI feature calls `complete()`, which enforces the
 * rules of ADR 010: off unless the install and the project both say yes, never over the monthly limit,
 * redacted before sending, and logged.
 */
@Injectable()
export class AiService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private settingsRow(): Promise<Settings> {
    return this.prisma.installSettings.upsert({
      where: { id: 'install' },
      create: { id: 'install' },
      update: {},
    });
  }

  private view(s: Settings): z.output<typeof C.AiSettingsSchema> {
    return {
      enabled: s.aiEnabled,
      provider: s.aiProvider === 'openai-compatible' ? 'openai-compatible' : 'anthropic',
      baseUrl: s.aiBaseUrl,
      model: s.aiModel,
      hasApiKey: s.aiApiKey !== null,
      monthlyCallCap: s.aiMonthlyCallCap,
      monthlyTokenCap: s.aiMonthlyTokenCap,
      keepHistory: s.aiKeepHistory,
      sendScreenshots: s.aiSendScreenshots,
      blockedByServer: this.env.AI_DISABLED,
      defaults: {
        anthropicModel: DEFAULT_MODELS.anthropic,
        anthropicBaseUrl: DEFAULT_BASE_URLS.anthropic ?? '',
      },
    };
  }

  private async admin(userId: string) {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'ai.manage');
    return m;
  }

  async getSettings(userId: string) {
    await this.admin(userId);
    return this.view(await this.settingsRow());
  }

  async updateSettings(userId: string, input: z.output<typeof C.UpdateAiSettingsSchema>) {
    const m = await this.admin(userId);
    const before = await this.settingsRow();
    const apiKey =
      input.apiKey === undefined
        ? before.aiApiKey
        : input.apiKey === null
          ? null
          : this.secrets.encrypt(input.apiKey);
    const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
    const next = await this.prisma.installSettings.update({
      where: { id: 'install' },
      data: {
        aiEnabled: input.enabled,
        aiProvider: input.provider,
        aiBaseUrl: clean(input.baseUrl),
        aiModel: clean(input.model),
        aiApiKey: apiKey,
        aiMonthlyCallCap: input.monthlyCallCap,
        aiMonthlyTokenCap: input.monthlyTokenCap,
        aiKeepHistory: input.keepHistory,
        aiSendScreenshots: input.sendScreenshots,
      },
    });
    await this.audit.record({
      action: 'ai.settings_updated',
      organizationId: m.organizationId,
      actorUserId: userId,
      resourceType: 'install',
      resourceId: 'install',
      // Never the key itself, only whether it changed.
      metadata: {
        enabled: next.aiEnabled,
        provider: next.aiProvider,
        keyChanged: input.apiKey !== undefined,
        keepHistory: next.aiKeepHistory,
        sendScreenshots: next.aiSendScreenshots,
      },
    });
    return this.view(next);
  }

  private providerFor(s: Settings): { provider: AiProvider; id: ProviderId; model: string } {
    const id: ProviderId = s.aiProvider === 'openai-compatible' ? 'openai-compatible' : 'anthropic';
    const model = s.aiModel || DEFAULT_MODELS[id];
    const provider = createProvider({
      provider: id,
      model,
      apiKey: s.aiApiKey ? this.secrets.decrypt(s.aiApiKey) : undefined,
      baseUrl: s.aiBaseUrl ?? undefined,
    });
    return { provider, id, model };
  }

  /** Calls and tokens used so far this month. */
  private async used(from = monthStart()) {
    const sum = await this.prisma.aiCall.aggregate({
      where: { createdAt: { gte: from }, status: { not: 'BLOCKED' } },
      _count: { _all: true },
      _sum: { inputTokens: true, outputTokens: true },
    });
    return {
      calls: sum._count._all,
      inputTokens: sum._sum.inputTokens ?? 0,
      outputTokens: sum._sum.outputTokens ?? 0,
    };
  }

  /**
   * Runs one AI request for a feature. Throws a plain-language error when AI is off, the project has not
   * allowed it, or the monthly limit is reached. Returns the answer; the call is logged either way.
   */
  async complete(ctx: AiCallContext, req: AiRequest): Promise<AiResponse> {
    return this.run(ctx, req, false).catch((e: unknown) => {
      throw httpError(e);
    });
  }

  /** Like complete(), but the answer must fit a schema. Each attempt is logged and counts toward the limits. */
  async completeJson<T>(
    ctx: AiCallContext,
    schema: z.ZodType<T>,
    req: AiRequest,
  ): Promise<StructuredResult<T>> {
    const gate: AiProvider = { id: 'gate', complete: (r) => this.complete(ctx, r) };
    try {
      return await completeJson(gate, schema, req);
    } catch (e) {
      throw httpError(e);
    }
  }

  /** Whether AI help can be used in a project right now, and why not. */
  async availability(projectId: string): Promise<z.output<typeof C.AiStatusSchema>> {
    if (this.env.AI_DISABLED)
      return {
        available: false,
        reason: 'AI is switched off for this install by the server settings.',
      };
    const s = await this.settingsRow();
    if (!s.aiEnabled)
      return {
        available: false,
        reason: 'AI is turned off. An Owner or Admin can turn it on in Settings, then AI.',
      };
    const p = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { aiEnabled: true },
    });
    if (!p?.aiEnabled)
      return {
        available: false,
        reason:
          'AI is not allowed in this project. An Owner or Admin can allow it in the project settings.',
      };
    return { available: true, reason: null };
  }

  private async run(ctx: AiCallContext, req: AiRequest, isTest: boolean): Promise<AiResponse> {
    const s = await this.settingsRow();
    const project = ctx.projectId
      ? await this.prisma.project.findUnique({
          where: { id: ctx.projectId },
          select: { aiEnabled: true, organizationId: true },
        })
      : null;
    const base = {
      organizationId: project?.organizationId ?? null,
      projectId: ctx.projectId ?? null,
      userId: ctx.userId,
      purpose: ctx.purpose,
      provider: s.aiProvider,
      model:
        s.aiModel ||
        DEFAULT_MODELS[s.aiProvider === 'openai-compatible' ? 'openai-compatible' : 'anthropic'],
    };
    const block = async (message: string): Promise<never> => {
      await this.prisma.aiCall.create({ data: { ...base, status: 'BLOCKED', error: message } });
      throw new ForbiddenException(message);
    };

    if (this.env.AI_DISABLED)
      await block('AI is switched off for this install by the server settings (AI_DISABLED).');
    if (!isTest) {
      if (!s.aiEnabled)
        await block('AI is turned off. An Owner or Admin can turn it on in Settings, then AI.');
      if (ctx.projectId && !project?.aiEnabled)
        await block(
          'AI is not allowed in this project. An Owner or Admin can allow it in the project settings.',
        );
      const used = await this.used();
      if (used.calls >= s.aiMonthlyCallCap)
        await block(
          'The monthly limit of AI calls is reached. An Owner or Admin can raise it in Settings, then AI.',
        );
      if (used.inputTokens + used.outputTokens >= s.aiMonthlyTokenCap)
        await block(
          'The monthly limit of AI tokens is reached. An Owner or Admin can raise it in Settings, then AI.',
        );
    }

    // Second line of defence: callers already remove client data they know is secret.
    const safe: AiRequest = {
      ...req,
      ...(req.system !== undefined && { system: redact(req.system, ctx.known) }),
      messages: req.messages.map((m) => ({ ...m, content: redact(m.content, ctx.known) })),
    };
    const { provider, model } = this.providerFor(s);
    const started = Date.now();
    try {
      const res = await provider.complete(safe);
      await this.prisma.aiCall.create({
        data: {
          ...base,
          model: res.model || model,
          status: 'OK',
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          durationMs: Date.now() - started,
          ...(s.aiKeepHistory && {
            prompt: JSON.stringify({ system: safe.system, messages: safe.messages }),
            response: redact(res.text, ctx.known),
          }),
        },
      });
      return res;
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError('network', 'The AI request failed.');
      await this.prisma.aiCall.create({
        data: {
          ...base,
          model,
          status: 'ERROR',
          error: err.message,
          durationMs: Date.now() - started,
        },
      });
      throw e;
    }
  }

  /** Sends one fixed message with no project data, to check the saved settings. Works while AI is still off. */
  async testConnection(userId: string) {
    const m = await this.admin(userId);
    let result: z.output<typeof C.AiTestResultSchema>;
    try {
      const res = await this.run(
        { userId, purpose: 'connection-test' },
        {
          system: 'You are checking a connection. Answer with the single word OK.',
          messages: [{ role: 'user', content: 'Connection check.' }],
          maxTokens: 16,
        },
        true,
      );
      result = {
        ok: true,
        message: `Connected. ${res.model} answered (${res.usage.inputTokens + res.usage.outputTokens} tokens used).`,
      };
    } catch (e) {
      if (e instanceof ForbiddenException) throw e;
      result = {
        ok: false,
        message: e instanceof AiError ? e.message : 'The connection check failed.',
      };
    }
    await this.audit.record({
      action: 'ai.connection_tested',
      organizationId: m.organizationId,
      actorUserId: userId,
      resourceType: 'install',
      resourceId: 'install',
      metadata: { ok: result.ok },
    });
    return result;
  }

  async usage(userId: string): Promise<z.output<typeof C.AiUsageSchema>> {
    await this.admin(userId);
    const s = await this.settingsRow();
    const from = monthStart();
    const [used, recent] = await Promise.all([
      this.used(from),
      this.prisma.aiCall.findMany({
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { project: { select: { name: true } } },
      }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: recent.map((r) => r.userId).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      month: from.toISOString().slice(0, 7),
      calls: used.calls,
      inputTokens: used.inputTokens,
      outputTokens: used.outputTokens,
      callCap: s.aiMonthlyCallCap,
      tokenCap: s.aiMonthlyTokenCap,
      recent: recent.map((r) => ({
        id: r.id,
        at: r.createdAt.toISOString(),
        purpose: r.purpose,
        projectName: r.project?.name ?? null,
        userName: r.userId ? (names.get(r.userId) ?? null) : null,
        model: r.model,
        status: r.status === 'OK' || r.status === 'BLOCKED' ? r.status : 'ERROR',
        tokens: r.inputTokens + r.outputTokens,
        error: r.error,
      })),
    };
  }
}
