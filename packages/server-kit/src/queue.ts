import { PgBoss } from 'pg-boss';

export { PgBoss };

/** The one queue test runs travel through. */
export const RUN_QUEUE = 'flowtest-run';

/** Fired by a schedule's timer; the worker turns it into runs. */
export const SCHEDULE_QUEUE = 'flowtest-schedule';

export interface ScheduleJob {
  scheduleId: string;
}

/** The job carries only the run id; the worker reads everything else from the database. */
export interface RunJob {
  runId: string;
}

/**
 * Connects to the job queue, which lives in the install's own PostgreSQL (schema "pgboss").
 * The API and the worker both call this; creating the queue twice is harmless.
 */
export async function startQueue(
  connectionString: string,
  onError: (e: Error) => void = () => undefined,
): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString, application_name: 'flowtest' });
  boss.on('error', onError);
  await boss.start();
  // Retries arrive in a later milestone, so a failed run is final for now.
  await boss.createQueue(RUN_QUEUE, { retryLimit: 0, expireInSeconds: 60 * 60 });
  await boss.createQueue(SCHEDULE_QUEUE, { retryLimit: 0, expireInSeconds: 300 });
  return boss;
}
