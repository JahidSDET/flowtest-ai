import { projectHealth } from './project-health.js';
import { statfs, access, mkdir, constants, writeFile, rm, readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type * as C from '@flowtest/contracts';
import { Prisma, type PrismaClient } from '@flowtest/db';
import { defaultStorageDir, type SecretBox } from '@flowtest/server-kit';
import { migrateDefinition } from '@flowtest/test-format';
import { AccessService } from '../accounts/access.service.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import { nameKey } from '../common/unique-name.js';
import type { Env } from '../config.js';
import { countOnOlderKey } from '../cli/rotate.js';

type Light = 'ok' | 'warning' | 'problem' | 'unknown';
const DAY = 24 * 60 * 60 * 1000;
/** Written by deploy/install/backup.sh into the storage folder. */
const BACKUP_STATUS_FILE = '.backup-status.json';
/** A nightly backup that is older than this is flagged. */
const BACKUP_STALE_HOURS = 36;
const dir = path.dirname(fileURLToPath(import.meta.url));

@Injectable()
export class OverviewService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  // ---- dashboard ----
  async dashboard(userId: string): Promise<z.output<typeof C.DashboardSchema>> {
    const m = await this.access.organizationOf(userId);
    const org = { organizationId: m.organizationId };
    const since = new Date(Date.now() - 7 * DAY);
    const projects = await this.prisma.project.findMany({
      where: { ...org, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    const ids = projects.map((p) => p.id);
    const [tests, suites, lastTests, runs7, passed7, versions, readyBy] = await Promise.all([
      this.prisma.testCase.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, archivedAt: null },
        _count: true,
      }),
      this.prisma.testSuite.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids } },
        _count: true,
      }),
      this.prisma.testCase.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids } },
        _max: { updatedAt: true },
      }),
      this.prisma.run.count({ where: { project: org, createdAt: { gte: since } } }),
      this.prisma.run.count({
        where: { project: org, createdAt: { gte: since }, status: 'PASSED' },
      }),
      this.prisma.testVersion.findMany({
        where: { testCase: { archivedAt: null, project: { ...org, archivedAt: null } } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: {
          testCase: {
            select: { id: true, name: true, project: { select: { id: true, name: true } } },
          },
        },
      }),
      this.prisma.testCase.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, archivedAt: null, status: 'READY' },
        _count: true,
      }),
    ]);
    // One query for the newest run of each project, not one per project.
    const latestRuns = ids.length
      ? await this.prisma.run.findMany({
          where: { projectId: { in: ids } },
          orderBy: { createdAt: 'desc' },
          distinct: ['projectId'],
          select: { projectId: true, status: true },
        })
      : [];
    const health = await projectHealth(this.prisma, ids);
    const attention = await this.needsAttention(org.organizationId);
    const [recent, window, ready] = await Promise.all([
      this.prisma.run.findMany({
        where: { project: { ...org, archivedAt: null } },
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          status: true,
          kind: true,
          browser: true,
          createdAt: true,
          startedAt: true,
          finishedAt: true,
          project: { select: { id: true, name: true } },
          testCase: { select: { name: true } },
          environment: { select: { name: true } },
        },
      }),
      // Capped so one very busy week cannot make the dashboard slow.
      this.prisma.run.findMany({
        where: { project: org, createdAt: { gte: since } },
        select: { createdAt: true, status: true, kind: true },
        take: 20_000,
      }),
      this.prisma.testCase.count({
        where: { archivedAt: null, status: 'READY', project: { ...org, archivedAt: null } },
      }),
    ]);
    const days = new Map<string, { passed: number; failed: number; other: number }>();
    for (let i = 6; i >= 0; i--) {
      days.set(new Date(Date.now() - i * DAY).toISOString().slice(0, 10), {
        passed: 0,
        failed: 0,
        other: 0,
      });
    }
    for (const r of window) {
      const d = days.get(r.createdAt.toISOString().slice(0, 10));
      if (!d) continue;
      if (r.status === 'PASSED') d.passed++;
      else if (r.status === 'FAILED' || r.status === 'ERROR' || r.status === 'TIMED_OUT')
        d.failed++;
      else d.other++;
    }
    const failed7 = window.filter((r) =>
      ['FAILED', 'ERROR', 'TIMED_OUT'].includes(r.status),
    ).length;
    const authors = await this.prisma.user.findMany({
      where: { id: { in: versions.map((v) => v.createdById).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const by = <T extends { projectId: string }>(rows: T[]) =>
      new Map(rows.map((r) => [r.projectId, r]));
    const testBy = by(tests);
    const suiteBy = by(suites);
    const lastBy = by(lastTests);
    const runBy = by(latestRuns);
    const authorName = new Map(authors.map((a) => [a.id, a.name]));
    const items = projects.map((p) => {
      const touched = lastBy.get(p.id)?._max.updatedAt;
      return {
        id: p.id,
        name: p.name,
        kind: p.kind === 'API' ? ('API' as const) : ('UI' as const),
        description: p.description,
        testCount: testBy.get(p.id)?._count ?? 0,
        readyCount: by(readyBy).get(p.id)?._count ?? 0,
        suiteCount: suiteBy.get(p.id)?._count ?? 0,
        lastRunStatus: runBy.get(p.id)?.status ?? null,
        health: health.get(p.id)?.health ?? ('NO_RUNS' as const),
        passRate: health.get(p.id)?.passRate ?? null,
        lastActivityAt: (touched && touched > p.updatedAt ? touched : p.updatedAt).toISOString(),
      };
    });
    return {
      totals: {
        projects: items.length,
        tests: items.reduce((n, p) => n + p.testCount, 0),
        runsLast7Days: runs7,
        passedLast7Days: passed7,
        failedLast7Days: failed7,
        readyTests: ready,
      },
      runsByDay: [...days].map(([date, v]) => ({ date, ...v })),
      byKind: (['UI', 'API', 'UI_API'] as const).map((kind) => {
        const mine = window.filter(
          (r) => r.kind === kind && !['QUEUED', 'RUNNING', 'CANCELLED'].includes(r.status),
        );
        return {
          kind,
          finished: mine.length,
          passed: mine.filter((r) => r.status === 'PASSED').length,
        };
      }),
      recentRuns: recent.map((r) => ({
        id: r.id,
        projectId: r.project.id,
        projectName: r.project.name,
        testName: r.testCase.name,
        environmentName: r.environment?.name ?? null,
        browser: r.browser,
        kind: r.kind as 'UI' | 'API' | 'UI_API',
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        durationMs:
          r.startedAt && r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
      })),
      projects: items.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt)),
      needsAttention: attention,
      recentChanges: versions.map((v) => ({
        testId: v.testCase.id,
        testName: v.testCase.name,
        projectId: v.testCase.project.id,
        projectName: v.testCase.project.name,
        version: v.version,
        authorName: (v.createdById && authorName.get(v.createdById)) || null,
        at: v.createdAt.toISOString(),
      })),
    };
  }

  /** Tests whose newest finished run failed: what to look at first, with the step and the error. */
  private async needsAttention(organizationId: string, limit = 8) {
    const runs = await this.prisma.run.findMany({
      where: {
        project: { organizationId, archivedAt: null },
        testCase: { archivedAt: null },
        status: { in: ['PASSED', 'FAILED', 'ERROR', 'TIMED_OUT'] },
        createdAt: { gte: new Date(Date.now() - 30 * DAY) },
      },
      orderBy: { createdAt: 'desc' },
      take: 3000,
      select: {
        id: true,
        status: true,
        error: true,
        createdAt: true,
        finishedAt: true,
        testCase: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        results: {
          orderBy: { attempt: 'desc' },
          take: 1,
          select: {
            error: true,
            steps: {
              where: { status: 'FAILED' },
              orderBy: { position: 'asc' },
              take: 1,
              select: { position: true, description: true, error: true },
            },
          },
        },
      },
    });
    const seen = new Set<string>();
    const dismissed = new Map(
      (
        await this.prisma.attentionDismissal.findMany({
          where: { organizationId },
          select: { testCaseId: true, runId: true },
        })
      ).map((d) => [d.testCaseId, d.runId]),
    );
    const out: z.output<typeof C.DashboardSchema>['needsAttention'] = [];
    for (const r of runs) {
      if (seen.has(r.testCase.id)) continue;
      seen.add(r.testCase.id);
      if (r.status === 'PASSED') continue;
      // Hidden by the team; a newer failed run has a new id, so it shows again.
      if (dismissed.get(r.testCase.id) === r.id) continue;
      const step = r.results[0]?.steps[0];
      out.push({
        testId: r.testCase.id,
        testName: r.testCase.name,
        projectId: r.project.id,
        projectName: r.project.name,
        runId: r.id,
        finishedAt: (r.finishedAt ?? r.createdAt).toISOString(),
        failedStep: step ? `Step ${step.position + 1}: ${step.description}` : null,
        error: (step?.error ?? r.results[0]?.error ?? r.error ?? null)?.slice(0, 300) ?? null,
      });
      if (limit && out.length >= limit) break;
    }
    return out;
  }

  /** Hides one failure (or all on the list) from the dashboard. The runs stay in the history. */
  async dismissAttention(userId: string, testId?: string) {
    const m = await this.access.organizationOf(userId);
    await this.access.requireRole(userId, m.organizationId, 'runs.start');
    const items = (await this.needsAttention(m.organizationId, 0)).filter(
      (i) => !testId || i.testId === testId,
    );
    for (const i of items) {
      await this.prisma.attentionDismissal.upsert({
        where: { testCaseId: i.testId },
        create: {
          testCaseId: i.testId,
          organizationId: m.organizationId,
          runId: i.runId,
          dismissedById: userId,
        },
        update: { runId: i.runId, dismissedById: userId, createdAt: new Date() },
      });
    }
    return { dismissed: items.length };
  }

  // ---- search ----
  async search(userId: string, q: string): Promise<z.output<typeof C.SearchResultSchema>> {
    const m = await this.access.organizationOf(userId);
    const live = { organizationId: m.organizationId, archivedAt: null };
    const match = { contains: q, mode: 'insensitive' as const };
    const [projects, tests, groups] = await Promise.all([
      this.prisma.project.findMany({
        where: { ...live, OR: [{ name: match }, { description: match }] },
        orderBy: { name: 'asc' },
        take: 6,
      }),
      this.prisma.testCase.findMany({
        where: { archivedAt: null, project: live, OR: [{ name: match }, { description: match }] },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        include: { project: { select: { name: true } } },
      }),
      this.prisma.stepGroup.findMany({
        where: { archivedAt: null, project: live, OR: [{ name: match }, { description: match }] },
        orderBy: { name: 'asc' },
        take: 6,
        include: { project: { select: { name: true } } },
      }),
    ]);
    return {
      items: [
        ...projects.map((p) => ({
          kind: 'project' as const,
          id: p.id,
          title: p.name,
          subtitle: p.description,
          projectId: p.id,
        })),
        ...tests.map((t) => ({
          kind: 'test' as const,
          id: t.id,
          title: t.name,
          subtitle: t.project.name,
          projectId: t.projectId,
        })),
        ...groups.map((g) => ({
          kind: 'step_group' as const,
          id: g.id,
          title: g.name,
          subtitle: g.project.name,
          projectId: g.projectId,
        })),
      ],
    };
  }

  // ---- system health ----
  async health(userId: string): Promise<z.output<typeof C.SystemHealthSchema>> {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'org.settings');
    const [install, db, storage, worker, onOlder] = await Promise.all([
      this.prisma.installSettings.findUnique({ where: { id: 'install' } }),
      this.databaseStatus(),
      this.storageStatus(),
      this.workerStatus(),
      countOnOlderKey(this.prisma, this.box.currentVersion).catch(() => -1),
    ]);
    return {
      version: process.env.APP_VERSION ?? '0.1.0',
      instanceName: install?.instanceName ?? 'FlowTest Genius',
      uptimeSeconds: Math.round(process.uptime()),
      database: db,
      storage,
      worker: { status: worker },
      encryption: {
        status: onOlder < 0 ? 'unknown' : onOlder > 0 ? 'warning' : 'ok',
        keyVersion: this.box.currentVersion,
        valuesOnOlderKey: Math.max(onOlder, 0),
      },
      email: { configured: Boolean(this.env.SMTP_URL) },
      license: { status: install?.licenseKey || this.env.LICENSE_KEY ? 'set' : 'not_set' },
      backup: await this.backupStatus(),
    };
  }

  /** backup.sh leaves a small note in the storage folder when it finishes (restore.sh keeps it). */
  private async backupStatus() {
    const none = { status: 'unknown' as const, lastBackupAt: null, sizeBytes: null };
    try {
      const raw = await readFile(
        path.join(path.resolve(defaultStorageDir(this.env)), BACKUP_STATUS_FILE),
        'utf8',
      );
      const note = JSON.parse(raw) as { createdAt?: unknown; sizeBytes?: unknown };
      const at = typeof note.createdAt === 'string' ? Date.parse(note.createdAt) : NaN;
      if (Number.isNaN(at)) return none;
      const size = typeof note.sizeBytes === 'number' ? note.sizeBytes : null;
      const old = Date.now() - at > BACKUP_STALE_HOURS * 3_600_000;
      return {
        status: old ? ('warning' as const) : ('ok' as const),
        lastBackupAt: new Date(at).toISOString(),
        sizeBytes: size,
      };
    } catch {
      return none;
    }
  }

  async runSettings(userId: string): Promise<z.output<typeof C.RunSettingsSchema>> {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'org.settings');
    return this.readRunSettings();
  }

  async updateRunSettings(
    userId: string,
    parallelRuns: number | null,
  ): Promise<z.output<typeof C.RunSettingsSchema>> {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'org.settings');
    await this.prisma.installSettings.upsert({
      where: { id: 'install' },
      update: { parallelRuns },
      create: { id: 'install', parallelRuns },
    });
    await this.audit.record({
      action: 'settings.parallel_runs',
      organizationId: m.organizationId,
      actorUserId: userId,
      metadata: { parallelRuns },
    });
    return this.readRunSettings();
  }

  private async readRunSettings() {
    const install = await this.prisma.installSettings.findUnique({ where: { id: 'install' } });
    return {
      parallelRuns: install?.parallelRuns ?? null,
      defaultParallelRuns: this.env.WORKER_CONCURRENCY,
    };
  }

  private async databaseStatus() {
    try {
      const rows = await this.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`;
      const applied = Number(rows[0]?.n ?? 0);
      let pending: number | null = null;
      try {
        const root = path.resolve(dir, '../../../../packages/db/prisma/migrations');
        const onDisk = readdirSync(root, { withFileTypes: true }).filter((d) =>
          d.isDirectory(),
        ).length;
        pending = Math.max(onDisk - applied, 0);
      } catch {
        pending = null; // the migration files are not in this image
      }
      const status: Light = pending === null ? 'unknown' : pending > 0 ? 'warning' : 'ok';
      return {
        status: status === 'unknown' ? ('ok' as Light) : status,
        appliedMigrations: applied,
        pendingMigrations: pending,
      };
    } catch {
      return { status: 'problem' as Light, appliedMigrations: 0, pendingMigrations: null };
    }
  }

  private async storageStatus() {
    const root = path.resolve(defaultStorageDir(this.env));
    let writable = false;
    try {
      await mkdir(root, { recursive: true });
      const probe = path.join(root, `.health-${process.pid}`);
      await writeFile(probe, 'ok');
      await rm(probe, { force: true });
      await access(root, constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
    let free: number | null = null;
    let total: number | null = null;
    try {
      const s = await statfs(root);
      free = s.bavail * s.bsize;
      total = s.blocks * s.bsize;
    } catch {
      /* not every file system can report this */
    }
    const low = free !== null && total !== null && total > 0 && free / total < 0.1;
    const status: Light = !writable ? 'problem' : low ? 'warning' : 'ok';
    return {
      status,
      driver: this.env.STORAGE_DRIVER,
      writable,
      diskFreeBytes: free,
      diskTotalBytes: total,
    };
  }

  /** Any HTTP answer from the worker's private port means it is running (it answers 401 without the token). */
  private async workerStatus(): Promise<Light> {
    try {
      await fetch(this.env.WORKER_URL, { signal: AbortSignal.timeout(2000) });
      return 'ok';
    } catch {
      return 'problem';
    }
  }

  // ---- bundles ----
  async exportBundle(userId: string): Promise<z.output<typeof C.BundleSchema>> {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'org.settings');
    const projects = await this.prisma.project.findMany({
      where: { organizationId: m.organizationId, archivedAt: null },
      orderBy: { name: 'asc' },
      include: {
        environments: { orderBy: { name: 'asc' } },
        variables: {
          include: { environment: { select: { name: true } } },
          orderBy: { key: 'asc' },
        },
        suites: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
        stepGroups: { include: { versions: true }, orderBy: { name: 'asc' } },
        dataTables: { orderBy: { name: 'asc' } },
        tests: {
          where: { archivedAt: null },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          include: { versions: true, tags: { include: { tag: true } } },
        },
      },
    });
    await this.audit.record({
      action: 'bundle.exported',
      organizationId: m.organizationId,
      actorUserId: userId,
      metadata: { projects: projects.length },
    });
    return {
      format: 'flowtest-bundle',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      appVersion: process.env.APP_VERSION ?? '0.1.0',
      projects: projects.map((p) => ({
        name: p.name,
        description: p.description,
        defaultBrowser: p.defaultBrowser,
        defaultViewport: p.defaultViewport,
        captureScreenshots: p.captureScreenshots,
        environments: p.environments.map((e) => ({
          name: e.name,
          baseUrl: e.baseUrl,
          username: e.username,
          hasPassword: e.password !== null, // the password itself never leaves the install
          isDefault: e.isDefault,
        })),
        variables: p.variables.map((v) => ({
          key: v.key,
          environment: v.environment?.name ?? null,
          isSecret: v.isSecret,
          value: v.isSecret ? null : v.value, // secret values never leave the install
        })),
        suites: p.suites.map((s) => ({
          ref: s.id,
          parentRef: s.parentId,
          name: s.name,
          position: s.position,
        })),
        stepGroups: p.stepGroups.map((g) => ({
          ref: g.id,
          name: g.name,
          description: g.description,
          definition: g.versions.find((v) => v.version === g.currentVersion)?.definition ?? null,
        })),
        dataTables: p.dataTables.map((d) => ({
          ref: d.id,
          name: d.name,
          columns: d.columns,
          rows: d.rows,
        })),
        tests: p.tests.map((t) => ({
          name: t.name,
          description: t.description,
          status: t.status,
          suiteRef: t.suiteId,
          position: t.position,
          tags: t.tags.map((x) => x.tag.name),
          definition: t.versions.find((v) => v.version === t.currentVersion)?.definition ?? null,
        })),
      })),
    };
  }

  /** Adds the bundle's projects to this organization. Nothing existing is changed or overwritten. */
  async importBundle(userId: string, bundle: z.output<typeof C.BundleSchema>) {
    const m = await this.access.organizationOf(userId);
    this.access.assertCan(m.role, 'org.settings');
    const taken = new Set(
      (
        await this.prisma.project.findMany({
          where: { organizationId: m.organizationId },
          select: { name: true },
        })
      ).map((p) => nameKey(p.name)),
    );
    const renamed: string[] = [];
    let tests = 0;
    let secrets = 0;

    await this.prisma.$transaction(
      async (tx) => {
        for (const p of bundle.projects) {
          let name = p.name;
          for (let n = 1; taken.has(nameKey(name)); n++) {
            name = `${p.name} (imported${n > 1 ? ` ${n}` : ''})`;
          }
          if (name !== p.name) renamed.push(name);
          taken.add(nameKey(name));

          const project = await tx.project.create({
            data: {
              organizationId: m.organizationId,
              name,
              description: p.description,
              defaultBrowser: p.defaultBrowser,
              defaultViewport: p.defaultViewport,
              captureScreenshots: p.captureScreenshots,
              createdById: userId,
            },
          });
          const envId = new Map<string, string>();
          for (const e of p.environments) {
            const row = await tx.environment.create({
              data: {
                projectId: project.id,
                name: e.name,
                baseUrl: e.baseUrl,
                username: e.username ?? null,
                isDefault: e.isDefault,
              },
            });
            if (e.hasPassword) secrets++;
            envId.set(e.name, row.id);
          }
          for (const v of p.variables) {
            if (v.environment !== null && !envId.has(v.environment)) {
              throw new BadRequestException(
                `Variable "${v.key}" points at the environment "${v.environment}", which is not in the file.`,
              );
            }
            if (v.isSecret) secrets++;
            await tx.variable.create({
              data: {
                projectId: project.id,
                environmentId: v.environment === null ? null : envId.get(v.environment)!,
                key: v.key,
                isSecret: v.isSecret,
                value: v.value ?? '',
              },
            });
          }
          const suiteId = new Map<string, string>();
          // Parents first, so a child can point at the new parent.
          const pending = [...p.suites];
          while (pending.length > 0) {
            const before = pending.length;
            for (const s of [...pending]) {
              if (s.parentRef !== null && !suiteId.has(s.parentRef)) continue;
              const row = await tx.testSuite.create({
                data: {
                  projectId: project.id,
                  name: s.name,
                  position: s.position,
                  parentId: s.parentRef === null ? null : suiteId.get(s.parentRef)!,
                },
              });
              suiteId.set(s.ref, row.id);
              pending.splice(pending.indexOf(s), 1);
            }
            if (pending.length === before) {
              throw new BadRequestException(
                'The file has a suite whose parent suite is missing. Export the bundle again.',
              );
            }
          }
          const tableId = new Map<string, string>();
          for (const d of p.dataTables) {
            const row = await tx.dataTable.create({
              data: {
                projectId: project.id,
                name: d.name,
                columns: d.columns as Prisma.InputJsonValue,
                rows: d.rows as Prisma.InputJsonValue,
              },
            });
            tableId.set(d.ref, row.id);
          }
          const groupId = new Map<string, string>();
          const remap = (definition: unknown, forTest: boolean) => {
            const def = migrateDefinition(definition);
            const steps = def.steps.map((s) => {
              if (s.type !== 'useStepGroup') return s;
              const id = groupId.get(s.stepGroupId);
              if (!id) {
                throw new BadRequestException(
                  'A test uses a step group that is not in the file. Export the bundle again.',
                );
              }
              return { ...s, stepGroupId: id };
            });
            let dataTableId = forTest ? def.dataTableId : undefined;
            if (dataTableId !== undefined) {
              dataTableId = tableId.get(dataTableId);
              if (!dataTableId) {
                throw new BadRequestException(
                  'A test uses a data table that is not in the file. Export the bundle again.',
                );
              }
            }
            return { ...def, steps, ...(dataTableId !== undefined && { dataTableId }) };
          };
          for (const g of p.stepGroups) {
            if (g.definition === null) continue;
            const def = remap(g.definition, false);
            const row = await tx.stepGroup.create({
              data: {
                projectId: project.id,
                name: g.name,
                description: g.description,
                createdById: userId,
                versions: {
                  create: {
                    version: 1,
                    schemaVersion: def.schemaVersion,
                    definition: def as unknown as Prisma.InputJsonValue,
                    createdById: userId,
                  },
                },
              },
            });
            groupId.set(g.ref, row.id);
          }
          const tagId = new Map<string, string>();
          for (const t of p.tests) {
            if (t.definition === null) continue;
            if (t.suiteRef !== null && !suiteId.has(t.suiteRef)) {
              throw new BadRequestException('A test points at a suite that is not in the file.');
            }
            const def = remap(t.definition, true);
            for (const tag of t.tags) {
              if (!tagId.has(tag)) {
                const row = await tx.tag.create({ data: { projectId: project.id, name: tag } });
                tagId.set(tag, row.id);
              }
            }
            await tx.testCase.create({
              data: {
                projectId: project.id,
                suiteId: t.suiteRef === null ? null : suiteId.get(t.suiteRef)!,
                name: t.name,
                description: t.description,
                status: t.status,
                position: t.position,
                createdById: userId,
                versions: {
                  create: {
                    version: 1,
                    schemaVersion: def.schemaVersion,
                    definition: def as unknown as Prisma.InputJsonValue,
                    note: 'Imported from a bundle',
                    createdById: userId,
                  },
                },
                tags: { create: t.tags.map((x) => ({ tagId: tagId.get(x)! })) },
              },
            });
            tests++;
          }
        }
      },
      { timeout: 60_000 },
    );
    await this.audit.record({
      action: 'bundle.imported',
      organizationId: m.organizationId,
      actorUserId: userId,
      metadata: { projects: bundle.projects.length, tests },
    });
    return { projects: bundle.projects.length, tests, renamed, secretsToEnter: secrets };
  }
}
