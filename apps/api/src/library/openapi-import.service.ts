import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isMetadataAddress, isPrivateAddress } from '@flowtest/server-kit';
import {
  ConflictException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CURRENT_SCHEMA_VERSION, type Step } from '@flowtest/test-format';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import { randomBytes } from 'node:crypto';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';
import { describeApi, OpenApiError, readDocument, type ApiDescription } from './openapi/parse.js';
import { stepsFor } from './openapi/steps.js';
import { SuitesService } from './suites.service.js';
import { TestsService } from './tests.service.js';

const IMPORTED = 'Imported from OpenAPI';
const UPDATED = 'Updated from OpenAPI';
const PREFIX = 'openapi:';
const MAX_BYTES = 5_000_000;

@Injectable()
export class OpenApiImportService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(SuitesService) private readonly suites: SuitesService,
    @Inject(TestsService) private readonly tests: TestsService,
  ) {}

  private async fetchText(address: string): Promise<string> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new UnprocessableEntityException(
        'Enter a full address that starts with http:// or https://.',
      );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new UnprocessableEntityException(
        'Only http:// and https:// addresses can be imported.',
      );
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addrs: string[];
    try {
      addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new UnprocessableEntityException(
        'That address could not be found. Check the spelling, or paste the file instead.',
      );
    }
    // The cloud metadata service is never reachable, even when private addresses are allowed.
    if (addrs.some(isMetadataAddress))
      throw new UnprocessableEntityException(
        'That address is in a range used by cloud metadata services, which imports never reach. Paste the file instead.',
      );
    if (!this.env.OPENAPI_ALLOW_PRIVATE_URLS && addrs.some(isPrivateAddress))
      throw new UnprocessableEntityException(
        'That address is on a private network, which imports block by default. Paste the file instead, or ask whoever runs this install to set OPENAPI_ALLOW_PRIVATE_URLS=true.',
      );
    let res: globalThis.Response;
    try {
      res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new UnprocessableEntityException(
        'That address could not be opened (it may redirect, be slow, or be down). Download the file and paste it instead.',
      );
    }
    if (!res.ok)
      throw new UnprocessableEntityException(
        `That address answered with status ${res.status}. Check the address, or paste the file instead.`,
      );
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES)
      throw new UnprocessableEntityException(
        'That file is larger than 5 MB, which is too big to import.',
      );
    return buf.toString('utf8');
  }

  private async load(
    userId: string,
    projectId: string,
    input: { content?: string | undefined; url?: string | undefined; suiteId?: string | undefined },
    forWrite: boolean,
  ) {
    const { project } = await this.lib.project(
      userId,
      projectId,
      forWrite ? 'tests.write' : 'content.read',
      forWrite,
    );
    if (input.url?.trim()) await this.lib.project(userId, projectId, 'org.settings');
    let api: ApiDescription;
    try {
      const text = input.content?.trim() ? input.content : await this.fetchText(input.url!.trim());
      api = describeApi(readDocument(text));
    } catch (e) {
      if (e instanceof OpenApiError) throw new UnprocessableEntityException(e.message);
      throw e;
    }
    const existing = input.suiteId ? await this.existing(projectId, input.suiteId) : [];
    return { project, api, existing };
  }

  private async existing(projectId: string, suiteId: string) {
    const suite = await this.prisma.testSuite.findFirst({ where: { id: suiteId, projectId } });
    if (!suite) throw new UnprocessableEntityException('That suite was not found in this project.');
    const rows = await this.prisma.testCase.findMany({
      where: { suiteId, archivedAt: null, sourceKey: { startsWith: PREFIX } },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    return rows.map((r) => ({
      id: r.id,
      key: r.sourceKey!.slice(PREFIX.length),
      hash: r.sourceHash,
      edited: !/^(Imported|Updated) from OpenAPI/.test(r.versions[0]?.note ?? ''),
    }));
  }

  async preview(userId: string, projectId: string, input: C.PreviewOpenApiInput) {
    const { api, existing } = await this.load(userId, projectId, input, false);
    const byKey = new Map(existing.map((e) => [e.key, e]));
    const keys = new Set(api.operations.map((o) => o.key));
    return {
      title: api.title,
      version: api.version,
      serverUrl: api.serverUrl,
      operations: api.operations.map((o) => {
        const e = byKey.get(o.key);
        const state: C.OpenApiPreview['operations'][number]['state'] = !e
          ? 'new'
          : e.hash === o.hash
            ? 'unchanged'
            : e.edited
              ? 'edited'
              : 'changed';
        return {
          key: o.key,
          method: o.method,
          path: o.path,
          summary: o.summary,
          tag: o.tag,
          state,
        };
      }),
      removed: existing.filter((e) => !keys.has(e.key)).map((e) => e.key),
    };
  }

  async import(userId: string, projectId: string, input: C.ImportOpenApiInput) {
    const { project, api, existing } = await this.load(userId, projectId, input, true);
    const chosen = input.keys ? new Set(input.keys) : undefined;
    let suiteId = input.suiteId;
    let suiteName = api.title;
    if (!suiteId) {
      const s = await this.suites.create(userId, projectId, { name: input.suiteName ?? api.title });
      suiteId = s.id;
      suiteName = s.name;
    } else {
      suiteName = (await this.prisma.testSuite.findUniqueOrThrow({ where: { id: suiteId } })).name;
    }
    const byKey = new Map(existing.map((e) => [e.key, e]));
    const ids = () => `s_${randomBytes(4).toString('hex')}`;
    const result = {
      suiteId,
      suiteName,
      created: 0,
      updated: 0,
      unchanged: 0,
      kept: [] as string[],
      removed: [] as string[],
    };
    for (const op of api.operations) {
      if (chosen && !chosen.has(op.key)) continue;
      const have = byKey.get(op.key);
      const definition = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        steps: stepsFor(op, ids) as Step[],
      };
      if (!have) {
        let t;
        try {
          t = await this.tests.create(userId, projectId, {
            name: op.key,
            description: op.summary || undefined,
            suiteId,
            definition,
            note: IMPORTED,
          });
        } catch (e) {
          // A test with this name already exists in the project: leave it alone and report it.
          if (e instanceof ConflictException) {
            result.kept.push(op.key);
            continue;
          }
          throw e;
        }
        await this.prisma.testCase.update({
          where: { id: t.id },
          data: { sourceKey: PREFIX + op.key, sourceHash: op.hash },
        });
        result.created++;
      } else if (have.hash === op.hash) {
        result.unchanged++;
      } else if (have.edited) {
        result.kept.push(op.key);
      } else {
        await this.tests.saveVersion(userId, have.id, { definition, note: UPDATED });
        await this.prisma.testCase.update({
          where: { id: have.id },
          data: { sourceHash: op.hash },
        });
        result.updated++;
      }
    }
    const keys = new Set(api.operations.map((o) => o.key));
    result.removed = existing.filter((e) => !keys.has(e.key)).map((e) => e.key);
    void project;
    return result;
  }
}
