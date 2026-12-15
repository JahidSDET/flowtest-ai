import path from 'node:path';
import pino from 'pino';
import { createPrisma } from '@flowtest/db';
import {
  LocalDiskStorage,
  RUN_QUEUE,
  SCHEDULE_QUEUE,
  type ScheduleJob,
  SecretBox,
  defaultStorageDir,
  startQueue,
  type RunJob,
} from '@flowtest/server-kit';
import { loadEnv } from './config.js';
import { runSchedule } from './scheduled.js';
import { executeRun, failStuckRuns, purgeOldArtifacts, type Deps } from './execute.js';

async function main() {
  const env = loadEnv();
  const log = pino({ level: env.LOG_LEVEL });
  const deps: Deps = {
    prisma: createPrisma(env.DATABASE_URL),
    storage: new LocalDiskStorage(path.resolve(defaultStorageDir(env))),
    secrets: SecretBox.fromEnv(env),
    env,
    log,
  };
  const boss = await startQueue(env.DATABASE_URL, (e) =>
    log.error({ err: e.message }, 'queue error'),
  );
  await boss.work<RunJob>(RUN_QUEUE, { localConcurrency: env.WORKER_CONCURRENCY }, async (jobs) => {
    for (const job of jobs) await executeRun(deps, job.data.runId);
  });
  await boss.work<ScheduleJob>(SCHEDULE_QUEUE, async (jobs) => {
    for (const job of jobs) await runSchedule(deps, boss, job.data.scheduleId);
  });
  const sweep = async () => {
    const n = await failStuckRuns(deps).catch(() => 0);
    if (n > 0) log.warn({ runs: n }, 'marked stuck runs as failed');
    const purged = await purgeOldArtifacts(deps, env.RETENTION_DAYS).catch(() => 0);
    if (purged > 0) log.info({ files: purged }, 'removed old run files');
  };
  await sweep();
  const timer = setInterval(() => void sweep(), 60_000);
  log.info({ concurrency: env.WORKER_CONCURRENCY }, 'worker ready');

  const stop = async () => {
    clearInterval(timer);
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
