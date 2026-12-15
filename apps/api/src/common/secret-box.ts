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

  /** Reads ENCRYPTION_KEY. Outside production a fixed development key is used so local setups work. */
  static fromEnv(env: { ENCRYPTION_KEY?: string; NODE_ENV: string }): SecretBox {
    if (env.ENCRYPTION_KEY) return new SecretBox(Buffer.from(env.ENCRYPTION_KEY, 'base64'));
    if (env.NODE_ENV === 'production') {
      throw new Error('ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32');
    }
    return new SecretBox(createHash('sha256').update('flowtest-development-key').digest());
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
