import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for secret variables. Stored as "v<keyVersion>.<iv>.<tag>.<ciphertext>" (base64url)
 * so a later key rotation can tell which key encrypted each value.
 */
export class SecretBox {
  private readonly keys: Map<number, Buffer>;
  constructor(
    key: Buffer,
    private readonly version = 1,
  ) {
    if (key.length !== 32) throw new Error('The encryption key must be 32 bytes.');
    this.keys = new Map([[version, key]]);
  }

  /**
   * Reads ENCRYPTION_KEY (and ENCRYPTION_KEY_VERSION, default 1). During a key rotation the old key is
   * also given as ENCRYPTION_KEY_PREVIOUS (and ENCRYPTION_KEY_PREVIOUS_VERSION, default one lower) so
   * values written with it can still be read until `rotate-key` has moved them.
   * Outside production a fixed development key is used so local setups work.
   */
  static fromEnv(env: {
    ENCRYPTION_KEY?: string | undefined;
    ENCRYPTION_KEY_VERSION?: number | string | undefined;
    ENCRYPTION_KEY_PREVIOUS?: string | undefined;
    ENCRYPTION_KEY_PREVIOUS_VERSION?: number | string | undefined;
    NODE_ENV: string;
  }): SecretBox {
    if (env.ENCRYPTION_KEY) {
      const version = Number(env.ENCRYPTION_KEY_VERSION ?? 1);
      if (!Number.isInteger(version) || version < 1) {
        throw new Error('ENCRYPTION_KEY_VERSION must be a whole number of 1 or more.');
      }
      const box = new SecretBox(Buffer.from(env.ENCRYPTION_KEY, 'base64'), version);
      if (env.ENCRYPTION_KEY_PREVIOUS) {
        const prev = Number(env.ENCRYPTION_KEY_PREVIOUS_VERSION ?? version - 1);
        if (!Number.isInteger(prev) || prev < 1 || prev === version) {
          throw new Error(
            'ENCRYPTION_KEY_PREVIOUS_VERSION must be a whole number of 1 or more and different from ENCRYPTION_KEY_VERSION.',
          );
        }
        box.addReadKey(Buffer.from(env.ENCRYPTION_KEY_PREVIOUS, 'base64'), prev);
      }
      return box;
    }
    if (env.NODE_ENV === 'production') {
      throw new Error('ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32');
    }
    return new SecretBox(createHash('sha256').update('flowtest-development-key').digest());
  }

  /** Lets this box read values written with an older key. New values always use the current key. */
  addReadKey(key: Buffer, version: number): this {
    if (key.length !== 32) throw new Error('The encryption key must be 32 bytes.');
    this.keys.set(version, key);
    return this;
  }

  get currentVersion(): number {
    return this.version;
  }

  /** The key version a stored value was written with, or null when it is not an encrypted value. */
  static versionOf(blob: string): number | null {
    const m = /^v(\d+)\.[^.]+\.[^.]+\.[^.]*$/.exec(blob);
    return m ? Number(m[1]) : null;
  }

  /** Decrypts with whichever key wrote the value and encrypts again with the current key. */
  reencrypt(blob: string): string {
    return this.encrypt(this.decrypt(blob));
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.version)!, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const parts = [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'));
    return [`v${this.version}`, ...parts].join('.');
  }

  decrypt(blob: string): string {
    const [v, iv, tag, data] = blob.split('.');
    const key = this.keys.get(Number(v?.slice(1)));
    if (!key || !iv || !tag || data === undefined) {
      throw new Error('This secret was encrypted with a key this install does not have.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}

/** The login saved on an environment, as run variables: {{username}} and {{password}}. */
export function environmentLogin(
  env: { username: string | null; password: string | null } | null | undefined,
  box: Pick<SecretBox, 'decrypt'>,
): { variables: Record<string, string>; secretValues: string[] } {
  const variables: Record<string, string> = {};
  const secretValues: string[] = [];
  if (env?.username) variables.username = env.username;
  if (env?.password) {
    const plain = box.decrypt(env.password);
    variables.password = plain;
    secretValues.push(plain);
  }
  return { variables, secretValues };
}

interface HeaderRow {
  name: string;
  action: string;
  value: string;
  isSecret: boolean;
  appliesTo: string;
}
interface HeaderRule {
  name: string;
  action: 'set' | 'remove';
  value: string;
  appliesTo: 'site' | 'all';
}

/**
 * The request headers of a run: the environment's rows, then the test's own. A test header replaces the
 * environment header with the same name and keeps its reach. Secret values are decrypted and listed for hiding.
 */
export function requestHeaderRules(
  environment: readonly HeaderRow[],
  test: readonly { name: string; action: 'set' | 'remove'; value: string; enabled: boolean }[],
  box: Pick<SecretBox, 'decrypt'>,
): { rules: HeaderRule[]; secretValues: string[] } {
  const secretValues: string[] = [];
  const own = test.filter((h) => h.enabled);
  const same = (a: { name: string }, b: { name: string }) =>
    a.name.toLowerCase() === b.name.toLowerCase();
  const rules = environment
    .filter((row) => !own.some((h) => same(h, row)))
    .map((row): HeaderRule => {
      const remove = row.action === 'remove';
      const value = remove ? '' : row.isSecret && row.value ? box.decrypt(row.value) : row.value;
      if (row.isSecret && value) secretValues.push(value);
      return {
        name: row.name,
        action: remove ? 'remove' : 'set',
        value,
        appliesTo: row.appliesTo === 'all' ? 'all' : 'site',
      };
    });
  for (const h of own) {
    const replaced = environment.find((row) => same(row, h));
    rules.push({
      name: h.name,
      action: h.action,
      value: h.value,
      appliesTo: replaced?.appliesTo === 'all' ? 'all' : 'site',
    });
  }
  return { rules, secretValues };
}
