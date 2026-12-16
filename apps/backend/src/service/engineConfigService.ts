import { DEFAULT_ENGINE_CONFIG, type EngineConfig } from '@mma-league/engine';
import type { Repo } from './repo.js';

/**
 * Engine config access (docs/database.md engine_versions): the active JSONB
 * config row is the source of truth; the engine package default seeds
 * version 1 on first boot. Exactly one active row exists (partial unique
 * index in PG, invariant in the in-memory repo).
 */

export interface EngineVersion {
  version: number;
  config: EngineConfig;
}

export async function getActiveEngineConfig(repo: Repo): Promise<EngineVersion> {
  const row = await repo.getActiveEngineVersion();
  if (row) {
    // The DB row wins over code defaults; validate the minimal shape.
    const cfg = row.config as EngineConfig;
    if (cfg && typeof cfg === 'object' && 'rounds' in cfg) {
      return { version: row.version, config: cfg };
    }
  }
  // Seed / self-heal version 1 from the engine package.
  await repo.ensureEngineVersion(DEFAULT_ENGINE_CONFIG.engine_version, DEFAULT_ENGINE_CONFIG);
  return { version: DEFAULT_ENGINE_CONFIG.engine_version, config: DEFAULT_ENGINE_CONFIG };
}
