import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Where uploaded files live. The app only talks to this interface, so an install can swap the
 * local-disk driver for an S3-compatible one (MinIO) without touching the features that store files.
 */
export interface StorageDriver {
  /** Stores the bytes and returns the key to read them back with. */
  put(bytes: Buffer, extension: string): Promise<string>;
  get(key: string): Promise<Buffer>;
  /** Removing a file that is already gone is not an error. */
  remove(key: string): Promise<void>;
}

const KEY_PATTERN = /^[0-9a-f]{2}\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/;

export class LocalDiskStorage implements StorageDriver {
  constructor(private readonly root: string) {}

  /** Keys are generated here, never taken from a request; the check also blocks `..` in stored keys. */
  private resolve(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new Error('Invalid storage key.');
    return path.join(this.root, key);
  }

  async put(bytes: Buffer, extension: string): Promise<string> {
    const id = randomUUID();
    const key = `${id.slice(0, 2)}/${id}.${extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'}`;
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { mode: 0o600 });
    return key;
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

export function defaultStorageDir(env: { NODE_ENV: string; STORAGE_PATH?: string | undefined }) {
  return env.STORAGE_PATH ?? (env.NODE_ENV === 'production' ? '/data/storage' : './data/storage');
}
