import type { PrismaClient } from '@flowtest/db';
import { SecretBox } from '@flowtest/server-kit';

interface RotationReport {
  /** Values written with the current key already. */
  current: number;
  /** Values moved to the current key (or that would be, in a dry run). */
  rotated: number;
  /** Values this install cannot read with the keys it has. Nothing is changed when this is above 0. */
  unreadable: string[];
}

type Db = Pick<
  PrismaClient,
  | 'variable'
  | 'notificationChannel'
  | 'installSettings'
  | 'gitConnection'
  | 'environment'
  | 'environmentHeader'
  | 'suiteRun'
  | 'savedLogin'
  | '$transaction'
>;

type Item = {
  table:
    'variable' | 'channel' | 'channelTarget' | 'smtp' | 'ai' | 'git' | 'envPassword' | 'envHeader' | 'savedLogin' | 'projectLogin';
  id: string;
  value: string;
};
const label = (i: Item) =>
  i.table === 'smtp'
    ? 'SMTP settings'
    : i.table === 'ai'
      ? 'AI API key'
      : i.table === 'git'
        ? `Git sign-in ${i.id}`
        : i.table === 'savedLogin' || i.table === 'projectLogin'
          ? `saved login ${i.id}`
          : i.table === 'envHeader'
          ? `environment header ${i.id}`
          : i.table === 'envPassword'
            ? `environment password ${i.id}`
            : i.table === 'channelTarget'
              ? `notification address ${i.id}`
              : `${i.table === 'variable' ? 'variable' : 'notification channel'} ${i.id}`;

/** Every place an encrypted value is stored. Add new encrypted columns here. */
async function collect(db: Db): Promise<Item[]> {
  const [variables, channels, targets, install, gits, envs, headers, logins, projectLogins] = await Promise.all([
    db.variable.findMany({
      where: { isSecret: true, value: { not: '' } },
      select: { id: true, value: true },
    }),
    db.notificationChannel.findMany({
      where: { secret: { not: null } },
      select: { id: true, secret: true },
    }),
    db.notificationChannel.findMany({
      where: { targetSecret: { not: null } },
      select: { id: true, targetSecret: true },
    }),
    db.installSettings.findUnique({
      where: { id: 'install' },
      select: { smtpConfig: true, aiApiKey: true },
    }),
    db.gitConnection.findMany({
      where: { secret: { not: null } },
      select: { id: true, secret: true },
    }),
    db.environment.findMany({
      where: { password: { not: null } },
      select: { id: true, password: true },
    }),
    db.environmentHeader.findMany({
      where: { isSecret: true, value: { not: '' } },
      select: { id: true, value: true },
    }),
    db.suiteRun.findMany({
      where: { loginState: { not: null } },
      select: { id: true, loginState: true },
    }),
    db.savedLogin.findMany({ select: { id: true, state: true } }),
  ]);
  return [
    ...variables.map((v): Item => ({ table: 'variable', id: v.id, value: v.value })),
    ...channels.map((c): Item => ({ table: 'channel', id: c.id, value: c.secret as string })),
    ...targets.map((c): Item => ({
      table: 'channelTarget',
      id: c.id,
      value: c.targetSecret as string,
    })),
    ...envs.map((e): Item => ({ table: 'envPassword', id: e.id, value: e.password as string })),
    ...headers.map((h): Item => ({ table: 'envHeader', id: h.id, value: h.value })),
    ...projectLogins.map((l): Item => ({ table: 'projectLogin', id: l.id, value: l.state })),
    ...logins.map((l): Item => ({ table: 'savedLogin', id: l.id, value: l.loginState as string })),
    ...gits.map((g): Item => ({ table: 'git', id: g.id, value: g.secret as string })),
    ...(install?.smtpConfig
      ? [{ table: 'smtp', id: 'install', value: install.smtpConfig } satisfies Item]
      : []),
    ...(install?.aiApiKey
      ? [{ table: 'ai', id: 'install', value: install.aiApiKey } satisfies Item]
      : []),
  ];
}

/**
 * Moves every encrypted value to the current key. Reads each value first, so a value that cannot be
 * read stops the whole run before anything is written. Safe to run again.
 */
export async function rotateKeys(db: Db, box: SecretBox, dryRun = false): Promise<RotationReport> {
  const all = await collect(db);
  const report: RotationReport = { current: 0, rotated: 0, unreadable: [] };
  const todo: Item[] = [];
  for (const item of all) {
    try {
      box.decrypt(item.value);
    } catch {
      report.unreadable.push(label(item));
      continue;
    }
    if (SecretBox.versionOf(item.value) === box.currentVersion) report.current++;
    else todo.push(item);
  }
  if (report.unreadable.length > 0) return report;
  report.rotated = todo.length;
  if (dryRun || todo.length === 0) return report;

  await db.$transaction(async (tx) => {
    for (const item of todo) {
      const value = box.reencrypt(item.value);
      if (item.table === 'variable') {
        await tx.variable.update({ where: { id: item.id }, data: { value } });
      } else if (item.table === 'channel') {
        await tx.notificationChannel.update({ where: { id: item.id }, data: { secret: value } });
      } else if (item.table === 'channelTarget') {
        await tx.notificationChannel.update({
          where: { id: item.id },
          data: { targetSecret: value },
        });
      } else if (item.table === 'envPassword') {
        await tx.environment.update({ where: { id: item.id }, data: { password: value } });
      } else if (item.table === 'envHeader') {
        await tx.environmentHeader.update({ where: { id: item.id }, data: { value } });
      } else if (item.table === 'projectLogin') {
        await tx.savedLogin.update({ where: { id: item.id }, data: { state: value } });
      } else if (item.table === 'savedLogin') {
        await tx.suiteRun.update({ where: { id: item.id }, data: { loginState: value } });
      } else if (item.table === 'git') {
        await tx.gitConnection.update({ where: { id: item.id }, data: { secret: value } });
      } else if (item.table === 'ai') {
        await tx.installSettings.update({ where: { id: 'install' }, data: { aiApiKey: value } });
      } else {
        await tx.installSettings.update({ where: { id: 'install' }, data: { smtpConfig: value } });
      }
    }
  });
  return report;
}

/** How many encrypted values are not on the current key. Used by the health page. */
export async function countOnOlderKey(db: Db, currentVersion: number): Promise<number> {
  const all = await collect(db);
  return all.filter((i) => SecretBox.versionOf(i.value) !== currentVersion).length;
}
