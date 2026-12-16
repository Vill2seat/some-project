import type { Repo } from './repo.js';
import type { AppConfig } from '../config.js';
import { badRequest, conflict } from './errors.js';
import {
  characterRng,
  computePotentials,
  computeStartingStats,
  validateCharacterInput,
  ValidationError,
} from '../domain/character.js';
import {
  BACKGROUNDS,
  STYLE_IDS,
  TRAIT_IDS,
  type BackgroundKey,
  type StyleKey,
  type TraitKey,
} from '../domain/stats.js';

/**
 * Character creation (roadmap, stage 1): always 20 years old, background,
 * up to 2 traits, 10-point allocation, style. Stats and potentials stay on
 * the server and are never returned to any client.
 */

export interface CreateCharacterInput {
  name: string;
  background: string;
  traits: string[];
  allocation: Record<string, number>;
  style: string;
}

export interface CharacterCreated {
  playerId: number;
  name: string;
  style: StyleKey;
  background: BackgroundKey;
  traits: TraitKey[];
  weightClass: number;
}

const NAME_MIN = 3;
const NAME_MAX = 40;

export function traitToId(trait: TraitKey): number {
  return TRAIT_IDS.indexOf(trait) + 1;
}

export function styleToId(style: StyleKey): number {
  return STYLE_IDS[style];
}

export function backgroundToId(background: BackgroundKey): number {
  return BACKGROUNDS[background].id;
}

export async function createCharacter(
  repo: Repo,
  cfg: AppConfig,
  userId: number,
  input: CreateCharacterInput,
): Promise<CharacterCreated> {
  if (
    typeof input.name !== 'string' ||
    input.name.trim().length < NAME_MIN ||
    input.name.trim().length > NAME_MAX
  ) {
    throw badRequest('invalid_name', `Name must be ${NAME_MIN}-${NAME_MAX} characters`);
  }
  const name = input.name.trim();
  if (!(input.style in STYLE_IDS)) {
    throw badRequest('invalid_style', 'Style must be striker, wrestler or balanced');
  }
  const background = input.background as BackgroundKey;
  const traits = (input.traits ?? []) as TraitKey[];
  const allocation = input.allocation ?? {};
  const characterInput = { background, traits, allocation };

  try {
    validateCharacterInput(characterInput);
  } catch (err) {
    if (err instanceof ValidationError) throw badRequest(err.code, err.message);
    throw err;
  }

  const stats = computeStartingStats(characterInput);
  const style = input.style as StyleKey;

  return repo.transaction(async (tx) => {
    if (await tx.findPlayerByUserId(userId)) {
      throw conflict('player_exists', 'A character already exists for this account');
    }
    if (await tx.playerNameExists(name)) {
      throw conflict('name_taken', 'This name is already taken');
    }
    const rng = characterRng(userId, cfg.rngSalt);
    const potentials = computePotentials(characterInput, rng);
    const playerId = await tx.insertPlayer({
      user_id: userId,
      name,
      weight_class: 1, // MVP: single weight class
      style: STYLE_IDS[style],
      background: BACKGROUNDS[background].id,
      traits: traits.map((t) => traitToId(t as TraitKey)),
    });
    await tx.insertPlayerStats(playerId, stats, potentials);
    await tx.grantStartingCurrency(playerId, cfg.startingSoftCurrency);
    return {
      playerId,
      name,
      style,
      background,
      traits: traits as TraitKey[],
      weightClass: 1,
    };
  });
}
