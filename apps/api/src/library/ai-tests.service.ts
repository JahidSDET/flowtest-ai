import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GENERATE_TEST_SYSTEM,
  REWRITE_STEP_SYSTEM,
  generateTestPrompt,
  rewriteStepPrompt,
  type KnownValue,
} from '@flowtest/ai';
import {
  describeStep,
  migrateDefinition,
  TestDefinitionSchema,
  type Step,
} from '@flowtest/test-format';
import { liveToken, type SecretBox } from '@flowtest/server-kit';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { z } from 'zod';
import { AiService } from '../ai/ai.service.js';
import { sanitizeSteps } from '../ai/sanitize.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

const GeneratedShape = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  steps: z.array(z.unknown()).min(1).max(60),
  notes: z.array(z.string().max(300)).max(10).optional(),
});
const RewrittenShape = z.object({
  steps: z.array(z.unknown()).min(1).max(10),
  notes: z.array(z.string().max(300)).max(10).optional(),
});

type PageLook = {
  title: string;
  controls: { role: string; name: string; testId?: string; type?: string }[];
};

@Injectable()
export class AiTestsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AiService) private readonly ai: AiService,
  ) {}

  async status(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    return this.ai.availability(projectId);
  }

  /** Variable names the AI may use, and the secret values to hide from it. */
  private async variables(projectId: string) {
    const rows = await this.prisma.variable.findMany({ where: { projectId } });
    const names = [...new Set(rows.map((v) => v.key))];
    const known: KnownValue[] = rows
      .filter((v) => v.isSecret)
      .flatMap((v) => {
        try {
          return [{ name: v.key, value: this.secrets.decrypt(v.value) }];
        } catch {
          return [];
        }
      });
    return { names, known };
  }

  private async lookAt(url: string): Promise<PageLook> {
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.env.WORKER_URL.replace(/\/$/, '')}/inspect`, {
        method: 'POST',
        headers: {
          'x-flowtest-live': liveToken(this.env.ENCRYPTION_KEY),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error('The FlowTest worker could not be reached to open the page.');
    }
    const body = (await res.json().catch(() => ({}))) as Partial<PageLook> & { error?: string };
    if (!res.ok) throw new Error(body.error ?? 'The page could not be opened.');
    return { title: body.title ?? '', controls: body.controls ?? [] };
  }

  async generate(userId: string, projectId: string, input: z.output<typeof C.GenerateTestSchema>) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    const [{ names, known }, groups] = await Promise.all([
      this.variables(projectId),
      this.prisma.stepGroup.findMany({
        where: { projectId, archivedAt: null },
        select: { id: true, name: true },
      }),
    ]);
    const env = input.environmentId
      ? await this.prisma.environment.findFirst({ where: { id: input.environmentId, projectId } })
      : await this.prisma.environment.findFirst({ where: { projectId, isDefault: true } });
    const base = env?.baseUrl.replace(/\/$/, '') ?? '';
    const start = input.startUrl?.trim();
    const startUrl = !start
      ? undefined
      : /^https?:\/\//i.test(start)
        ? start
        : base
          ? `${base}/${start.replace(/^\//, '')}`
          : undefined;
    if (input.lookAtPage && !startUrl)
      throw new UnprocessableEntityException(
        'To look at the page, enter a start address, or choose an environment that has an address and give a path such as /login.',
      );
    const startPath = !start
      ? undefined
      : startUrl && base && startUrl.startsWith(base)
        ? startUrl.slice(base.length) || '/'
        : startUrl;

    const notes: string[] = [];
    let page: PageLook | undefined;
    if (input.lookAtPage && startUrl) {
      try {
        page = await this.lookAt(startUrl);
      } catch (e) {
        notes.push(
          `The page could not be opened, so the test was written without looking at it. ${e instanceof Error ? e.message : ''}`.trim(),
        );
      }
    }
    const res = await this.ai.completeJson(
      { userId, projectId, purpose: 'generate-test', known },
      GeneratedShape,
      {
        system: GENERATE_TEST_SYSTEM,
        messages: [
          {
            role: 'user',
            content: generateTestPrompt({
              goal: input.goal,
              variableNames: names,
              stepGroups: groups,
              page,
              startPath,
            }),
          },
        ],
        maxTokens: 3000,
        temperature: 0.2,
      },
    );
    const { steps, notes: dropped } = sanitizeSteps(
      res.value.steps,
      new Set(groups.map((g) => g.id)),
    );
    if (steps.length === 0)
      throw new UnprocessableEntityException(
        'The assistant did not produce any usable steps. Rephrase the description with more detail and try again.',
      );
    const check = TestDefinitionSchema.safeParse({ schemaVersion: 1, steps });
    if (!check.success)
      throw new UnprocessableEntityException(
        'The assistant wrote steps that do not fit together. Try again.',
      );
    return {
      name: res.value.name,
      description: res.value.description ?? '',
      steps: check.data.steps,
      notes: [...notes, ...(res.value.notes ?? []), ...dropped],
      lookedAtPage: Boolean(page),
    };
  }

  async rewriteStep(userId: string, testId: string, input: z.output<typeof C.RewriteStepSchema>) {
    const { test } = await this.lib.test(userId, testId, 'tests.write', true);
    const version = await this.prisma.testVersion.findUnique({
      where: { testCaseId_version: { testCaseId: testId, version: test.currentVersion } },
    });
    if (!version) throw new NotFoundException('That test was not found.');
    const steps = migrateDefinition(version.definition).steps;
    const i = steps.findIndex((s) => s.id === input.stepId);
    if (i < 0)
      throw new NotFoundException('That step was not found. Reload the test and try again.');
    const [{ names, known }, groups] = await Promise.all([
      this.variables(test.projectId),
      this.prisma.stepGroup.findMany({
        where: { projectId: test.projectId, archivedAt: null },
        select: { id: true, name: true },
      }),
    ]);
    const groupName = new Map(groups.map((g) => [g.id, g.name]));
    const describe = (s: Step) => describeStep(s, { stepGroup: (id) => groupName.get(id) });
    const res = await this.ai.completeJson(
      { userId, projectId: test.projectId, purpose: 'rewrite-step', known },
      RewrittenShape,
      {
        system: REWRITE_STEP_SYSTEM,
        messages: [
          {
            role: 'user',
            content: rewriteStepPrompt({
              step: steps[i],
              before: steps.slice(Math.max(0, i - 3), i).map(describe),
              after: steps.slice(i + 1, i + 4).map(describe),
              instruction: input.instruction,
              variableNames: names,
            }),
          },
        ],
        maxTokens: 1500,
        temperature: 0.2,
      },
    );
    const { steps: next, notes: dropped } = sanitizeSteps(
      res.value.steps,
      new Set(groups.map((g) => g.id)),
      `${input.stepId}-ai`,
    );
    if (next.length === 0)
      throw new UnprocessableEntityException(
        'The assistant could not turn that into valid steps. Say it another way and try again.',
      );
    // The first replacement keeps the original id so a saved diff shows one changed step.
    next[0] = { ...next[0]!, id: input.stepId } as Step;
    return { before: steps[i]!, after: next, notes: [...(res.value.notes ?? []), ...dropped] };
  }
}
