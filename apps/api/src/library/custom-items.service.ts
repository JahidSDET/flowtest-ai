import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadGatewayException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import { checkCustomCode } from '@flowtest/playwright-adapter';
import { liveToken } from '@flowtest/server-kit';
import {
  CUSTOM_CHECK_TEMPLATE,
  CUSTOM_STEP_TEMPLATE,
  CustomInputsSchema,
  DEFAULT_CHECK_INPUTS,
  DEFAULT_STEP_INPUTS,
  customsUsed,
  type CustomInput,
  type Step,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { isUniqueViolation } from '../common/db-errors.js';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

type ItemRow = {
  id: string;
  projectId: string;
  kind: string;
  name: string;
  description: string | null;
  archivedAt: Date | null;
  currentVersion: number;
  updatedAt: Date;
};
type VersionRow = {
  version: number;
  status: string;
  inputs: unknown;
  code: string;
  codeHash: string;
  testedHash: string | null;
  testedAt: Date | null;
  error: string | null;
  note: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Identifies one exact piece of code and its inputs, so a good test run cannot be reused for other code. */
export const customHash = (inputs: CustomInput[], code: string) =>
  createHash('sha256').update(JSON.stringify({ inputs, code })).digest('hex');

const problemText = (list: { line?: number; message: string }[]) =>
  list.map((p) => (p.line ? `Line ${String(p.line)}: ${p.message}` : p.message)).join(' ');

/**
 * Custom steps and checks. The code is written by an Owner or Admin, checked here (syntax and banned
 * names), run once on a sample page in the worker's sandbox, and only then published. Tests keep a
 * pointer to a published version, so editing code later never changes a test until someone updates it.
 */
@Injectable()
export class CustomItemsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private readInputs(raw: unknown): CustomInput[] {
    const p = CustomInputsSchema.safeParse(raw);
    return p.success ? p.data : [];
  }

  private async names(ids: (string | null)[]) {
    const real = [...new Set(ids.filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: real } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private versionShape(v: VersionRow, names: Map<string, string>) {
    const inputs = this.readInputs(v.inputs);
    return {
      version: v.version,
      status: v.status as 'DRAFT' | 'PUBLISHED',
      inputs,
      code: v.code,
      tested: v.testedHash !== null && v.testedHash === v.codeHash,
      testedAt: v.testedAt?.toISOString() ?? null,
      error: v.error,
      problems: checkCustomCode(v.code),
      note: v.note,
      createdByName: v.createdById ? (names.get(v.createdById) ?? null) : null,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    };
  }

  private summary(i: ItemRow, inputs: CustomInput[], hasDraft: boolean) {
    return {
      id: i.id,
      projectId: i.projectId,
      kind: i.kind as 'step' | 'check',
      name: i.name,
      description: i.description,
      archived: i.archivedAt !== null,
      currentVersion: i.currentVersion,
      inputs,
      hasDraft,
      updatedAt: i.updatedAt.toISOString(),
    };
  }

  async list(userId: string, projectId: string, q: z.output<typeof C.CustomItemListQuerySchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const archived = q.archived ?? 'exclude';
    const items = await this.prisma.customItem.findMany({
      where: {
        projectId,
        ...(q.kind && { kind: q.kind }),
        ...(archived === 'exclude' && { archivedAt: null }),
        ...(archived === 'only' && { archivedAt: { not: null } }),
        ...(q.q && { name: { contains: q.q, mode: 'insensitive' as const } }),
      },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
      include: { versions: { select: { version: true, status: true, inputs: true } } },
    });
    return {
      items: items.map((i) => {
        const cur = i.versions.find(
          (v) => v.version === i.currentVersion && v.status === 'PUBLISHED',
        );
        return this.summary(
          i,
          cur ? this.readInputs(cur.inputs) : [],
          i.versions.some((v) => v.status === 'DRAFT'),
        );
      }),
    };
  }

  private async detail(id: string) {
    const i = await this.prisma.customItem.findUniqueOrThrow({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    const names = await this.names(i.versions.map((v) => v.createdById));
    const cur = i.versions.find((v) => v.version === i.currentVersion && v.status === 'PUBLISHED');
    return {
      ...this.summary(
        i,
        cur ? this.readInputs(cur.inputs) : [],
        i.versions.some((v) => v.status === 'DRAFT'),
      ),
      versions: i.versions.map((v) => this.versionShape(v, names)),
    };
  }

  async get(userId: string, id: string) {
    await this.access(userId, id, 'content.read');
    return this.detail(id);
  }

  private async access(userId: string, id: string, action: 'content.read' | 'custom.manage') {
    const item = await this.prisma.customItem.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!item) throw new NotFoundException('That custom step or check was not found.');
    return this.lib.project(userId, item.projectId, action, action !== 'content.read');
  }

  async create(
    userId: string,
    projectId: string,
    input: z.output<typeof C.CreateCustomItemSchema>,
  ) {
    const { project } = await this.lib.project(userId, projectId, 'custom.manage', true);
    const inputs =
      input.inputs ?? (input.kind === 'check' ? DEFAULT_CHECK_INPUTS : DEFAULT_STEP_INPUTS);
    const code =
      input.code ?? (input.kind === 'check' ? CUSTOM_CHECK_TEMPLATE : CUSTOM_STEP_TEMPLATE);
    const problems = checkCustomCode(code);
    // With a proof from a good test run of exactly this code, the item is created already added.
    const proven = input.testProof !== undefined;
    if (proven) {
      if (problems.length)
        throw new UnprocessableEntityException(`Fix the code first. ${problemText(problems)}`);
      if (!this.proofOk(input.testProof, projectId, input.kind, customHash(inputs, code)))
        throw new ConflictException(
          'Run "Test this step" on a sample page first. It must pass for exactly this code before it can be added.',
        );
    }
    try {
      const item = await this.prisma.$transaction(async (tx) => {
        const created = await tx.customItem.create({
          data: {
            projectId,
            kind: input.kind,
            name: input.name,
            description: input.description ?? null,
            createdById: userId,
            ...(proven && { currentVersion: 1 }),
          },
        });
        await tx.customItemVersion.create({
          data: {
            itemId: created.id,
            version: 1,
            status: proven ? 'PUBLISHED' : 'DRAFT',
            inputs: inputs as unknown as Prisma.InputJsonValue,
            code,
            codeHash: customHash(inputs, code),
            ...(proven && { testedHash: customHash(inputs, code), testedAt: new Date() }),
            error: problems.length ? problemText(problems) : null,
            createdById: userId,
          },
        });
        return created;
      });
      await this.audit.record({
        action: 'custom_item.created',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'custom_item',
        resourceId: item.id,
        metadata: { name: item.name, kind: item.kind },
      });
      return this.detail(item.id);
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          `This project already has a custom ${input.kind} with that name. Pick another name.`,
        );
      throw e;
    }
  }

  async update(userId: string, id: string, input: z.output<typeof C.UpdateCustomItemSchema>) {
    const { project } = await this.access(userId, id, 'custom.manage');
    try {
      await this.prisma.customItem.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.description !== undefined && { description: input.description }),
        },
      });
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(
          'This project already has one with that name. Pick another name.',
        );
      throw e;
    }
    await this.audit.record({
      action: 'custom_item.updated',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'custom_item',
      resourceId: id,
      metadata: { fields: Object.keys(input).join(',') },
    });
    const { versions: _v, ...summary } = await this.detail(id);
    void _v;
    return summary;
  }

  /** Tests and step groups (their current versions) that use this item, by name. */
  private async usedBy(item: { id: string; projectId: string }) {
    const uses = (steps: unknown) =>
      Array.isArray(steps) && customsUsed(steps as Step[]).some((u) => u.itemId === item.id);
    const [tests, groups] = await Promise.all([
      this.prisma.testCase.findMany({
        where: { projectId: item.projectId },
        select: {
          name: true,
          currentVersion: true,
          versions: { select: { version: true, definition: true } },
        },
      }),
      this.prisma.stepGroup.findMany({
        where: { projectId: item.projectId },
        select: {
          name: true,
          currentVersion: true,
          versions: { select: { version: true, definition: true } },
        },
      }),
    ]);
    const hit = (r: {
      currentVersion: number;
      versions: { version: number; definition: unknown }[];
    }) => {
      const v = r.versions.find((x) => x.version === r.currentVersion);
      return !!v && uses((v.definition as { steps?: unknown } | null)?.steps);
    };
    return {
      tests: tests.filter(hit).map((t) => t.name),
      groups: groups.filter(hit).map((g) => g.name),
    };
  }

  /** Deletes for good. Refused while a test or step group uses it, so no saved test breaks silently. */
  async remove(userId: string, id: string) {
    const { project } = await this.access(userId, id, 'custom.manage');
    const item = await this.prisma.customItem.findUniqueOrThrow({ where: { id } });
    const used = await this.usedBy(item);
    if (used.tests.length || used.groups.length) {
      const list = (label: string, names: string[]) =>
        names.length
          ? ` ${label}: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${String(names.length - 10)} more` : ''}.`
          : '';
      throw new ConflictException(
        `"${item.name}" is used, so it cannot be deleted yet.${list('Tests', used.tests)}${list('Step groups', used.groups)} Remove it from those first, then delete it.`,
      );
    }
    await this.prisma.customItem.delete({ where: { id } });
    await this.audit.record({
      action: 'custom_item.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'custom_item',
      resourceId: id,
      metadata: { name: item.name, kind: item.kind },
    });
  }

  private proof(projectId: string, kind: string, hash: string) {
    return createHmac('sha256', this.env.ENCRYPTION_KEY ?? 'development')
      .update(`custom-proof:${projectId}:${kind}:${hash}`)
      .digest('hex');
  }
  private proofOk(given: string | undefined, projectId: string, kind: string, hash: string) {
    if (!given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(this.proof(projectId, kind, hash));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Runs code in the worker sandbox. Throws a readable error when the worker cannot run it. */
  private async runInWorker(payload: Record<string, unknown>) {
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.env.WORKER_URL.replace(/\/$/, '')}/try-custom`, {
        method: 'POST',
        headers: {
          'x-flowtest-live': liveToken(this.env.ENCRYPTION_KEY),
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(70_000),
      });
    } catch {
      throw new BadGatewayException(
        'The FlowTest worker could not be reached, so the code was not run. Check the system health page.',
      );
    }
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string | null;
      logs?: string[];
      vars?: Record<string, string>;
    };
    if (!res.ok) {
      const message = body.error ?? 'The code could not be run.';
      if ([400, 404, 409, 429].includes(res.status)) throw new HttpException(message, res.status);
      throw new BadGatewayException(message);
    }
    return body;
  }

  /** Tests code that has not been saved. Nothing is stored; a good run returns a proof for Add. */
  async tryNew(userId: string, projectId: string, input: z.output<typeof C.TryNewCustomSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'custom.manage', true);
    const problems = checkCustomCode(input.code);
    if (problems.length)
      throw new UnprocessableEntityException(
        `Fix the code first. ${problemText(problems)} Nothing was run.`,
      );
    const url = await this.resolveUrl(projectId, input.url, input.environmentId);
    const started = Date.now();
    const body = await this.runInWorker({
      url,
      code: input.code,
      inputs: input.sample,
      inputDefs: input.inputs,
      testIdAttribute: project.testIdAttribute,
    });
    const ok = body.ok === true;
    return {
      ok,
      error: ok ? null : (body.error ?? 'The test run failed.'),
      logs: body.logs ?? [],
      vars: body.vars ?? {},
      durationMs: Date.now() - started,
      problems: [],
      testProof: ok
        ? this.proof(projectId, input.kind, customHash(input.inputs, input.code))
        : null,
    };
  }

  /**
   * Saves what the person wrote as the draft. The newest version is replaced while it is a draft;
   * otherwise a new draft (next number) starts from it. A draft with problems is kept, with the problems shown.
   */
  async saveVersion(userId: string, id: string, input: z.output<typeof C.SaveCustomVersionSchema>) {
    const { project } = await this.access(userId, id, 'custom.manage');
    const problems = checkCustomCode(input.code);
    const codeHash = customHash(input.inputs, input.code);
    const error = problems.length ? problemText(problems) : null;
    const latest = await this.prisma.customItemVersion.findFirst({
      where: { itemId: id },
      orderBy: { version: 'desc' },
    });
    const data = {
      inputs: input.inputs as unknown as Prisma.InputJsonValue,
      code: input.code,
      codeHash,
      error,
      note: input.note ?? null,
      createdById: userId,
    };
    const row =
      latest && latest.status === 'DRAFT'
        ? await this.prisma.customItemVersion.update({
            where: { id: latest.id },
            // A change of code or inputs withdraws an earlier good test run.
            data: {
              ...data,
              ...(latest.codeHash !== codeHash && { testedHash: null, testedAt: null }),
            },
          })
        : await this.prisma.customItemVersion.create({
            data: { ...data, itemId: id, version: (latest?.version ?? 0) + 1, status: 'DRAFT' },
          });
    await this.audit.record({
      action: 'custom_item.draft_saved',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'custom_item',
      resourceId: id,
      metadata: { version: row.version },
    });
    return this.versionShape(row, await this.names([row.createdById]));
  }

  private async resolveUrl(projectId: string, url: string, environmentId?: string) {
    if (/^https?:\/\//i.test(url)) return url;
    if (!url.startsWith('/'))
      throw new UnprocessableEntityException(
        'Enter a full address like https://example.com/login, or a path like /login.',
      );
    const env = environmentId
      ? await this.prisma.environment.findFirst({ where: { id: environmentId, projectId } })
      : await this.prisma.environment.findFirst({ where: { projectId, isDefault: true } });
    if (!env?.baseUrl)
      throw new UnprocessableEntityException(
        'This project has no environment address yet. Add an environment, or enter a full address.',
      );
    return `${env.baseUrl.replace(/\/$/, '')}${url}`;
  }

  /** Runs the draft once in the worker's sandbox. A good run unlocks publishing for exactly this code. */
  async tryVersion(
    userId: string,
    id: string,
    version: number,
    input: z.output<typeof C.TryCustomSchema>,
  ) {
    const { project } = await this.access(userId, id, 'custom.manage');
    const row = await this.prisma.customItemVersion.findUnique({
      where: { itemId_version: { itemId: id, version } },
    });
    if (!row) throw new NotFoundException('That version was not found.');
    const problems = checkCustomCode(row.code);
    if (problems.length)
      throw new UnprocessableEntityException(
        `Fix the code first. ${problemText(problems)} Nothing was run.`,
      );
    const url = await this.resolveUrl(project.id, input.url, input.environmentId);
    const started = Date.now();
    const body = await this.runInWorker({
      url,
      code: row.code,
      inputs: input.inputs,
      inputDefs: this.readInputs(row.inputs),
      testIdAttribute: project.testIdAttribute,
    });
    const ok = body.ok === true;
    const updated = await this.prisma.customItemVersion.update({
      where: { id: row.id },
      data: ok
        ? { testedHash: row.codeHash, testedAt: new Date(), error: null }
        : { testedHash: null, testedAt: null, error: body.error ?? 'The test run failed.' },
    });
    await this.audit.record({
      action: 'custom_item.tried',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'custom_item',
      resourceId: id,
      metadata: { version, ok },
    });
    return {
      ok,
      error: ok ? null : (body.error ?? 'The test run failed.'),
      logs: body.logs ?? [],
      vars: body.vars ?? {},
      durationMs: Date.now() - started,
      version: this.versionShape(updated, await this.names([updated.createdById])),
    };
  }

  /** Publishing needs a draft that checks clean and has a good run for exactly this code. */
  async publish(
    userId: string,
    id: string,
    version: number,
    input: z.output<typeof C.PublishCustomSchema>,
  ) {
    const { project } = await this.access(userId, id, 'custom.manage');
    const row = await this.prisma.customItemVersion.findUnique({
      where: { itemId_version: { itemId: id, version } },
    });
    if (!row) throw new NotFoundException('That version was not found.');
    if (row.status === 'PUBLISHED')
      throw new ConflictException('This version is already published.');
    const problems = checkCustomCode(row.code);
    if (problems.length)
      throw new UnprocessableEntityException(`Fix the code first. ${problemText(problems)}`);
    if (row.testedHash !== row.codeHash)
      throw new ConflictException(
        'Run "Test this step" on a sample page first. It must pass for exactly this code before it can be added.',
      );
    await this.prisma.$transaction([
      this.prisma.customItemVersion.update({
        where: { id: row.id },
        data: {
          status: 'PUBLISHED',
          error: null,
          ...(input.note !== undefined && { note: input.note }),
        },
      }),
      this.prisma.customItem.update({ where: { id }, data: { currentVersion: version } }),
    ]);
    await this.audit.record({
      action: 'custom_item.published',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'custom_item',
      resourceId: id,
      metadata: { version },
    });
    return this.detail(id);
  }
}
