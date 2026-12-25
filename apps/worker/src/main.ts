import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pino from 'pino';
import { createPrisma } from '@flowtest/db';
import { findBrowsers } from '@flowtest/playwright-adapter';
import {
  LocalDiskStorage,
  RUN_QUEUE,
  SCHEDULE_QUEUE,
  type ScheduleJob,
  SecretBox,
  defaultStorageDir,
  liveToken,
  startQueue,
  type RunJob,
} from '@flowtest/server-kit';
import { trySendApi } from './api-send.js';
import { loadEnv } from './config.js';
import { LiveRecorder } from './live.js';
import { RunWatcher } from './watch.js';
import { createLiveServer } from './live-server.js';
import { look } from './look.js';
import { tryCustom } from './try-custom.js';
import { purgeOldLogins } from './start-signed-in.js';
import { gateRun, GATE_RETRY_SECONDS } from './suite-gate.js';
import { runSchedule } from './scheduled.js';
import { executeRun, failStuckRuns, purgeOldArtifacts, type Deps } from './execute.js';

async function main() {
  const env = loadEnv();
  const log = pino({ level: env.LOG_LEVEL });
  const watcher = new RunWatcher(env.WATCH_LIVE === 'on', env.WATCH_MAX_VIEWERS);
  const deps: Deps = {
    watch: watcher,
    prisma: createPrisma(env.DATABASE_URL),
    storage: new LocalDiskStorage(path.resolve(defaultStorageDir(env))),
    secrets: SecretBox.fromEnv(env),
    env,
    log,
  };
  const boss = await startQueue(env.DATABASE_URL, (e) =>
    log.error({ err: e.message }, 'queue error'),
  );
  // "Parallel runs" in Settings wins over WORKER_CONCURRENCY, so it changes without editing server files.
  const readConcurrency = async () => {
    const row = await deps.prisma.installSettings
      .findUnique({ where: { id: 'install' }, select: { parallelRuns: true } })
      .catch(() => null);
    return row?.parallelRuns ?? env.WORKER_CONCURRENCY;
  };
  let concurrency = await readConcurrency();
  const startRunWorker = () =>
    boss.work<RunJob>(RUN_QUEUE, { localConcurrency: concurrency }, async (jobs) => {
      for (const job of jobs) {
        const gate = await gateRun(deps, job.data.runId);
        if (gate === 'wait') {
          // Not its turn yet: look again shortly without holding a run slot.
          await boss.send(RUN_QUEUE, job.data, { startAfter: GATE_RETRY_SECONDS });
        } else if (gate === 'go') await executeRun(deps, job.data.runId);
      }
    });
  await startRunWorker();
  // Tell the app which browsers can be chosen. The image decides, so this is checked at every start.
  const reportBrowsers = async () => {
    const browsers = await findBrowsers(env.FLOWTEST_BROWSER_PATH);
    await deps.prisma.installSettings.upsert({
      where: { id: 'install' },
      update: { workerBrowsers: browsers },
      create: { id: 'install', workerBrowsers: browsers },
    });
    if (browsers.length) log.info({ browsers }, 'browsers ready');
    else log.error('no browser could start on this worker');
  };
  void reportBrowsers().catch((e: Error) =>
    log.warn({ err: e.message }, 'could not check the browsers'),
  );
  let switching = false;
  const applyConcurrency = async () => {
    if (switching) return;
    const next = await readConcurrency();
    if (next === concurrency) return;
    switching = true;
    try {
      // offWork lets runs in progress finish before the new limit starts.
      await boss.offWork(RUN_QUEUE);
      concurrency = next;
      await startRunWorker();
      log.info({ concurrency }, 'parallel runs changed');
    } catch (e) {
      log.error({ err: (e as Error).message }, 'could not change parallel runs');
    } finally {
      switching = false;
    }
  };
  await boss.work<ScheduleJob>(SCHEDULE_QUEUE, async (jobs) => {
    for (const job of jobs) await runSchedule(deps, boss, job.data.scheduleId);
  });
  // The in-app recorder: browsers the API streams to the web app. Only the API can reach this port.
  const injectScript = readFileSync(
    createRequire(import.meta.url).resolve('@flowtest/recorder-core/inject.js'),
    'utf8',
  );
  const live = new LiveRecorder(deps, injectScript);
  const liveServer = createLiveServer(
    live,
    liveToken(env.ENCRYPTION_KEY),
    (raw) =>
      trySendApi(raw, {
        blockPrivate: env.BLOCK_PRIVATE_TARGETS,
        allowHosts: env.TARGET_ALLOW_HOSTS,
      }),
    (raw) => look(raw, env),
    (raw) => tryCustom(raw, env),
    watcher,
  );
  liveServer.listen(env.LIVE_PORT, () => log.info({ port: env.LIVE_PORT }, 'recorder ready'));
  const sweep = async () => {
    await live.sweep().catch(() => undefined);
    await applyConcurrency();
    const n = await failStuckRuns(deps).catch(() => 0);
    if (n > 0) log.warn({ runs: n }, 'marked stuck runs as failed');
    await purgeOldLogins(deps).catch(() => 0);
    const purged = await purgeOldArtifacts(deps, env.RETENTION_DAYS).catch(() => 0);
    if (purged > 0) log.info({ files: purged }, 'removed old run files');
  };
  await sweep();
  const timer = setInterval(() => void sweep(), 60_000);
  log.info({ concurrency }, 'worker ready');

  const stop = async () => {
    clearInterval(timer);
    liveServer.close();
    await live.closeAll();
    log.info('worker stopping');
    // Let runs in progress finish (up to their own time limit) before leaving.
    await boss.stop({ graceful: true, timeout: 30_000 }).catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
