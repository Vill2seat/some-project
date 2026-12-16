/**
 * In-app notification contract (fixed with the client designer). Payloads
 * are functional only (phase changes, fight results) — no push-to-return
 * notifications, no marketing (docs/roadmap.md stage 2). These interfaces
 * are the wire schema; generation sites must build exactly these shapes.
 */

export type NotificationType =
  | 'fight_result'
  | 'bracket_created'
  | 'tournament_finished'
  | 'champion';

/** type = 'fight_result': one per participant of a simulated bout. */
export interface FightResultPayload {
  fight_id: number;
  /** Opponent display name. */
  opponent: string;
  outcome: 'win' | 'loss' | 'draw';
  /** Engine method, lower-case ('DEC' -> 'decision'). */
  method: 'ko' | 'tko' | 'sub' | 'decision';
}

/** type = 'bracket_created': registration closed, the grid is drawn. */
export interface BracketCreatedPayload {
  bracket_size: number;
  rounds: number;
}

/** type = 'tournament_finished': season closed, belt awarded. */
export interface TournamentFinishedPayload {
  /** Champion display name. */
  champion: string;
  /** The recipient's final place (top of the eliminated bucket), when they took part. */
  place?: number;
}

/** type = 'champion': personal belt notice for the champion. */
export interface ChampionPayload {
  season: number;
  message: string;
}
