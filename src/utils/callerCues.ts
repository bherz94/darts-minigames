import { scoreClip } from "./caller";
import { THREE_DART_CHECKOUTS, THREE_DART_SCORES } from "./checkouts";

const CHECKOUTS = new Set(THREE_DART_CHECKOUTS);
const STRAIGHT_OUT_FINISHES = new Set(THREE_DART_SCORES.filter((s) => s >= 1 && s <= 170));

/**
 * Whether a remaining score can be finished this visit, i.e. is worth a
 * "you require" call.
 *
 * Double-out needs a double to land on, which rules out the bogey numbers.
 * Straight-out only needs the total to be reachable at all, so 1, 159, 162,
 * 165 and 168 count too — but 163, 166 and 169 still do not, and those have no
 * number clip, so this doubles as the guard against a dangling "you require".
 */
export function isFinishRange(remaining: number, doubleOut: boolean): boolean {
  return doubleOut ? CHECKOUTS.has(remaining) : STRAIGHT_OUT_FINISHES.has(remaining);
}

/** What a single visit ended up being, as far as the caller cares. */
export interface ThrowOutcome {
  /** The score that actually counted (0 when the visit was busted or void). */
  score: number;
  bust: boolean;
  noScore: boolean;
  /** Set when the visit finished the leg — the biggest thing it won. */
  win: "leg" | "set" | "match" | null;
  /** Darts used in the leg once this visit is in the books. */
  dartsThrown: number;
}

/**
 * A leg inside an unfinished match gets the plain "game shot"; only the calls
 * that actually close a set or the match name it. "game-shot-leg" and
 * "great-darts" are intentionally unused.
 */
const GAME_SHOT: Record<"leg" | "set" | "match", string> = {
  leg: "game-shot",
  set: "game-shot-set",
  match: "game-shot-match",
};

/** The clips to play for one visit, in order. */
export function clipsForThrow(outcome: ThrowOutcome): string[] {
  if (outcome.bust) return ["bust"];
  if (outcome.noScore || outcome.score === 0) return ["no-score"];

  // The winning visit is announced as the game shot alone — a caller does not
  // read the score out before it.
  if (outcome.win) {
    const finish = GAME_SHOT[outcome.win];
    return outcome.dartsThrown === 9 ? ["nine-darter", finish] : [finish];
  }

  return [scoreClip(outcome.score)];
}
