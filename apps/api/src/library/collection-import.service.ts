import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CURRENT_SCHEMA_VERSION, type Step } from '@flowtest/test-format';
import type * as C from '@flowtest/contracts';
import {
  CollectionError,
  parseCurl,
  parsePostman,
  type CollectionFolder,
  type ParsedRequest,
} from './collection-import.js';
import type { PrismaClient } from '@flowtest/db';
import { AccessService } from '../accounts/access.service.js';
import { PRISMA } from '../common/tokens.js';
import { LibraryAccess } from './library-access.service.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

const MAX_SUITE_NAME = 120;

/** Turns Postman collections and cURL commands into suites and API tests. */
@Injectable()
export class CollectionImportService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(SuitesService) private readonly suites: SuitesService,
    @Inject(TestsService) private readonly tests: TestsService,
  ) {}

  /** API tests anyone in the workspace can pick for a "run an API test first" step. */
  async listApiTests(userId: string) {
    const m = await this.access.organizationOf(userId);
    const rows = await this.prisma.testCase.findMany({
      where: {
        archivedAt: null,
        project: { organizationId: m.organizationId, kind: 'API', archivedAt: null },
      },
      select: {
        id: true,
        name: true,
        project: { select: { id: true, name: true } },
        suite: { select: { name: true } },
      },
      orderBy: [{ project: { name: 'asc' } }, { name: 'asc' }],
      take: 2000,
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        projectId: r.project.id,
        projectName: r.project.name,
        suiteName: r.suite?.name ?? null,
      })),
    };
  }

  private definition(request: ParsedRequest) {
    const id = () => `s_${randomBytes(4).toString('hex')}`;
    const step = { id: id(), type: 'apiRequest', ...request } as Step;
    const ok: Step = {
      id: id(),
      type: 'apiAssert',
      check: 'status',
      path: '',
      compare: 'oneOf',
      expected: '200, 201, 202, 204',
    };
    return { schemaVersion: CURRENT_SCHEMA_VERSION, steps: [step, ok] };
  }

  /** Test names are unique in a project, so a repeat gets (2), (3)... */
  private async createTest(
    userId: string,
    projectId: string,
    name: string,
    suiteId: string | undefined,
    request: ParsedRequest,
    note: string,
  ) {
    const base = name.slice(0, 190);
    for (let n = 1; n < 50; n++) {
      try {
        return await this.tests.create(userId, projectId, {
          name: n === 1 ? base : `${base} (${n})`,
          suiteId,
          definition: this.definition(request),
          note,
        });
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
      }
    }
    throw new UnprocessableEntityException(`Too many tests are already named "${base}".`);
  }

  async postman(userId: string, projectId: string, input: C.ImportPostmanInput) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    let parsed;
    try {
      parsed = parsePostman(input.content);
    } catch (e) {
      if (e instanceof CollectionError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
    const result = {
      suiteId: null as string | null,
      suiteName: null as string | null,
      created: 0,
      folders: 0,
      variables: parsed.variables,
      skipped: parsed.skipped,
      scripts: parsed.scripts,
      testIds: [] as string[],
    };
    const walk = async (folder: CollectionFolder, parentId: string | null, top: boolean) => {
      const name = (top ? (input.suiteName ?? folder.name) : folder.name).slice(0, MAX_SUITE_NAME);
      let suiteName = name;
      let suite;
      for (let n = 1; ; n++) {
        try {
          suiteName = n === 1 ? name : `${name} (${n})`.slice(0, MAX_SUITE_NAME);
          suite = await this.suites.create(userId, projectId, { name: suiteName, parentId });
          break;
        } catch (e) {
          if (!(e instanceof ConflictException) || n > 20) throw e;
        }
      }
      if (top) {
        result.suiteId = suite.id;
        result.suiteName = suite.name;
      } else result.folders++;
      for (const item of folder.items) {
        const t = await this.createTest(
          userId,
          projectId,
          item.name,
          suite.id,
          item.request,
          'Imported from Postman',
        );
        result.created++;
        result.testIds.push(t.id);
      }
      for (const child of folder.folders) await walk(child, suite.id, false);
    };
    await walk(parsed.root, null, true);
    return result;
  }

  async curl(userId: string, projectId: string, input: C.ImportCurlInput) {
    await this.lib.project(userId, projectId, 'tests.write', true);
    let request;
    try {
      request = parseCurl(input.command);
    } catch (e) {
      if (e instanceof CollectionError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
    let path = request.url;
    try {
      path = new URL(request.url).pathname;
    } catch {
      /* a path or {{baseUrl}}/path stays as written */
    }
    const name = input.name ?? `${request.method} ${path}`.slice(0, 190);
    const t = await this.createTest(
      userId,
      projectId,
      name,
      input.suiteId,
      request,
      'Imported from cURL',
    );
    return {
      suiteId: input.suiteId ?? null,
      suiteName: null,
      created: 1,
      folders: 0,
      variables: [],
      skipped: [],
      scripts: 0,
      testIds: [t.id],
    };
  }
}
