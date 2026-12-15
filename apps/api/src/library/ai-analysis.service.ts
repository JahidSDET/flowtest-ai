import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ASSISTANT_SYSTEM,
  EXPLAIN_FAILURE_SYSTEM,
  GROUP_FAILURES_SYSTEM,
  assistantPrompt,
  explainFailurePrompt,
  groupFailuresPrompt,
  type KnownValue,
} from '@flowtest/ai';
import { describeStep, migrateDefinition, type Step } from '@flowtest/test-format';
import type { SecretBox } from '@flowtest/server-kit';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { z } from 'zod';
import { AiService } from '../ai/ai.service.js';
import { sanitizeSteps } from '../ai/sanitize.js';
import { PRISMA, SECRET_BOX } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';

const Explained = z.object({
  summary: z.string().max(600),
  cause: z.string().max(1500),
  suggestions: z.array(z.string().max(400)).max(6).default([]),
  fix: z
    .object({
      stepId: z.string().optional(),
      explanation: z.string().max(600),
      steps: z.array(z.unknown()).min(1).max(6),
    })
    .nullish(),
});
const Grouped = z.object({
  groups: z
    .array(
      z.object({
        title: z.string().max(120),
        cause: z.string().max(600),
        suggestion: z.string().max(600),
        runIds: z.array(z.string()).max(200),
      }),
    )
    .max(30),
});

const FAILED = ['FAILED', 'ERROR', 'TIMED_OUT'] as const;
/** Page address without the query string or fragment, which can carry tokens. */
const safeUrl = (u: string | null) => {
  if (!u) return null;
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`;
  } catch {
    return u.split(/[?#]/)[0] ?? null;
  }
};

@Injectable()
export class AiAnalysisService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AiService) private readonly ai: AiService,
  ) {}

  private async known(projectId: string) {
    const rows = await this.prisma.variable.findMany({ where: { projectId } });
    const known: KnownValue[] = rows
      .filter((v) => v.isSecret)
      .flatMap((v) => {
        try {
          return [{ name: v.key, value: this.secrets.decrypt(v.value) }];
        } catch {
          return [];
        }
      });
    return { names: [...new Set(rows.map((v) => v.key))], known };
  }

  async explain(userId: string, runId: string, input: z.output<typeof C.ExplainFailureSchema>) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: { testCase: true, testVersion: true },
    });
    if (!run) throw new NotFoundException('That run was not found.');
    await this.lib.project(userId, run.projectId, 'runs.start');
    const results = await this.prisma.runResult.findMany({
      where: { runId, ...(input.resultId ? { id: input.resultId } : {}) },
      orderBy: [{ attempt: 'desc' }, { rowIndex: 'asc' }],
      include: { steps: { orderBy: { position: 'asc' } } },
    });
    const result = results.find((r) => r.steps.some((s) => s.status === 'FAILED'));
    const failed = result?.steps.find(
      (s) =>
        s.status === 'FAILED' && (input.position === undefined || s.position === input.position),
    );
    if (!result || !failed)
      throw new UnprocessableEntityException(
        'This run has no failed step to explain. Open a run that failed and try again.',
      );
    const steps = migrateDefinition(run.testVersion.definition).steps;
    const step = steps.find((s) => s.id === failed.stepId);
    const groups = await this.prisma.stepGroup.findMany({
      where: { projectId: run.projectId },
      select: { id: true, name: true },
    });
    const { names, known } = await this.known(run.projectId);
    const logs = (result.logs as C.RunLog[])
      .filter(
        (l) =>
          l.kind !== 'console' &&
          failed.atMs !== null &&
          l.at <= failed.atMs + 500 &&
          l.at >= failed.atMs - 8000,
      )
      .slice(-8)
      .map((l) => `${l.kind}: ${l.text}`);
    const res = await this.ai.completeJson(
      { userId, projectId: run.projectId, purpose: 'explain-failure', known },
      Explained,
      {
        system: EXPLAIN_FAILURE_SYSTEM,
        messages: [
          {
            role: 'user',
            content: explainFailurePrompt({
              testName: run.testCase.name,
              stepJson: step ?? null,
              stepSentence: failed.description,
              error: failed.error ?? '(none)',
              pageUrl: safeUrl(failed.pageUrl),
              locator: failed.locator,
              healed: (failed.heals as C.Heal[]).map((h) => `${h.from.value} -> ${h.to.value}`),
              before: result.steps
                .filter((s) => s.position < failed.position)
                .map((s) => s.description)
                .slice(-6),
              browserLog: logs,
              variableNames: names,
            }),
          },
        ],
        maxTokens: 1800,
        temperature: 0.2,
      },
    );
    let fix: z.output<typeof C.FailureExplanationSchema>['fix'] = null;
    // A fix is only offered for a step of the test itself, not one inside a step group.
    if (res.value.fix && step) {
      const clean = sanitizeSteps(
        res.value.fix.steps,
        new Set(groups.map((g) => g.id)),
        `${step.id}-fix`,
      );
      if (clean.steps.length > 0) {
        clean.steps[0] = { ...clean.steps[0]!, id: step.id } as Step;
        fix = {
          testId: run.testCaseId,
          stepId: step.id,
          explanation: res.value.fix.explanation,
          before: step,
          after: clean.steps,
        };
      }
    }
    return {
      summary: res.value.summary,
      cause: res.value.cause,
      suggestions: res.value.suggestions,
      fix,
    };
  }

  async groupFailures(userId: string, suiteRunId: string) {
    const sr = await this.prisma.suiteRun.findUnique({ where: { id: suiteRunId } });
    if (!sr) throw new NotFoundException('That suite run was not found.');
    await this.lib.project(userId, sr.projectId, 'runs.start');
    const runs = await this.prisma.run.findMany({
      where: { suiteRunId, status: { in: [...FAILED] } },
      include: { testCase: { select: { name: true } } },
      take: 60,
    });
    if (runs.length === 0) return { failed: 0, groups: [] };
    const failures = await Promise.all(
      runs.map(async (r) => {
        const step = await this.prisma.stepResult.findFirst({
          where: { status: 'FAILED', runResult: { runId: r.id } },
          orderBy: { position: 'asc' },
        });
        return {
          runId: r.id,
          test: r.testCase.name,
          step: step?.description ?? '(no step: the run itself failed)',
          error: step?.error ?? r.error ?? '(no message)',
        };
      }),
    );
    const { known } = await this.known(sr.projectId);
    const res = await this.ai.completeJson(
      { userId, projectId: sr.projectId, purpose: 'group-failures', known },
      Grouped,
      {
        system: GROUP_FAILURES_SYSTEM,
        messages: [{ role: 'user', content: groupFailuresPrompt(failures) }],
        maxTokens: 2000,
        temperature: 0.1,
      },
    );
    const ids = new Set(failures.map((f) => f.runId));
    const groups = res.value.groups
      .map((g) => ({ ...g, runIds: g.runIds.filter((id) => ids.has(id)) }))
      .filter((g) => g.runIds.length > 0);
    // Anything the model left out still shows up, so no failure is hidden.
    const placed = new Set(groups.flatMap((g) => g.runIds));
    const rest = failures.filter((f) => !placed.has(f.runId)).map((f) => f.runId);
    if (rest.length > 0)
      groups.push({
        title: 'Not grouped',
        cause: 'These failures did not clearly share a cause with the others.',
        suggestion: 'Open each one and use "Explain this failure".',
        runIds: rest,
      });
    return { failed: failures.length, groups };
  }

  async ask(userId: string, projectId: string, input: z.output<typeof C.AskAssistantSchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const parts: string[] = [];
    if (input.testId) {
      const test = await this.prisma.testCase.findFirst({
        where: { id: input.testId, projectId },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      });
      if (!test) throw new NotFoundException('That test was not found.');
      const steps = test.versions[0] ? migrateDefinition(test.versions[0].definition).steps : [];
      const groups = await this.prisma.stepGroup.findMany({
        where: { projectId },
        select: { id: true, name: true },
      });
      const gn = new Map(groups.map((g) => [g.id, g.name]));
      const recent = await this.prisma.run.findMany({
        where: { testCaseId: test.id },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { status: true, createdAt: true, error: true },
      });
      parts.push(
        `Test "${test.name}" (status ${test.status}, version ${test.currentVersion}).`,
        `Steps:\n${steps.map((s, i) => `${i + 1}. ${describeStep(s, { stepGroup: (id) => gn.get(id) })}`).join('\n') || '(none)'}`,
        `Last runs: ${recent.map((r) => `${r.status} on ${r.createdAt.toISOString().slice(0, 10)}${r.error ? ` (${r.error})` : ''}`).join('; ') || 'none yet'}`,
      );
    }
    if (input.runId) {
      const run = await this.prisma.run.findFirst({
        where: { id: input.runId, projectId },
        include: { testCase: { select: { name: true } } },
      });
      if (!run) throw new NotFoundException('That run was not found.');
      const failedSteps = await this.prisma.stepResult.findMany({
        where: { status: 'FAILED', runResult: { runId: run.id } },
        take: 5,
      });
      parts.push(
        `Run of "${run.testCase.name}": ${run.status}${run.error ? `, ${run.error}` : ''}.`,
        `Failed steps: ${failedSteps.map((s) => `${s.description} -> ${s.error ?? 'no message'}`).join('; ') || 'none'}`,
      );
    }
    if (parts.length === 0) {
      const [tests, runs] = await Promise.all([
        this.prisma.testCase.count({ where: { projectId, archivedAt: null } }),
        this.prisma.run.groupBy({ by: ['status'], where: { projectId }, _count: true }),
      ]);
      parts.push(
        `The project has ${tests} tests.`,
        `Runs so far by result: ${runs.map((r) => `${r.status} ${r._count}`).join(', ') || 'none'}.`,
      );
    }
    const { known } = await this.known(projectId);
    const res = await this.ai.complete(
      { userId, projectId, purpose: 'assistant', known },
      {
        system: ASSISTANT_SYSTEM,
        messages: [{ role: 'user', content: assistantPrompt(input.question, parts.join('\n\n')) }],
        maxTokens: 900,
        temperature: 0.3,
      },
    );
    return { answer: res.text.trim() };
  }
}
