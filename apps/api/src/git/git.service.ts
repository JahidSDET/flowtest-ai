import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type * as C from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';
import {
  GitError,
  HandEditedError,
  MergeConflictError,
  checkTarget,
  cleanFolder,
  defaultStorageDir,
  generateDeployKey,
  listBranches,
  pushFiles,
  type GitAuth,
  type SecretBox,
} from '@flowtest/server-kit';
import { ciFiles } from '@flowtest/playwright-adapter';
import type { z } from 'zod';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA, SECRET_BOX } from '../common/tokens.js';
import type { Env } from '../config.js';
import { ExportService } from '../library/export.service.js';
import { LibraryAccess } from '../library/library-access.service.js';

type Row = Awaited<ReturnType<PrismaClient['gitConnection']['findUniqueOrThrow']>>;

/** Where a repository lives, for building links. Handles https://, ssh:// and git@host:path forms. */
export function parseRepo(url: string): { host: string; path: string; secure: boolean } | null {
  const scp = /^(?:[\w.-]+@)?([\w.-]+):(?!\/\/)([\w./~-]+?)(?:\.git)?\/?$/.exec(url.trim());
  if (scp && !/^[a-z]+:\/\//i.test(url))
    return { host: scp[1]!.toLowerCase(), path: scp[2]!, secure: false };
  try {
    const u = new URL(url.trim());
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(u.protocol)) return null;
    const path = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    return { host: u.hostname.toLowerCase(), path, secure: u.protocol === 'https:' };
  } catch {
    return null;
  }
}

export function compareUrl(
  provider: string,
  repo: { host: string; path: string },
  base: string,
  branch: string,
): string | null {
  const web = `https://${repo.host}/${repo.path}`;
  const enc = encodeURIComponent;
  if (provider === 'github' || repo.host === 'github.com')
    return `${web}/compare/${enc(base)}...${enc(branch)}?expand=1`;
  if (repo.host.includes('gitlab'))
    return `${web}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${enc(branch)}&merge_request%5Btarget_branch%5D=${enc(base)}`;
  if (repo.host === 'bitbucket.org')
    return `${web}/pull-requests/new?source=${enc(branch)}&dest=${enc(base)}`;
  return null;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'tests';

/** Secret variable names, read from the generated .env.example (lines like NAME= with no value). */
function secretNames(files: { path: string; content: string }[]): string[] {
  const env = files.find((f) => f.path === '.env.example')?.content ?? '';
  return env
    .split('\n')
    .map((l) => /^([A-Z][A-Z0-9_]*)=$/.exec(l)?.[1])
    .filter((n): n is string => !!n);
}

@Injectable()
export class GitService {
  /** One push per project at a time. */
  private readonly busy = new Set<string>();

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ExportService) private readonly exports: ExportService,
  ) {}

  private view(c: Row): z.output<typeof C.GitConnectionSchema> {
    return {
      provider: c.provider as 'github' | 'generic',
      url: c.url,
      branch: c.branch,
      folder: c.folder,
      defaultMode: c.defaultMode as 'direct' | 'pullRequest',
      ciTarget: (['github', 'gitlab'] as const).find((t) => t === c.ciTarget) ?? 'none',
      exportStyle: c.exportStyle === 'pageObjects' ? ('pageObjects' as const) : ('flat' as const),
      authKind: c.authKind as 'token' | 'deployKey',
      username: c.username,
      publicKey: c.publicKey,
      hasSecret: c.secret !== null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  async get(userId: string, projectId: string) {
    const { project } = await this.lib.project(userId, projectId, 'content.read');
    const conn = await this.prisma.gitConnection.findUnique({ where: { projectId } });
    const last = await this.prisma.gitPushRecord.findFirst({
      where: { projectId, status: { in: ['ok', 'nochange'] } },
      orderBy: { createdAt: 'desc' },
    });
    const live = { projectId, archivedAt: null };
    const totalTests = await this.prisma.testCase.count({ where: live });
    const changedTests = last
      ? await this.prisma.testCase.count({
          where: {
            ...live,
            OR: [
              { updatedAt: { gt: last.createdAt } },
              { versions: { some: { createdAt: { gt: last.createdAt } } } },
            ],
          },
        })
      : totalTests;
    void project;
    return {
      connection: conn ? this.view(conn) : null,
      changedTests,
      totalTests,
      lastPushAt: last?.createdAt.toISOString() ?? null,
    };
  }

  /** Git hosts must pass the same address rules as test targets, plus GIT_ALLOW_HOSTS when it is set. */
  private async checkHost(url: string, authKind: 'token' | 'deployKey') {
    const repo = parseRepo(url);
    if (!repo)
      throw new UnprocessableEntityException(
        'Enter the repository address, for example https://github.com/your-company/tests.git or git@git.company.com:team/tests.git.',
      );
    if (authKind === 'token' && !repo.secure)
      throw new UnprocessableEntityException(
        'A token needs an https:// address. For an ssh address, choose "Deploy key".',
      );
    if (authKind === 'deployKey' && repo.secure)
      throw new UnprocessableEntityException(
        'A deploy key needs an ssh address such as git@github.com:your-company/tests.git. For an https address, choose "Token".',
      );
    if (
      this.env.GIT_ALLOW_HOSTS.length > 0 &&
      !this.env.GIT_ALLOW_HOSTS.some((h) => repo.host === h || repo.host.endsWith(`.${h}`))
    )
      throw new UnprocessableEntityException(
        `This install only allows Git servers on: ${this.env.GIT_ALLOW_HOSTS.join(', ')}. Ask an administrator to add ${repo.host} to GIT_ALLOW_HOSTS.`,
      );
    const check = await checkTarget(`https://${repo.host}/`, {
      blockPrivate: this.env.BLOCK_PRIVATE_TARGETS,
      allowHosts: [...this.env.TARGET_ALLOW_HOSTS, ...this.env.GIT_ALLOW_HOSTS],
      resolve: true,
    });
    if (!check.ok) throw new UnprocessableEntityException(check.reason);
    return repo;
  }

  async connect(userId: string, projectId: string, input: z.output<typeof C.ConnectGitSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'git.manage', true);
    const authKind = input.auth.kind;
    const url = input.url.trim();
    await this.checkHost(url, authKind);
    let folder: string;
    try {
      folder = cleanFolder(input.folder);
    } catch (e) {
      throw new UnprocessableEntityException((e as Error).message);
    }
    if (!folder) throw new UnprocessableEntityException('Enter a folder, for example playwright.');
    if (
      !/^[A-Za-z0-9._/-]+$/.test(input.branch) ||
      input.branch.includes('..') ||
      input.branch.startsWith('-')
    )
      throw new UnprocessableEntityException(
        'Branch names can use letters, numbers, dots, dashes, underscores and slashes.',
      );

    const existing = await this.prisma.gitConnection.findUnique({ where: { projectId } });
    let secret: string | null = null;
    let publicKey: string | null = null;
    let username: string | null = null;
    if (input.auth.kind === 'token') {
      username = input.auth.username;
      if (input.auth.token) secret = this.secrets.encrypt(input.auth.token);
      else if (existing?.authKind === 'token' && existing.secret) secret = existing.secret;
      else
        throw new UnprocessableEntityException(
          'Paste an access token with write access to the repository.',
        );
    } else if (existing?.authKind === 'deployKey' && existing.secret && !input.auth.regenerate) {
      secret = existing.secret;
      publicKey = existing.publicKey;
    } else {
      const key = generateDeployKey(`flowtest-${slug(project.name)}`);
      secret = this.secrets.encrypt(key.privateKey);
      publicKey = key.publicKey;
    }
    const data = {
      provider: input.provider,
      url,
      branch: input.branch,
      folder,
      defaultMode: input.defaultMode,
      ciTarget: input.ciTarget,
      exportStyle: input.exportStyle,
      authKind,
      username,
      secret,
      publicKey,
    };
    const row = await this.prisma.gitConnection.upsert({
      where: { projectId },
      create: { projectId, createdById: userId, ...data },
      update: data,
    });
    await this.audit.record({
      action: 'git.connected',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: {
        host: parseRepo(url)?.host ?? '',
        provider: input.provider,
        authKind,
        branch: input.branch,
      },
    });
    return this.view(row);
  }

  async disconnect(userId: string, projectId: string) {
    const { project } = await this.lib.project(userId, projectId, 'git.manage', true);
    await this.prisma.gitConnection.deleteMany({ where: { projectId } });
    await this.audit.record({
      action: 'git.disconnected',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
    });
  }

  /** The merge settings of a push or preview, and what FlowTest generated last time (the merge base). */
  private mergeArgs(
    c: { lastFileContents: unknown },
    input: z.output<typeof C.GitPushRequestSchema>,
  ) {
    return {
      ...(input.handEdits && { handEdits: input.handEdits }),
      ...(input.conflictChoice && { conflictChoice: input.conflictChoice }),
      lastContents: (c.lastFileContents ?? {}) as Record<string, string>,
    };
  }
  /** Keeps the generated text of files up to 100 KB each, 2 MB in all: enough to merge, small enough to store. */
  private baseContents(contents: Record<string, string>) {
    const out: Record<string, string> = {};
    let total = 0;
    for (const [path, text] of Object.entries(contents)) {
      if (text.length > 100_000 || total + text.length > 2_000_000) continue;
      out[path] = text;
      total += text.length;
    }
    return out;
  }

  /** What a push would do, file by file, with a diff. Nothing is pushed or recorded. */
  async preview(userId: string, projectId: string, input: z.output<typeof C.GitPushRequestSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'git.push', true);
    const c = await this.connection(projectId);
    await this.checkHost(c.url, c.authKind as 'token' | 'deployKey');
    const bundle = await this.exports.projectBundle(project, {
      environmentId: input.environmentId,
      ...(c.exportStyle === 'pageObjects' && { style: 'pageObjects' as const }),
    });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    try {
      const r = await pushFiles({
        url: c.url,
        auth: await this.auth(c),
        branch: c.branch,
        folder: c.folder,
        mode: input.mode,
        ...(input.mode === 'pullRequest' && {
          newBranch: input.newBranch || `flowtest/${slug(project.name)}-${stamp}`,
        }),
        message: input.message,
        files: bundle.files,
        rootFiles: ciFiles(this.ciTarget(c), {
          folder: cleanFolder(c.folder),
          secrets: secretNames(bundle.files),
          branch: c.branch,
        }),
        lastHashes: (c.lastFileHashes ?? {}) as Record<string, string[]>,
        replaceHandEdits: input.replaceHandEdits,
        dryRun: true,
        ...this.mergeArgs(c, input),
      });
      return {
        files: r.preview ?? [],
        handEdited: r.handEdited,
        conflicts: r.conflicts,
        skippedFiles: r.skippedRootFiles,
        warnings: bundle.warnings,
      };
    } catch (e) {
      if (e instanceof GitError) throw new UnprocessableEntityException((e as Error).message);
      throw e;
    }
  }

  private ciTarget(c: { ciTarget: string }) {
    return (['github', 'gitlab'] as const).find((t) => t === c.ciTarget) ?? 'none';
  }
  private async connection(projectId: string) {
    const c = await this.prisma.gitConnection.findUnique({ where: { projectId } });
    if (!c) throw new NotFoundException('Connect a repository first (Git tab).');
    return c;
  }

  private async auth(c: Row): Promise<GitAuth> {
    const secret = c.secret ? this.secrets.decrypt(c.secret) : '';
    if (c.authKind === 'token')
      return { kind: 'token', username: c.username ?? 'x-access-token', token: secret };
    const dir = join(defaultStorageDir(this.env), 'git');
    await mkdir(dir, { recursive: true });
    return { kind: 'deployKey', privateKey: secret, knownHostsFile: join(dir, 'known_hosts') };
  }

  async test(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'git.manage');
    const c = await this.connection(projectId);
    await this.checkHost(c.url, c.authKind as 'token' | 'deployKey');
    try {
      const branches = await listBranches(c.url, await this.auth(c));
      const has = branches.includes(c.branch);
      return {
        ok: true,
        message:
          branches.length === 0
            ? `Connected. The repository is empty, so the first push creates "${c.branch}".`
            : has
              ? `Connected. Branch "${c.branch}" exists.`
              : `Connected, but the branch "${c.branch}" does not exist. Pick one of: ${branches.slice(0, 8).join(', ')}.`,
        branches,
      };
    } catch (e) {
      return { ok: false, message: (e as Error).message, branches: [] as string[] };
    }
  }

  async history(userId: string, projectId: string) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.gitPushRecord.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
      select: { id: true, name: true },
    });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        userName: names.get(r.userId) ?? null,
        mode: r.mode as 'direct' | 'pullRequest',
        branch: r.branch,
        commit: r.commit,
        tests: r.tests,
        status: r.status as 'ok' | 'nochange' | 'failed',
        message: r.message,
        pullRequestUrl: r.pullRequestUrl,
      })),
    };
  }

  private async openPullRequest(
    c: Row,
    token: string,
    base: string,
    head: string,
    title: string,
  ): Promise<{ url: string | null; warning: string | null }> {
    const repo = parseRepo(c.url);
    if (!repo || c.provider !== 'github' || c.authKind !== 'token')
      return { url: null, warning: null };
    const api =
      repo.host === 'github.com' ? 'https://api.github.com' : `https://${repo.host}/api/v3`;
    const check = await checkTarget(api, {
      blockPrivate: this.env.BLOCK_PRIVATE_TARGETS,
      allowHosts: [...this.env.TARGET_ALLOW_HOSTS, ...this.env.GIT_ALLOW_HOSTS],
      resolve: true,
    });
    if (!check.ok) return { url: null, warning: check.reason };
    try {
      const res = await fetch(`${api}/repos/${repo.path}/pulls`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'FlowTest',
        },
        body: JSON.stringify({
          title,
          head,
          base,
          body: 'Generated by FlowTest Genius from the project tests. Review and merge to update the Playwright script.',
        }),
        signal: AbortSignal.timeout(20_000),
        redirect: 'error',
      });
      const json = (await res.json().catch(() => ({}))) as { html_url?: string; message?: string };
      if (res.ok && json.html_url) return { url: json.html_url, warning: null };
      return {
        url: null,
        warning: `The branch was pushed, but GitHub would not open the pull request (${json.message ?? res.status}). The token needs "Pull requests: write". Use the link below to open it yourself.`,
      };
    } catch (e) {
      return {
        url: null,
        warning: `The branch was pushed, but the pull request could not be opened (${(e as Error).message}). Use the link below.`,
      };
    }
  }

  async push(userId: string, projectId: string, input: z.output<typeof C.GitPushRequestSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'git.push', true);
    const c = await this.connection(projectId);
    if (this.busy.has(projectId))
      throw new ConflictException(
        'A push for this project is already running. Wait for it to finish.',
      );
    this.busy.add(projectId);
    const repo = parseRepo(c.url);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    const newBranch =
      input.mode === 'pullRequest'
        ? input.newBranch || `flowtest/${slug(project.name)}-${stamp}`
        : undefined;
    const record = (extra: {
      status: string;
      commit?: string | null;
      files?: number;
      tests?: number;
      message?: string | null;
      pullRequestUrl?: string | null;
      branch?: string;
    }) =>
      this.prisma.gitPushRecord.create({
        data: {
          projectId,
          userId,
          mode: input.mode,
          branch: extra.branch ?? newBranch ?? c.branch,
          commit: extra.commit ?? null,
          files: extra.files ?? 0,
          tests: extra.tests ?? 0,
          status: extra.status,
          message: (extra.message ?? null)?.slice(0, 500) ?? null,
          pullRequestUrl: extra.pullRequestUrl ?? null,
        },
      });
    try {
      await this.checkHost(c.url, c.authKind as 'token' | 'deployKey');
      const bundle = await this.exports.projectBundle(project, {
        environmentId: input.environmentId,
        ...(c.exportStyle === 'pageObjects' && { style: 'pageObjects' as const }),
      });
      if (bundle.tests === 0)
        throw new UnprocessableEntityException(
          'This project has no tests to push yet. Create a test first.',
        );
      const auth = await this.auth(c);
      const previous = (c.lastFileHashes ?? {}) as Record<string, string[]>;
      const result = await pushFiles({
        url: c.url,
        auth,
        branch: c.branch,
        folder: c.folder,
        mode: input.mode,
        ...(newBranch && { newBranch }),
        message: input.message,
        files: bundle.files,
        rootFiles: ciFiles(this.ciTarget(c), {
          folder: cleanFolder(c.folder),
          secrets: secretNames(bundle.files),
          branch: c.branch,
        }),
        lastHashes: previous,
        replaceHandEdits: input.replaceHandEdits,
        ...this.mergeArgs(c, input),
      });
      // Remember the latest few versions of each file we wrote, so a pull request that is merged later
      // does not look like a hand edit.
      const merged: Record<string, string[]> = {};
      for (const [path, hash] of Object.entries(result.hashes)) {
        merged[path] = [hash, ...(previous[path] ?? []).filter((h) => h !== hash)].slice(0, 5);
      }
      await this.prisma.gitConnection.update({
        where: { id: c.id },
        data: { lastFileHashes: merged, lastFileContents: this.baseContents(result.contents) },
      });

      let pullRequestUrl: string | null = null;
      let compare: string | null = null;
      const warnings = [...bundle.warnings];
      for (const f of result.skippedRootFiles)
        warnings.push(
          `The repository already has ${f}, which FlowTest Genius did not write, so it was left as it is. Add the test step to it yourself or delete it and push again.`,
        );
      if (input.mode === 'pullRequest' && result.status === 'ok') {
        if (auth.kind === 'token') {
          const pr = await this.openPullRequest(
            c,
            auth.token,
            c.branch,
            result.branch,
            input.message,
          );
          pullRequestUrl = pr.url;
          if (pr.warning) warnings.push(pr.warning);
        }
        if (!pullRequestUrl && repo)
          compare = compareUrl(c.provider, repo, c.branch, result.branch);
      }
      const message =
        result.status === 'nochange'
          ? 'Nothing to push: the repository already has the latest script.'
          : input.mode === 'direct'
            ? `Pushed ${bundle.tests} test${bundle.tests === 1 ? '' : 's'} to ${result.branch}.`
            : pullRequestUrl
              ? `Pushed to ${result.branch} and opened a pull request.`
              : `Pushed to the new branch ${result.branch}. Open a pull request from it.`;
      await record({
        status: result.status,
        commit: result.commit,
        files: result.files,
        tests: bundle.tests,
        message,
        pullRequestUrl,
        branch: result.branch,
      });
      await this.audit.record({
        action: 'git.pushed',
        organizationId: project.organizationId,
        actorUserId: userId,
        resourceType: 'project',
        resourceId: projectId,
        metadata: {
          mode: input.mode,
          branch: result.branch,
          commit: result.commit.slice(0, 12),
          tests: bundle.tests,
          status: result.status,
        },
      });
      return {
        status: result.status,
        mode: input.mode,
        branch: result.branch,
        commit: result.commit,
        tests: bundle.tests,
        files: result.files,
        pullRequestUrl,
        compareUrl: compare,
        warnings,
        message,
        merged: result.merged,
        kept: result.kept,
      };
    } catch (e) {
      const text = (e as Error).message;
      if (!(e instanceof HandEditedError) && !(e instanceof MergeConflictError)) {
        await record({ status: 'failed', message: text }).catch(() => undefined);
        await this.audit
          .record({
            action: 'git.push_failed',
            organizationId: project.organizationId,
            actorUserId: userId,
            resourceType: 'project',
            resourceId: projectId,
            metadata: { mode: input.mode },
          })
          .catch(() => undefined);
      }
      if (e instanceof HandEditedError || e instanceof MergeConflictError)
        throw new ConflictException(text);
      if (e instanceof GitError) throw new UnprocessableEntityException(text);
      throw e;
    } finally {
      this.busy.delete(projectId);
    }
  }
}
