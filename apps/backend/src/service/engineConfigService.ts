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

/**
 * Engine config for a tournament's bouts: the snapshot pinned when the grid
 * was drawn (scheduler_state `engine:<tournament_id>`), falling back to the
 * active version (and pinning it) for grids created before the pin existed.
 * Later changes of the active version never affect a running season.
 */
export async function getEngineConfigForTournament(
  repo: Repo,
  tournamentId: number,
): Promise<EngineVersion> {
  const snapshot = (await repo.getSchedulerState(`engine:${tournamentId}`)) as
    | EngineVersion
    | null;
  if (
    snapshot &&
    typeof snapshot.version === 'number' &&
    snapshot.config &&
    typeof snapshot.config === 'object' &&
    'rounds' in snapshot.config
  ) {
    return snapshot;
  }
  const active = await getActiveEngineConfig(repo);
  await repo.upsertSchedulerState(`engine:${tournamentId}`, {
    version: active.version,
    config: active.config,
  });
  return active;
}
