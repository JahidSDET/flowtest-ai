import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { zipSync, strToU8 } from 'fflate';
import { phoneOf } from '@flowtest/contracts';
import type * as C from '@flowtest/contracts';
import type { z } from 'zod';
import type { PrismaClient } from '@flowtest/db';
import {
  ExportError,
  playwrightAdapter,
  type ExportInput,
  type ExportStepGroup,
  type ExportTest,
  type ExportedFile,
} from '@flowtest/playwright-adapter';
import {
  elementsUsed,
  inlineElements,
  noRowsMessage,
  pickRows,
  stepGroupsUsed,
  variablesUsed,
  type Step,
} from '@flowtest/test-format';
import { AuditService } from '../common/audit.service.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { PagesService } from './pages.service.js';
import { StepGroupsService } from './step-groups.service.js';
import { TestsService } from './tests.service.js';

type Request = z.output<typeof C.ExportRequestSchema>;
const PLACEHOLDER_URL = 'https://example.com';

/** Builds Playwright projects from saved tests. The adapter package is the only place that knows Playwright. */
@Injectable()
export class ExportService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StepGroupsService) private readonly groups: StepGroupsService,
    @Inject(TestsService) private readonly tests: TestsService,
    @Inject(PagesService) private readonly pages: PagesService,
  ) {}

  private async build(
    projectId: string,
    projectName: string,
    testRows: { id: string; folder: string[] }[],
    req: Request,
  ) {
    const warnings: string[] = [];
    // Environment: the one asked for, else the default, else the first.
    const envs = await this.prisma.environment.findMany({
      where: { projectId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    const env = req.environmentId ? envs.find((e) => e.id === req.environmentId) : envs[0];
    if (req.environmentId && !env)
      throw new UnprocessableEntityException('That environment was not found in this project.');
    if (!env)
      warnings.push(
        `This project has no environment yet, so the export uses ${PLACEHOLDER_URL} as the site address. Add an environment and export again, or set BASE_URL in the exported project.`,
      );
    const proj = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { testIdAttribute: true, defaultViewport: true },
    });
    const rows = await this.prisma.variable.findMany({
      where: { projectId, OR: [{ environmentId: null }, { environmentId: env?.id ?? '-' }] },
    });
    // An environment value overrides a shared one with the same name.
    const byKey = new Map<string, (typeof rows)[number]>();
    for (const r of rows.sort((a, b) => Number(!!a.environmentId) - Number(!!b.environmentId)))
      byKey.set(r.key, r);
    const variables = [...byKey.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((v) => ({ key: v.key, value: v.isSecret ? null : v.value, isSecret: v.isSecret }));
    // The environment's login is exported like variables: the name as text, the password by name only.
    const loginVars: typeof variables = [];
    if (env?.username) loginVars.push({ key: 'username', value: env.username, isSecret: false });
    if (env?.password) loginVars.push({ key: 'password', value: null, isSecret: true });
    for (const lv of loginVars) {
      const at = variables.findIndex((v) => v.key === lv.key);
      if (at >= 0) variables[at] = lv;
      else variables.push(lv);
    }
    variables.sort((a, b) => a.key.localeCompare(b.key));

    const tests: ExportTest[] = [];
    const groupIds = new Set<string>();
    for (const { id, folder } of testRows) {
      const detail = await this.tests.detailForExport(id);
      const dataTable = detail.definition.dataTableId
        ? await this.prisma.dataTable.findFirst({
            where: { id: detail.definition.dataTableId, projectId },
          })
        : null;
      const allRows = (dataTable?.rows ?? []) as Record<string, string>[];
      const picked = pickRows(allRows, detail.definition.dataRows);
      if (dataTable && allRows.length > 0 && picked.length === 0)
        throw new UnprocessableEntityException(
          noRowsMessage(dataTable.name, allRows.length, detail.definition.dataRows),
        );
      tests.push({
        id,
        name: detail.name,
        description: detail.description,
        version: detail.currentVersion,
        folder,
        definition: detail.definition,
        dataTable: dataTable
          ? {
              name: dataTable.name,
              columns: dataTable.columns as string[],
              rows: picked.map((p) => p.row),
              ...(detail.definition.dataRows && { rowNumbers: picked.map((p) => p.number) }),
            }
          : null,
      });
      stepGroupsUsed(detail.definition.steps).forEach((g) => groupIds.add(g));
    }

    // Groups can use other groups, so keep pulling until nothing new turns up.
    const stepGroups: ExportStepGroup[] = [];
    const queue = [...groupIds];
    const seen = new Set<string>();
    while (queue.length) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const g = await this.prisma.stepGroup.findFirst({ where: { id, projectId } });
      if (!g) continue; // the adapter explains a missing group in plain language
      const v = await this.prisma.stepGroupVersion.findUniqueOrThrow({
        where: { stepGroupId_version: { stepGroupId: id, version: g.currentVersion } },
      });
      const steps = this.groups.read(v.definition).steps;
      stepGroups.push({ id, name: g.name, steps });
      queue.push(...stepGroupsUsed(steps));
    }
    stepGroups.sort((a, b) => a.name.localeCompare(b.name));

    // Page elements: the flat export writes each element's current locators inline.
    const elementIds = [
      ...new Set([
        ...tests.flatMap((t) => elementsUsed(t.definition.steps)),
        ...stepGroups.flatMap((g) => elementsUsed(g.steps)),
      ]),
    ];
    const pageStyle = req.style === 'pageObjects';
    const pages = pageStyle ? await this.pages.exportPages(projectId) : [];
    if (elementIds.length && !pageStyle) {
      const library = await this.pages.library(projectId, elementIds);
      for (const t of tests)
        t.definition = { ...t.definition, steps: inlineElements(t.definition.steps, library) };
      for (const g of stepGroups) g.steps = inlineElements(g.steps, library);
    }

    // Warn about variables that nothing defines, so a broken export is caught before it is downloaded.
    const defined = new Set(['baseUrl', 'timestamp', ...variables.map((v) => v.key)]);
    for (const t of tests) {
      const own = new Set(defined);
      t.dataTable?.columns.forEach((c) => own.add(c));
      const all: Step[] = [
        ...t.definition.steps,
        ...stepGroupsUsedSteps(t.definition.steps, stepGroups),
      ];
      all.forEach(
        (s) => (s.type === 'setVariable' || s.type === 'generateValue') && own.add(s.name),
      );
      const missing = variablesUsed(all).filter((v) => !own.has(v));
      if (missing.length)
        warnings.push(
          `"${t.name}" uses ${missing.map((m) => `{{${m}}}`).join(', ')}, which no variable, data table column or "Set a variable" step defines. Add it under Environments, or the test will type the text as written.`,
        );
    }
    const secrets = variables.filter((v) => v.isSecret).map((v) => v.key);
    if (secrets.length)
      warnings.push(
        `Secret values are not included. Put ${secrets.join(', ')} in the exported project's .env file.`,
      );

    // The environment's request headers. A secret value is left out; the project reads HEADER_<NAME> from .env.
    const headerRows = env
      ? await this.prisma.environmentHeader.findMany({
          where: { environmentId: env.id, enabled: true },
          orderBy: { position: 'asc' },
        })
      : [];
    const requestHeaders = headerRows.map((h) => ({
      name: h.name,
      action: h.action === 'remove' ? ('remove' as const) : ('set' as const),
      value: h.isSecret ? null : h.value,
    }));
    if (headerRows.some((h) => h.isSecret))
      warnings.push(
        `The secret request header values are not included. Put ${headerRows
          .filter((h) => h.isSecret)
          .map((h) => `HEADER_${h.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`)
          .join(', ')} in the exported project's .env file.`,
      );
    if (headerRows.some((h) => h.action === 'remove' || h.appliesTo === 'site'))
      warnings.push(
        'In the exported project, request headers are added to every address, and "Remove" headers are not exported. Playwright has no setting for either.',
      );

    const phone = phoneOf(proj?.defaultViewport ?? '');
    const input: ExportInput = {
      projectName,
      baseUrl: env?.baseUrl ?? PLACEHOLDER_URL,
      variables,
      tests,
      stepGroups,
      ...(proj ? { testIdAttribute: proj.testIdAttribute } : {}),
      ...(phone ? { phone: phone.name } : {}),
      ...(requestHeaders.length ? { requestHeaders } : {}),
      environments: envs.map((e) => ({ name: e.name, baseUrl: e.baseUrl })),
      ...(pageStyle && { style: 'pageObjects' as const, pages }),
      flowtestVersion: process.env.APP_VERSION ?? '0.1.0',
    };
    try {
      return { files: playwrightAdapter.generate(input), warnings };
    } catch (e) {
      if (e instanceof ExportError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
  }

  /** Tests of a suite and everything below it, with the suite names between the exported suite and each test. */
  private async suiteTests(projectId: string, suiteId: string) {
    const suites = await this.prisma.testSuite.findMany({
      where: { projectId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const out: { id: string; folder: string[] }[] = [];
    const walk = async (id: string, folder: string[]) => {
      const tests = await this.prisma.testCase.findMany({
        where: { projectId, suiteId: id, archivedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      tests.forEach((t) => out.push({ id: t.id, folder }));
      for (const child of suites.filter((s) => s.parentId === id)) {
        await walk(child.id, [...folder, child.name]);
      }
    };
    await walk(suiteId, []);
    return out;
  }

  /** Every test that is not archived, with the suite names above it, for pushing the whole project. */
  private async projectTests(projectId: string) {
    const suites = await this.prisma.testSuite.findMany({
      where: { projectId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const out: { id: string; folder: string[] }[] = [];
    const visit = async (suiteId: string | null, folder: string[]) => {
      const tests = await this.prisma.testCase.findMany({
        where: { projectId, suiteId, archivedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      tests.forEach((t) => out.push({ id: t.id, folder }));
      for (const child of suites.filter((s) => s.parentId === suiteId)) {
        await visit(child.id, [...folder, child.name]);
      }
    };
    await visit(null, []);
    return out;
  }

  /** The whole project as a Playwright project (used by the Git push). The caller checks the person's access. */
  async projectBundle(project: { id: string; name: string }, req: Request) {
    const list = await this.projectTests(project.id);
    if (list.length === 0)
      throw new UnprocessableEntityException(
        'This project has no tests to push yet. Create a test first.',
      );
    const r = await this.build(project.id, project.name, list, req);
    return { files: r.files, warnings: r.warnings, tests: list.length };
  }

  private async record(
    organizationId: string,
    userId: string,
    resourceType: string,
    resourceId: string,
    count: number,
  ) {
    await this.audit.record({
      action: 'export.created',
      organizationId,
      actorUserId: userId,
      resourceType,
      resourceId,
      metadata: { tests: count },
    });
  }

  async previewTest(userId: string, testId: string, req: Request) {
    const { test, project } = await this.lib.test(userId, testId, 'tests.export');
    const r = await this.build(project.id, project.name, [{ id: test.id, folder: [] }], req);
    return { files: r.files, warnings: r.warnings };
  }
  async zipTest(userId: string, testId: string, req: Request) {
    const { test, project } = await this.lib.test(userId, testId, 'tests.export');
    const r = await this.build(project.id, project.name, [{ id: test.id, folder: [] }], req);
    await this.record(project.organizationId, userId, 'test', testId, 1);
    return { name: test.name, bytes: zip(r.files) };
  }
  async previewSuite(userId: string, suiteId: string, req: Request) {
    const { suite, project } = await this.lib.suite(userId, suiteId, 'tests.export', false);
    const r = await this.build(
      project.id,
      project.name,
      await this.suiteTests(project.id, suite.id),
      req,
    );
    return { files: r.files, warnings: r.warnings };
  }
  async zipSuite(userId: string, suiteId: string, req: Request) {
    const { suite, project } = await this.lib.suite(userId, suiteId, 'tests.export', false);
    const list = await this.suiteTests(project.id, suite.id);
    const r = await this.build(project.id, project.name, list, req);
    await this.record(project.organizationId, userId, 'suite', suiteId, list.length);
    return { name: suite.name, bytes: zip(r.files) };
  }
}

function stepGroupsUsedSteps(steps: Step[], groups: ExportStepGroup[]): Step[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const out: Step[] = [];
  const seen = new Set<string>();
  const visit = (list: Step[]) => {
    for (const id of stepGroupsUsed(list)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const g = byId.get(id);
      if (!g) continue;
      out.push(...g.steps);
      visit(g.steps);
    }
  };
  visit(steps);
  return out;
}

function zip(files: ExportedFile[]): Uint8Array {
  return zipSync(Object.fromEntries(files.map((f) => [f.path, strToU8(f.content)])), {
    level: 6,
    mtime: new Date('2026-01-01T00:00:00Z'),
  });
}
