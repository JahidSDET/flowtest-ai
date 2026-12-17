import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import type { Prisma, PrismaClient } from '@flowtest/db';
import { buildDraft, variablesUsed } from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import type { StorageDriver } from '@flowtest/server-kit';
import { PRISMA, STORAGE } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { TestsService } from './tests.service.js';

type RecordingRow = Awaited<ReturnType<PrismaClient['recording']['findUniqueOrThrow']>>;

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** The first bytes of a real PNG or JPEG. The upload's own content-type header is not trusted. */
function sniffImage(bytes: Buffer): { type: string; ext: string } | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return { type: 'image/png', ext: 'png' };
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { type: 'image/jpeg', ext: 'jpg' };
  }
  return null;
}

@Injectable()
export class RecordingsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TestsService) private readonly tests: TestsService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  private view(r: RecordingRow, captureScreenshots: boolean) {
    return {
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      startUrl: r.startUrl,
      status: r.status,
      lastSeq: r.lastSeq,
      captureScreenshots,
      testId: r.testCaseId,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /** A recording belongs to the person who started it; anyone else gets "not found". */
  private async own(userId: string, id: string, requireOpen: boolean) {
    const msg = 'That recording was not found.';
    const rec = await this.prisma.recording.findUnique({ where: { id } });
    if (!rec || rec.userId !== userId) throw new NotFoundException(msg);
    const { project } = await this.lib.project(userId, rec.projectId, 'tests.write', true);
    if (requireOpen && rec.status !== 'RECORDING') {
      throw new ConflictException(
        'This recording has already ended. Start a new one to record more.',
      );
    }
    return { rec, project };
  }

  async create(userId: string, projectId: string, input: z.output<typeof C.CreateRecordingSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    let host = input.startUrl;
    try {
      host = new URL(input.startUrl).host;
    } catch {
      /* the schema already checked it is a URL */
    }
    const rec = await this.prisma.recording.create({
      data: {
        projectId,
        userId,
        startUrl: input.startUrl,
        name: input.name?.trim() || `Recording of ${host}`,
      },
    });
    return this.view(rec, project.captureScreenshots);
  }

  async get(userId: string, id: string) {
    const { rec, project } = await this.own(userId, id, false);
    return this.view(rec, project.captureScreenshots);
  }

  async postEvents(userId: string, id: string, input: z.output<typeof C.PostEventsSchema>) {
    const { rec } = await this.own(userId, id, true);
    const fresh = input.events.filter((e) => e.seq > rec.lastSeq).sort((a, b) => a.seq - b.seq);
    if (fresh.length === 0) return { lastSeq: rec.lastSeq };
    fresh.forEach((e, i) => {
      if (e.seq !== rec.lastSeq + 1 + i) {
        throw new ConflictException(
          `Steps arrived out of order. Resume from step ${rec.lastSeq + 1}.`,
        );
      }
    });
    const lastSeq = fresh[fresh.length - 1]!.seq;
    await this.prisma.$transaction(async (tx) => {
      // Moves lastSeq only if nobody else did meanwhile, so two senders cannot interleave.
      const moved = await tx.recording.updateMany({
        where: { id, lastSeq: rec.lastSeq, status: 'RECORDING' },
        data: { lastSeq },
      });
      if (moved.count !== 1) {
        throw new ConflictException('This recording changed while sending. Try again.');
      }
      await tx.recordingEvent.createMany({
        data: fresh.map((e) => ({
          recordingId: id,
          seq: e.seq,
          op: e.op,
          step: e.op === 'add' ? (e.step as unknown as Prisma.InputJsonValue) : undefined,
        })),
      });
    });
    return { lastSeq };
  }

  async putScreenshot(userId: string, id: string, stepId: string, body: unknown) {
    const { rec, project } = await this.own(userId, id, true);
    if (!project.captureScreenshots) {
      // The extension drops a screenshot the server refuses, so nothing is retried.
      throw new ConflictException(
        'Screenshots are turned off for this project. Turn them on in the project settings to save them.',
      );
    }
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException('Send the screenshot as a PNG or JPEG image.');
    }
    if (body.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('That screenshot is larger than 4 MB. Try a smaller window.');
    }
    const image = sniffImage(body);
    if (!image) throw new BadRequestException('Only PNG and JPEG screenshots are accepted.');
    if (!/^[\w-]{1,64}$/.test(stepId)) throw new BadRequestException('That step id is not valid.');
    const key = await this.storage.put(body, image.ext);
    const data = { storageKey: key, contentType: image.type, bytes: body.length };
    try {
      const existing = await this.prisma.artifact.findUnique({
        where: { recordingId_stepId: { recordingId: id, stepId } },
      });
      const row = existing
        ? await this.prisma.artifact.update({ where: { id: existing.id }, data })
        : await this.prisma.artifact.create({
            data: {
              ...data,
              projectId: rec.projectId,
              kind: 'screenshot',
              recordingId: id,
              stepId,
            },
          });
      if (existing) await this.storage.remove(existing.storageKey);
      return { id: row.id, stepId, contentType: row.contentType, bytes: row.bytes };
    } catch (e) {
      await this.storage.remove(key);
      throw e;
    }
  }

  async finish(userId: string, id: string, input: z.output<typeof C.FinishRecordingSchema>) {
    const { rec, project } = await this.own(userId, id, false);
    if (rec.status === 'FINISHED' && rec.testCaseId)
      return this.finished(rec.testCaseId, project.id);
    if (rec.status !== 'RECORDING') {
      throw new ConflictException('This recording was discarded, so it cannot become a test.');
    }
    const events = await this.prisma.recordingEvent.findMany({
      where: { recordingId: id },
      orderBy: { seq: 'asc' },
    });
    const { definition } = buildDraft(
      events.map((e) =>
        e.op === 'undo'
          ? { seq: e.seq, op: 'undo' as const }
          : { seq: e.seq, op: 'add' as const, step: e.step },
      ),
      project.testIdAttribute,
    );
    if (definition.steps.length === 0) {
      throw new BadRequestException(
        'Nothing was recorded yet. Click through your flow first, then stop the recording.',
      );
    }
    // Claim the recording so a double click cannot make two tests.
    const claimed = await this.prisma.recording.updateMany({
      where: { id, status: 'RECORDING' },
      data: { status: 'FINISHED', finishedAt: new Date() },
    });
    if (claimed.count !== 1) throw new ConflictException('This recording is already being saved.');
    let test;
    try {
      test = await this.tests.create(userId, rec.projectId, {
        name: input.name ?? rec.name,
        suiteId: input.suiteId ?? null,
        status: 'DRAFT',
        definition,
      });
    } catch (e) {
      await this.prisma.recording.update({
        where: { id },
        data: { status: 'RECORDING', finishedAt: null },
      });
      throw e;
    }
    await this.prisma.recording.update({ where: { id }, data: { testCaseId: test.id } });
    // Keep screenshots for steps that made it into the test; drop the rest (undone or skipped steps).
    const keep = new Set(definition.steps.map((s) => s.id));
    const shots = await this.prisma.artifact.findMany({ where: { recordingId: id } });
    for (const a of shots) {
      if (a.stepId && keep.has(a.stepId)) {
        await this.prisma.artifact.update({ where: { id: a.id }, data: { testCaseId: test.id } });
      } else {
        await this.storage.remove(a.storageKey);
        await this.prisma.artifact.delete({ where: { id: a.id } });
      }
    }
    await this.audit.record({
      action: 'recording.finished',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'recording',
      resourceId: id,
      metadata: { testId: test.id, steps: definition.steps.length },
    });
    return this.finished(test.id, project.id);
  }

  /**
   * Ends a live recording and returns its steps for a test that is open in the editor.
   * The editor appends them and saves the version itself, so unsaved edits are never overwritten.
   * Calling it again for the same test returns the same steps.
   */
  async addToTest(userId: string, id: string, testId: string) {
    const { rec, project } = await this.own(userId, id, false);
    const { test } = await this.lib.test(userId, testId, 'tests.write', true);
    if (test.projectId !== rec.projectId) {
      throw new BadRequestException('That test is in a different project than the recording.');
    }
    if (rec.status === 'DISCARDED') {
      throw new ConflictException('This recording was discarded, so its steps are gone.');
    }
    if (rec.status === 'FINISHED' && rec.testCaseId !== testId) {
      throw new ConflictException('This recording already became another test.');
    }
    const events = await this.prisma.recordingEvent.findMany({
      where: { recordingId: id },
      orderBy: { seq: 'asc' },
    });
    const { definition } = buildDraft(
      events.map((e) =>
        e.op === 'undo'
          ? { seq: e.seq, op: 'undo' as const }
          : { seq: e.seq, op: 'add' as const, step: e.step },
      ),
      project.testIdAttribute,
    );
    if (definition.steps.length === 0) {
      throw new BadRequestException(
        'Nothing was recorded yet. Click through your flow first, then stop the recording.',
      );
    }
    if (rec.status === 'RECORDING') {
      const claimed = await this.prisma.recording.updateMany({
        where: { id, status: 'RECORDING' },
        data: { status: 'FINISHED', finishedAt: new Date(), testCaseId: testId },
      });
      if (claimed.count === 1) {
        const keep = new Set(definition.steps.map((s) => s.id));
        const shots = await this.prisma.artifact.findMany({ where: { recordingId: id } });
        for (const a of shots) {
          if (a.stepId && keep.has(a.stepId)) {
            await this.prisma.artifact.update({
              where: { id: a.id },
              data: { testCaseId: testId },
            });
          } else {
            await this.storage.remove(a.storageKey);
            await this.prisma.artifact.delete({ where: { id: a.id } });
          }
        }
        await this.audit.record({
          action: 'recording.finished',
          organizationId: project.organizationId,
          actorUserId: userId,
          resourceType: 'recording',
          resourceId: id,
          metadata: { testId, steps: definition.steps.length },
        });
      }
    }
    const used = variablesUsed(definition.steps);
    const have = new Set(
      (
        await this.prisma.variable.findMany({
          where: { projectId: rec.projectId },
          select: { key: true },
        })
      ).map((v) => v.key),
    );
    for (const k of await this.loginKeys(rec.projectId)) have.add(k);
    return { steps: definition.steps, missingVariables: used.filter((k) => !have.has(k)) };
  }

  /** {{username}} and {{password}} count as defined when an environment of the project saves them. */
  private async loginKeys(projectId: string): Promise<string[]> {
    const envs = await this.prisma.environment.findMany({
      where: { projectId },
      select: { username: true, password: true },
    });
    const keys: string[] = [];
    if (envs.some((e) => e.username)) keys.push('username');
    if (envs.some((e) => e.password)) keys.push('password');
    return keys;
  }

  private async finished(testId: string, projectId: string) {
    const version = await this.prisma.testVersion.findFirst({
      where: { testCaseId: testId },
      orderBy: { version: 'desc' },
    });
    const parsed = (version?.definition ?? { steps: [] }) as {
      steps: Parameters<typeof variablesUsed>[0];
    };
    const used = variablesUsed(parsed.steps);
    const have = new Set(
      (await this.prisma.variable.findMany({ where: { projectId }, select: { key: true } })).map(
        (v) => v.key,
      ),
    );
    for (const k of await this.loginKeys(projectId)) have.add(k);
    return {
      testId,
      stepCount: parsed.steps.length,
      missingVariables: used.filter((k) => !have.has(k)),
    };
  }

  async discard(userId: string, id: string) {
    const { rec, project } = await this.own(userId, id, false);
    if (rec.status === 'FINISHED') {
      throw new ConflictException('This recording is already a test. Archive the test instead.');
    }
    if (rec.status === 'DISCARDED') return this.view(rec, project.captureScreenshots);
    const shots = await this.prisma.artifact.findMany({ where: { recordingId: id } });
    for (const a of shots) await this.storage.remove(a.storageKey);
    await this.prisma.$transaction([
      this.prisma.artifact.deleteMany({ where: { recordingId: id } }),
      this.prisma.recordingEvent.deleteMany({ where: { recordingId: id } }),
    ]);
    const row = await this.prisma.recording.update({
      where: { id },
      data: { status: 'DISCARDED', finishedAt: new Date() },
    });
    await this.audit.record({
      action: 'recording.discarded',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'recording',
      resourceId: id,
    });
    return this.view(row, project.captureScreenshots);
  }

  async testScreenshots(userId: string, testId: string) {
    await this.lib.test(userId, testId, 'content.read');
    const rows = await this.prisma.artifact.findMany({
      where: { testCaseId: testId, kind: 'screenshot' },
      orderBy: { createdAt: 'asc' },
    });
    return {
      items: rows.map((a) => ({
        id: a.id,
        stepId: a.stepId,
        contentType: a.contentType,
        bytes: a.bytes,
      })),
    };
  }

  async artifactContent(userId: string, artifactId: string) {
    const msg = 'That file was not found.';
    const a = await this.prisma.artifact.findUnique({
      where: { id: artifactId },
      include: { project: true, recording: true },
    });
    if (!a) throw new NotFoundException(msg);
    await this.lib.project(userId, a.projectId, 'content.read');
    // Until the recording becomes a test, only the person recording may see its screenshots.
    if (!a.testCaseId && a.recording && a.recording.userId !== userId) {
      throw new NotFoundException(msg);
    }
    const bytes = await this.storage.get(a.storageKey).catch(() => {
      throw new NotFoundException(msg);
    });
    return { bytes, contentType: a.contentType };
  }
}
