import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Abstract storage for fight event logs (docs/roadmap.md stage 2:
 * "абстрактный Storage-интерфейс"). MVP ships a local-FS implementation;
 * production selects an S3 backend purely through configuration — the S3
 * implementation itself is intentionally out of scope for this stage.
 */

export interface Storage {
  /** Persist data under a stable key, return a readable URL/path. */
  put(key: string, data: string): Promise<string>;
  get(url: string): Promise<string>;
}

export class FsStorage implements Storage {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
    mkdirSync(this.root, { recursive: true });
  }

  async put(key: string, data: string): Promise<string> {
    const path = join(this.root, key);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, data, 'utf8');
    return `file://${path}`;
  }

  async get(url: string): Promise<string> {
    const path = url.startsWith('file://') ? url.slice('file://'.length) : url;
    return readFileSync(path, 'utf8');
  }
}

export function createStorage(config: {
  storageBackend: string;
  fightLogDir: string;
}): Storage {
  switch (config.storageBackend) {
    case 'fs':
      return new FsStorage(config.fightLogDir);
    case 's3':
      // Production backend selection point: wire a real S3 client here when
      // infrastructure lands. Nothing else in the codebase may know about it.
      throw new Error('s3 storage backend is not wired in MVP; use storage_backend=fs');
    default:
      throw new Error(`Unknown storage backend: ${config.storageBackend}`);
  }
}
