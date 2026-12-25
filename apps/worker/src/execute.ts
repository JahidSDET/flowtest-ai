import type { PrismaClient } from '@flowtest/db';
import type { RunWatcher } from './watch.js';
import {
  runTest,
  type BrowserName,
  type ExportCustomItem,
  type ExportDataTable,
  type ExportStepGroup,
  type RunHooks,
  type RunOutcome,
} from '@flowtest/playwright-adapter';
import { VIEWPORT_SIZES, phoneOf } from '@flowtest/contracts';
import {
  environmentLogin,
  requestHeaderRules,
  targetGuard,
  type SecretBox,
  type StorageDriver,
} from '@flowtest/server-kit';
import {
  CustomInputsSchema,
  customsUsed,
  elementProblem,
  elementsUsed,
  migrateDefinition,
  noRowsMessage,
  pickRows,
  resolveElements,
  TargetSchema,
  stepGroupsUsed,
  type ElementLibrary,
  type Step,
} from '@flowtest/test-format';
import type { WorkerEnv } from './config.js';
import { loadCalledTests } from './called-tests.js';
import { notifyFinished } from './notify.js';
import { dropLoginSteps, ensureLogin, type SavedLoginState } from './start-signed-in.js';

/** One value in Run.generatedValues. */
interface GeneratedRow {
  name: string;
  kind: string;
  value: string | null;
  secret: boolean;
  source: 'step' | 'table' | 'token';
}

export interface Deps {
  prisma: PrismaClient;
  storage: StorageDriver;
  secrets: SecretBox;
  env: WorkerEnv;
  /** Lets people watch the browser of a run. Missing in tests. */
  watch?: RunWatcher;
  log: { info(o: object, m?: string): void; error(o: object, m?: string): void };
}

/** Everything a run needs, read from the database. Secret values exist only in this object. */
/** The current locators of the page elements steps point at, read once per run. */
async function loadElements(
  prisma: Deps['prisma'],
  projectId: string,
  ids: string[],
): Promise<ElementLibrary> {
  if (!ids.length) return new Map();
  const rows = await prisma.pageElement.findMany({
    where: { id: { in: ids }, page: { projectId } },
    include: { page: { select: { name: true, archivedAt: true } } },
  });
  const versions = await prisma.elementVersion.findMany({
    where: { OR: rows.map((e) => ({ elementId: e.id, version: e.currentVersion })) },
  });
  const byEl = new Map(versions.map((v) => [v.elementId, v.target]));
  const lib = new Map<string, import('@flowtest/test-format').LibraryElement>();
  for (const e of rows) {
    const parsed = TargetSchema.safeParse(byEl.get(e.id));
    if (!parsed.success) continue;
    lib.set(e.id, {
      id: e.id,
      name: e.name,
      pageName: e.page.name,
      archived: e.archivedAt !== null || e.page.archivedAt !== null,
      version: e.currentVersion,
      target: parsed.data,
    });
  }
  return lib;
}

/** The element a step used and its version at run time, for the run report. */
function elementColumns(library: ElementLibrary) {
  return (step: Step) => {
    const id = 'target' in step ? step.target?.elementId : undefined;
    return id ? { elementId: id, elementVersion: library.get(id)?.version ?? null } : {};
  };
}

/** What a stored value looks like inside SuiteRun.generatedValues. */
type CarriedValue = { value: string; secret: boolean };

async function loadCarried(deps: Deps, suiteRunId: string | null) {
  const out = { values: {} as Record<string, string>, secrets: [] as string[] };
  if (!suiteRunId) return out;
  const row = await deps.prisma.suiteRun.findUnique({
    where: { id: suiteRunId },
    select: { generatedValues: true },
  });
  const stored = (row?.generatedValues ?? {}) as Record<string, CarriedValue>;
  for (const [name, v] of Object.entries(stored)) {
    if (typeof v?.value !== 'string') continue;
    const plain = v.secret ? deps.secrets.decrypt(v.value) : v.value;
    out.values[name] = plain;
    if (v.secret && plain) out.secrets.push(plain);
  }
  return out;
}

/** Most values one run keeps for its report. */
const MAX_REPORTED_VALUES = 200;

/**
 * Everything a run needs. With `signInTestId`, it prepares that test (the project's sign-in test) in the
 * place of the run's own test, so a test that starts signed in can sign in first.
 */
async function prepare(deps: Deps, runId: string, signInTestId?: string) {
  const { prisma, secrets } = deps;
  const run = await prisma.run.findUniqueOrThrow({
    where: { id: runId },
    include: { testVersion: true, testCase: true, environment: true, project: true },
  });
  if (signInTestId) {
    const tc = await prisma.testCase.findFirst({ where: { id: signInTestId, projectId: run.projectId } });
    if (!tc)
      throw new Error(
        'The sign-in test chosen in Project settings no longer exists. Choose another one, then run again.',
      );
    run.testCase = tc;
    run.testVersion = await prisma.testVersion.findUniqueOrThrow({
      where: { testCaseId_version: { testCaseId: tc.id, version: tc.currentVersion } },
    });
  }
  const stored = migrateDefinition(run.testVersion.definition);
  // The saved login of a suite run (its sign-in test) comes first; otherwise a test that starts signed
  // in uses the project's.
  const savedLogin = await loadLogin(deps, run.suiteRunId, run.testCaseId);
  const wantsOwnLogin =
    !signInTestId &&
    run.testCase.startSignedIn &&
    !!run.project.signInTestId &&
    run.testCaseId !== run.project.signInTestId &&
    !savedLogin.saves &&
    !savedLogin.state;
  let definition = stored;
  if (wantsOwnLogin) {
    const signIn = await prisma.testCase.findFirst({
      where: { id: run.project.signInTestId!, projectId: run.projectId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!signIn?.versions[0])
      throw new Error(
        'The sign-in test chosen in Project settings no longer exists. Choose another one, then run again.',
      );
    definition = {
      ...stored,
      steps: dropLoginSteps(stored.steps, migrateDefinition(signIn.versions[0].definition).steps),
    };
  }
  const vars = await prisma.variable.findMany({
    where: {
      projectId: run.projectId,
      OR: [{ environmentId: null }, { environmentId: run.environmentId ?? '-' }],
    },
  });
  // An environment value overrides a shared one with the same name.
  const byKey = new Map<string, (typeof vars)[number]>();
  for (const v of vars.sort((a, b) => Number(!!a.environmentId) - Number(!!b.environmentId)))
    byKey.set(v.key, v);
  const variables: Record<string, string> = {};
  const secretValues: string[] = [];
  for (const v of byKey.values()) {
    if (v.isSecret) {
      const plain = secrets.decrypt(v.value);
      variables[v.key] = plain;
      secretValues.push(plain);
    } else variables[v.key] = v.value;
  }
  // The environment's own login wins over a variable with the same name.
  const login = environmentLogin(run.environment, secrets);
  Object.assign(variables, login.variables);
  secretValues.push(...login.secretValues);
  const dt = definition.dataTableId
    ? await prisma.dataTable.findFirst({
        where: { id: definition.dataTableId, projectId: run.projectId },
      })
    : null;
  if (definition.dataTableId && !dt)
    throw new Error(
      'This test uses a data table that no longer exists. Open the test, choose another table or none, and run again.',
    );
  const allRows = (dt?.rows ?? []) as Record<string, string>[];
  const picked = pickRows(allRows, definition.dataRows);
  const dataTable: ExportDataTable | null = dt
    ? {
        name: dt.name,
        columns: dt.columns as string[],
        rows: picked.map((p) => p.row),
        ...(definition.dataRows && { rowNumbers: picked.map((p) => p.number) }),
      }
    : null;
  if (dataTable && dataTable.rows.length === 0)
    throw new Error(noRowsMessage(dataTable.name, allRows.length, definition.dataRows));

  // Step groups can use other groups: keep pulling until nothing new turns up.
  const stepGroups: ExportStepGroup[] = [];
  const queue = [...stepGroupsUsed(definition.steps)];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const g = await prisma.stepGroup.findFirst({ where: { id, projectId: run.projectId } });
    if (!g) continue; // the runner explains a missing group when the step is reached
    const v = await prisma.stepGroupVersion.findUniqueOrThrow({
      where: { stepGroupId_version: { stepGroupId: id, version: g.currentVersion } },
    });
    const steps = migrateDefinition(v.definition).steps;
    stepGroups.push({ id, name: g.name, steps });
    queue.push(...stepGroupsUsed(steps));
  }
  // API tests called by a step run like step groups, with their own project's variables filled in.
  const called = await loadCalledTests(
    prisma,
    secrets,
    run.project.organizationId,
    run.environment?.name ?? null,
    [definition.steps, ...stepGroups.map((g) => g.steps)],
  );
  stepGroups.push(...called.groups);
  secretValues.push(...called.secretValues);
  // Page elements: runs use each element's current locators, so fixing an element once fixes every test.
  const library = await loadElements(prisma, run.projectId, [
    ...elementsUsed(definition.steps),
    ...stepGroups.flatMap((g) => elementsUsed(g.steps)),
  ]);
  for (const steps of [definition.steps, ...stepGroups.map((g) => g.steps)]) {
    for (const s of steps) {
      const id = 'target' in s ? s.target?.elementId : undefined;
      const problem = id ? elementProblem(id, library) : undefined;
      if (problem) throw new Error(problem);
    }
  }
  definition = { ...definition, steps: resolveElements(definition.steps, library).steps };
  for (const g of stepGroups) g.steps = resolveElements(g.steps, library).steps;
  // Custom steps and checks: only published versions of this project run, and their code comes from
  // the database, never from the test itself.
  const wanted = [definition.steps, ...stepGroups.map((g) => g.steps)].flatMap(customsUsed);
  const customItems: ExportCustomItem[] = [];
  if (wanted.length) {
    const rows = await prisma.customItemVersion.findMany({
      where: {
        status: 'PUBLISHED',
        item: { projectId: run.projectId },
        OR: wanted.map((w) => ({ itemId: w.itemId, version: w.version })),
      },
      include: { item: { select: { id: true, name: true, kind: true } } },
    });
    for (const r of rows)
      customItems.push({
        id: r.item.id,
        version: r.version,
        name: r.item.name,
        kind: r.item.kind === 'check' ? 'check' : 'step',
        code: r.code,
        inputs: CustomInputsSchema.safeParse(r.inputs).data ?? [],
      });
  }
  // Values made earlier in the same suite run: later tests use them as {{name}}.
  const carried = await loadCarried(deps, run.suiteRunId);
  Object.assign(variables, carried.values);
  secretValues.push(...carried.secrets);
  const headerRows = run.environmentId
    ? await prisma.environmentHeader.findMany({
        where: { environmentId: run.environmentId, enabled: true },
        orderBy: { position: 'asc' },
      })
    : [];
  const requestHeaders = requestHeaderRules(headerRows, definition.headers ?? [], secrets);
  secretValues.push(...requestHeaders.secretValues);
  const healing = (['off', 'suggest', 'heal'] as const).find((h) => h === run.project.selfHealing);
  return {
    run,
    definition,
    variables,
    secretValues,
    requestHeaders: requestHeaders.rules,
    dataTable,
    stepGroups,
    customItems,
    healing: healing ?? 'heal',
    wantsOwnLogin,
    loginState: savedLogin.state,
    savesLogin: savedLogin.saves,
    testIdAttribute: run.project.testIdAttribute,
    recordPassedVideo: run.project.recordPassedVideo,
    storeApiBodies: run.project.storeApiBodies,
    library,
  };
}

/** Whether this run is the sign-in test of its suite run, and the saved login it can start with. */
async function loadLogin(deps: Deps, suiteRunId: string | null, testCaseId: string) {
  if (!suiteRunId) return { state: undefined, saves: false };
  const row = await deps.prisma.suiteRun.findUnique({
    where: { id: suiteRunId },
    select: { loginTestId: true, loginState: true },
  });
  if (!row?.loginTestId) return { state: undefined, saves: false };
  if (row.loginTestId === testCaseId) return { state: undefined, saves: true };
  let state: string | undefined;
  try {
    state = row.loginState ? deps.secrets.decrypt(row.loginState) : undefined;
  } catch {
    state = undefined;
  }
  return { state, saves: false };
}

/** The saved sign-in is a live session: it is removed as soon as the last run of the suite run is over. */
async function clearLoginWhenDone(deps: Deps, runId: string) {
  const run = await deps.prisma.run.findUnique({ where: { id: runId }, select: { suiteRunId: true } });
  if (!run?.suiteRunId) return;
  const open = await deps.prisma.run.count({
    where: { suiteRunId: run.suiteRunId, status: { in: ['QUEUED', 'RUNNING'] } },
  });
  if (open === 0)
    await deps.prisma.suiteRun.updateMany({
      where: { id: run.suiteRunId, loginState: { not: null } },
      data: { loginState: null },
    });
}

export const finish = async (deps: Deps, runId: string, status: RunOutcome['status'], error?: string) => {
  deps.watch?.end(runId, 'The run ended.');
  await deps.prisma.run.update({
    where: { id: runId },
    data: { status, finishedAt: new Date(), error: error ?? null },
  });
  await clearLoginWhenDone(deps, runId).catch(() => undefined);
  // Telling people must never change how the run ended.
  await notifyFinished(deps, runId).catch((e: unknown) =>
    deps.log.error({ runId, err: e instanceof Error ? e.message : String(e) }, 'notify failed'),
  );
};

/** Runs one queued run to the end and records every step. Never throws: failures become the run's status. */
export async function executeRun(deps: Deps, runId: string): Promise<void> {
  const { prisma } = deps;
  // Claim it. A run cancelled while queued, or taken by another worker, is skipped.
  const claimed = await prisma.run.updateMany({
    where: { id: runId, status: 'QUEUED' },
    data: { status: 'RUNNING', startedAt: new Date() },
  });
  if (claimed.count === 0) return;
  deps.log.info({ runId }, 'run started');
  try {
    const p = await prepare(deps, runId);
    const elementOf = elementColumns(p.library);
    const results = new Map<string, string>();
    let attempt = 1;
    const resultId = async (rowIndex: number) => {
      const mapKey = `${attempt}:${rowIndex}`;
      let id = results.get(mapKey);
      if (!id) {
        const r = await prisma.runResult.create({
          data: {
            runId,
            rowIndex,
            attempt,
            rowLabel: p.dataTable
              ? `Row ${p.dataTable.rowNumbers?.[rowIndex] ?? rowIndex + 1}`
              : null,
            status: 'RUNNING',
          },
        });
        id = r.id;
        results.set(mapKey, id);
      }
      return id;
    };
    let lastCheck = 0;
    let cancelled = false;
    // Random values made by this attempt, for the report; a retry starts the list again.
    const generated = new Map<string, GeneratedRow>();
    const pendingWrites: Promise<unknown>[] = [];
    const hooks: RunHooks = {
      async generatedValue(g) {
        if (generated.size < MAX_REPORTED_VALUES || generated.has(`${g.source}:${g.name}`))
          generated.set(`${g.source}:${g.name}`, {
            name: g.name,
            kind: g.kind,
            // A secret value is never stored in the clear: the report shows it hidden.
            value: g.secret ? null : g.value,
            secret: g.secret,
            source: g.source,
          });
        // A value made by a step goes on to the later tests of the same suite run.
        if (g.source !== 'step' || !p.run.suiteRunId) return;
        const stored: Record<string, CarriedValue> = {
          [g.name]: {
            value: g.secret && g.value ? deps.secrets.encrypt(g.value) : g.value,
            secret: g.secret,
          },
        };
        pendingWrites.push(
          prisma.$executeRaw`UPDATE "SuiteRun" SET "generatedValues" = "generatedValues" || ${JSON.stringify(stored)}::jsonb WHERE "id" = ${p.run.suiteRunId}`,
        );
      },
      pageOpened(page, info) {
        deps.watch?.attach(runId, page, info.chromium);
      },
      pageClosed(page) {
        deps.watch?.detach(runId, page);
      },
      async isCancelled() {
        if (cancelled) return true;
        if (Date.now() - lastCheck < 500) return false;
        lastCheck = Date.now();
        const r = await prisma.run.findUnique({
          where: { id: runId },
          select: { cancelRequested: true },
        });
        cancelled = r?.cancelRequested ?? false;
        return cancelled;
      },
      async saveLogin(state) {
        if (!p.run.suiteRunId) return;
        // Kept encrypted, only for this suite run: it is a signed-in session.
        await prisma.suiteRun.update({
          where: { id: p.run.suiteRunId },
          data: { loginState: deps.secrets.encrypt(state) },
        });
      },
      async saveGlobalValue({ name, value, secret }) {
        // A value kept for other tests lives in the project's variables; the new value replaces the old one
        // (everywhere the name exists, so an environment copy cannot hide it).
        const stored = secret && value !== '' ? deps.secrets.encrypt(value) : value;
        const where = { projectId: p.run.projectId, key: name };
        const changed = await prisma.variable.updateMany({
          where,
          data: { value: stored, isSecret: secret },
        });
        if (changed.count === 0)
          await prisma.variable.create({
            data: { ...where, environmentId: null, value: stored, isSecret: secret },
          });
      },
      async stepFinished(e) {
        let screenshotId: string | null = null;
        if (e.screenshot) {
          const key = await deps.storage.put(e.screenshot, 'png');
          const a = await prisma.artifact.create({
            data: {
              projectId: p.run.projectId,
              kind: 'run-screenshot',
              runId,
              testCaseId: p.run.testCaseId,
              stepId: e.step.id,
              storageKey: key,
              contentType: 'image/png',
              bytes: e.screenshot.length,
            },
          });
          screenshotId = a.id;
        }
        // A step inside a Repeat block runs more than once; the row keeps the latest round.
        const runResultId = await resultId(e.rowIndex);
        const data = {
          runResultId,
          position: e.position,
          stepId: e.step.id,
          description: e.description,
          status: e.status,
          durationMs: e.durationMs,
          error: e.error ?? null,
          screenshotId,
          atMs: e.atMs ?? null,
          pageUrl: e.pageUrl ?? null,
          locator: e.locator ?? null,
          rawDescription: e.rawDescription ?? null,
          healed: (e.heals?.length ?? 0) > 0,
          heals: (e.heals ?? []) as unknown as object, // plain JSON objects
          ...(e.api ? { api: e.api as unknown as object } : {}),
          ...elementOf(e.step),
        };
        await prisma.stepResult.upsert({
          where: { runResultId_position: { runResultId, position: e.position } },
          create: data,
          update: data,
        });
      },
      async rowFinished(e) {
        let traceId: string | null = null;
        if (e.trace) {
          const key = await deps.storage.put(e.trace, 'zip');
          const a = await prisma.artifact.create({
            data: {
              projectId: p.run.projectId,
              kind: 'run-trace',
              runId,
              testCaseId: p.run.testCaseId,
              storageKey: key,
              contentType: 'application/zip',
              bytes: e.trace.length,
            },
          });
          traceId = a.id;
        }
        let videoId: string | null = null;
        if (e.video) {
          const key = await deps.storage.put(e.video, 'webm');
          const a = await prisma.artifact.create({
            data: {
              projectId: p.run.projectId,
              kind: 'run-video',
              runId,
              testCaseId: p.run.testCaseId,
              storageKey: key,
              contentType: 'video/webm',
              bytes: e.video.length,
            },
          });
          videoId = a.id;
        }
        let replayId: string | null = null;
        if (e.replay) {
          const key = await deps.storage.put(e.replay, 'json');
          const a = await prisma.artifact.create({
            data: {
              projectId: p.run.projectId,
              kind: 'run-replay',
              runId,
              testCaseId: p.run.testCaseId,
              storageKey: key,
              contentType: 'application/json',
              bytes: e.replay.length,
            },
          });
          replayId = a.id;
        }
        await prisma.runResult.update({
          where: { id: await resultId(e.rowIndex) },
          data: {
            status: e.status,
            durationMs: e.durationMs,
            error: e.error ?? null,
            logs: e.logs as unknown as object, // plain JSON objects
            traceId,
            videoId,
            replayId,
          },
        });
      },
    };
    const guard = targetGuard({
      blockPrivate: deps.env.BLOCK_PRIVATE_TARGETS,
      allowHosts: deps.env.TARGET_ALLOW_HOSTS,
    });
    const base = p.run.environment?.baseUrl;
    if (base) {
      const refused = await guard(base);
      if (refused) throw new Error(refused);
    }
    // A test that starts signed in reuses the project's saved login, signing in first when there is none.
    let ownLogin: SavedLoginState | undefined;
    if (p.wantsOwnLogin)
      ownLogin = await ensureLogin(
        deps,
        { projectId: p.run.projectId, environmentId: p.run.environmentId },
        async () => {
          const sp = await prepare(deps, runId, p.run.project.signInTestId!);
          const saved: { state?: string; url?: string } = {};
          let firstError: string | undefined;
          const out = await runTest(
            {
              test: { name: sp.run.testCase.name, definition: sp.definition, dataTable: null },
              baseUrl: sp.run.environment?.baseUrl ?? '',
              checkUrl: guard,
              variables: sp.variables,
              secretValues: sp.secretValues,
              requestHeaders: sp.requestHeaders,
              saveLogin: true,
              randomSeed: `${runId}:sign-in`,
              stepGroups: sp.stepGroups,
              customItems: sp.customItems,
              browser: p.run.browser as BrowserName,
              viewport:
                VIEWPORT_SIZES[p.run.viewport as keyof typeof VIEWPORT_SIZES] ??
                VIEWPORT_SIZES.desktop,
              ...(phoneOf(p.run.viewport) ? { phone: phoneOf(p.run.viewport)!.name } : {}),
              stepTimeoutMs: p.run.stepTimeoutMs ?? deps.env.STEP_TIMEOUT_MS,
              healing: sp.healing,
              testIdAttribute: sp.testIdAttribute,
              storeApiBodies: sp.storeApiBodies,
              deadline: Date.now() + 120_000,
              trace: 'off',
              video: 'off',
              headless: deps.env.HEADLESS,
              ...(deps.env.FLOWTEST_BROWSER_PATH
                ? { executablePath: deps.env.FLOWTEST_BROWSER_PATH }
                : {}),
            },
            {
              stepFinished: async (e) => void (firstError ??= e.error),
              rowFinished: async () => undefined,
              isCancelled: async () => false,
              saveLogin: async (state, info) => {
                saved.state = state;
                if (info.url) saved.url = info.url;
              },
            },
          );
          if (out.status !== 'PASSED' || !saved.state)
            throw new Error(
              `The sign-in test "${sp.run.testCase.name}" did not pass${firstError ? ` (${firstError})` : ''}, so this test could not start signed in. Fix the sign-in test, then run again.`,
            );
          return { state: saved.state, ...(saved.url ? { url: saved.url } : {}) };
        },
      );
    // A suite run shares one seed, so tests that use the same name make the same value.
    const seed = p.run.suiteRunId ?? runId;
    const attemptOnce = async () => {
      generated.clear();
      return runAttempt();
    };
    const runAttempt = () =>
      runTest(
        {
          test: { name: p.run.testCase.name, definition: p.definition, dataTable: p.dataTable },
          baseUrl: p.run.environment?.baseUrl ?? '',
          checkUrl: guard,
          variables: p.variables,
          secretValues: p.secretValues,
          requestHeaders: p.requestHeaders,
          ...(p.loginState ? { loginState: p.loginState } : {}),
          ...(ownLogin
            ? { loginState: ownLogin.state, ...(ownLogin.url ? { startUrl: ownLogin.url } : {}) }
            : {}),
          ...(p.savesLogin ? { saveLogin: true } : {}),
          randomSeed: attempt === 1 ? seed : `${seed}:retry${String(attempt - 1)}`,
          stepGroups: p.stepGroups,
          customItems: p.customItems,
          browser: p.run.browser as BrowserName,
          viewport:
            VIEWPORT_SIZES[p.run.viewport as keyof typeof VIEWPORT_SIZES] ?? VIEWPORT_SIZES.desktop,
          ...(phoneOf(p.run.viewport) ? { phone: phoneOf(p.run.viewport)!.name } : {}),
          stepTimeoutMs: p.run.stepTimeoutMs ?? deps.env.STEP_TIMEOUT_MS,
          healing: p.healing,
          testIdAttribute: p.testIdAttribute,
          storeApiBodies: p.storeApiBodies,
          deadline,
          trace: deps.env.TRACE_MODE,
          video: deps.env.VIDEO_MODE === 'on' ? (p.recordPassedVideo ? 'always' : 'failed') : 'off',
          headless: deps.env.HEADLESS,
          ...(deps.env.FLOWTEST_BROWSER_PATH
            ? { executablePath: deps.env.FLOWTEST_BROWSER_PATH }
            : {}),
        },
        hooks,
      );
    // Retry a failed run (never a cancelled or timed-out one) until it passes or attempts run out.
    const deadline = Date.now() + p.run.timeoutMs;
    const maxAttempts = 1 + p.run.retries;
    let outcome: RunOutcome;
    for (;;) {
      await prisma.run.update({ where: { id: runId }, data: { attempts: attempt } });
      outcome = await attemptOnce();
      const retryable = outcome.status === 'FAILED' || outcome.status === 'ERROR';
      if (
        !retryable ||
        attempt >= maxAttempts ||
        Date.now() >= deadline ||
        (await hooks.isCancelled())
      )
        break;
      deps.log.info({ runId, attempt }, 'run failed, trying again');
      attempt += 1;
    }

    await Promise.allSettled(pendingWrites);
    await prisma.run.update({
      where: { id: runId },
      data: { generatedValues: [...generated.values()] as unknown as object },
    });
    await finish(deps, runId, outcome.status, outcome.error);
    deps.log.info({ runId, status: outcome.status }, 'run finished');
  } catch (e) {
    deps.log.error({ runId, err: e instanceof Error ? e.message : String(e) }, 'run failed');
    await finish(
      deps,
      runId,
      'ERROR',
      e instanceof Error ? e.message : 'The worker hit an unexpected problem. Try again.',
    );
  }
}

/** A run that has been RUNNING far longer than its limit lost its worker (crash or restart). */
export async function failStuckRuns(deps: Deps): Promise<number> {
  const rows = await deps.prisma.run.findMany({
    where: { status: 'RUNNING' },
    select: { id: true, startedAt: true, timeoutMs: true },
  });
  const stuck = rows.filter(
    (r) => r.startedAt && Date.now() - r.startedAt.getTime() > r.timeoutMs + 60_000,
  );
  for (const r of stuck)
    await finish(
      deps,
      r.id,
      'ERROR',
      'The worker stopped while this run was in progress. Run it again.',
    );
  return stuck.length;
}

/**
 * Deletes screenshots, traces, replays and videos of runs older than `days` (and the files behind them).
 * The run, its steps and its messages stay, so history keeps working.
 */
export async function purgeOldArtifacts(deps: Deps, days: number): Promise<number> {
  if (days <= 0) return 0;
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const old = await deps.prisma.artifact.findMany({
    where: { runId: { not: null }, createdAt: { lt: cutoff } },
    select: { id: true, storageKey: true },
    take: 500,
  });
  if (old.length === 0) return 0;
  const ids = old.map((a) => a.id);
  await deps.prisma.stepResult.updateMany({
    where: { screenshotId: { in: ids } },
    data: { screenshotId: null },
  });
  await deps.prisma.runResult.updateMany({
    where: { traceId: { in: ids } },
    data: { traceId: null },
  });
  await deps.prisma.runResult.updateMany({
    where: { videoId: { in: ids } },
    data: { videoId: null },
  });
  await deps.prisma.runResult.updateMany({
    where: { replayId: { in: ids } },
    data: { replayId: null },
  });
  for (const a of old) await deps.storage.remove(a.storageKey).catch(() => undefined);
  await deps.prisma.artifact.deleteMany({ where: { id: { in: ids } } });
  return old.length;
}
