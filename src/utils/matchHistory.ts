import {
  CounterGame,
  HistoryEntry,
  LegHistory,
  MatchFormat,
  PlayerStats,
  ScoredLeg,
  computeAggregateStats,
  getPlayerLegs,
  hydrateDarts,
  legScored,
} from "./dartCounterTypes";
import { getProfile } from "./profiles";
import { MATCH_STORE, idbClear, idbDelete, idbGet, idbGetAll, idbPut } from "./idb";

/** Where the archive used to live; read once, then migrated into IndexedDB. */
const LEGACY_MATCH_HISTORY_KEY = "darts-counter-match-history";

/**
 * Older matches are dropped once the archive grows past this. IndexedDB is not
 * fighting for a 5 MB bucket, so the cap is about keeping the history page
 * responsive rather than about space.
 */
const MAX_STORED_MATCHES = 2000;

export interface StoredMatchPlayer {
  /** Profile id — the identity the archive aggregates on. */
  playerId: string;
  /**
   * Name as of match time, kept only so a deleted profile still has a label.
   * No avatar: a copy per match per player is what used to bloat the archive,
   * and the live profile supplies the picture anyway (`resolveIdentity`).
   */
  name: string;
  setsWon: number;
  /** Every leg the player played, including the final one. */
  legs: LegHistory[];
}

export interface StoredMatch {
  id: string;
  /** Epoch ms of when the match finished. */
  playedAt: number;
  startingScore: 301 | 501;
  matchFormat: MatchFormat;
  winnerId: string | null;
  players: StoredMatchPlayer[];
}

export type HistoryRange = "all" | "last10" | "week" | "month" | "year";

export const HISTORY_RANGES: HistoryRange[] = ["all", "last10", "week", "month", "year"];

const DAY_MS = 24 * 60 * 60 * 1000;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hydrateEntry(raw: unknown): HistoryEntry {
  const e = isObj(raw) ? raw : {};
  return {
    value: typeof e.value === "number" ? e.value : 0,
    bust: !!e.bust,
    noScore: !!e.noScore,
    dartsThrown: typeof e.dartsThrown === "number" ? e.dartsThrown : 0,
    remainingAfter: typeof e.remainingAfter === "number" ? e.remainingAfter : 0,
    doubleAttempted: !!e.doubleAttempted,
    doubleHit: !!e.doubleHit,
    finishingDart:
      e.finishingDart === 1 || e.finishingDart === 2 || e.finishingDart === 3
        ? e.finishingDart
        : undefined,
    darts: hydrateDarts(e.darts),
  };
}

function hydrateLeg(raw: unknown): LegHistory | null {
  if (!isObj(raw) || !Array.isArray(raw.history)) return null;
  return {
    history: raw.history.map(hydrateEntry),
    setNum: typeof raw.setNum === "number" ? raw.setNum : 1,
    legNum: typeof raw.legNum === "number" ? raw.legNum : 1,
    won: !!raw.won,
  };
}

function hydrateMatch(raw: unknown): StoredMatch | null {
  if (!isObj(raw)) return null;
  if (typeof raw.id !== "string") return null;
  if (typeof raw.playedAt !== "number") return null;
  if (raw.startingScore !== 301 && raw.startingScore !== 501) return null;
  if (!Array.isArray(raw.players) || raw.players.length === 0) return null;

  const mf = isObj(raw.matchFormat) ? raw.matchFormat : {};
  const matchFormat: MatchFormat = {
    bestOfSets: typeof mf.bestOfSets === "number" && mf.bestOfSets >= 1 ? mf.bestOfSets : 1,
    bestOfLegs: typeof mf.bestOfLegs === "number" && mf.bestOfLegs >= 1 ? mf.bestOfLegs : 1,
    doubleIn: !!mf.doubleIn,
    doubleOut: !!mf.doubleOut,
  };

  const players: StoredMatchPlayer[] = [];
  for (const p of raw.players) {
    if (!isObj(p) || typeof p.name !== "string" || !p.name.trim()) return null;
    players.push({
      // Matches archived before profiles existed key on the name they were played under.
      playerId: typeof p.playerId === "string" && p.playerId ? p.playerId : p.name,
      name: p.name,
      setsWon: typeof p.setsWon === "number" ? p.setsWon : 0,
      legs: (Array.isArray(p.legs) ? p.legs : [])
        .map(hydrateLeg)
        .filter((l): l is LegHistory => l !== null),
    });
  }

  const legacyWinnerName = typeof raw.winner === "string" ? raw.winner : null;
  const winnerId =
    typeof raw.winnerId === "string"
      ? raw.winnerId
      : (players.find((p) => p.name === legacyWinnerName)?.playerId ?? null);

  return {
    id: raw.id,
    playedAt: raw.playedAt,
    startingScore: raw.startingScore,
    matchFormat,
    winnerId,
    players,
  };
}

let migration: Promise<void> | null = null;

/**
 * Moves a localStorage-era archive into IndexedDB, once per page load. The old
 * key is only dropped once a record is confirmed readable from IndexedDB —
 * otherwise a browser without IndexedDB would lose the whole history.
 */
function migrateLegacyMatches(): Promise<void> {
  if (migration) return migration;

  migration = (async () => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(LEGACY_MATCH_HISTORY_KEY);
    } catch {
      return;
    }
    if (!raw) return;

    let matches: StoredMatch[] = [];
    try {
      const parsed = JSON.parse(raw);
      matches = (Array.isArray(parsed) ? parsed : [])
        .map(hydrateMatch)
        .filter((m): m is StoredMatch => m !== null);
    } catch {
      matches = [];
    }

    for (const match of matches) await idbPut(MATCH_STORE, match);

    const landed =
      matches.length === 0 || (await idbGet<StoredMatch>(MATCH_STORE, matches[0].id)) !== null;
    if (!landed) return;

    try {
      window.localStorage.removeItem(LEGACY_MATCH_HISTORY_KEY);
    } catch {
      // ignore; the migration is idempotent
    }
  })();

  return migration;
}

export async function loadMatchHistory(): Promise<StoredMatch[]> {
  await migrateLegacyMatches();
  return (await idbGetAll<unknown>(MATCH_STORE))
    .map(hydrateMatch)
    .filter((m): m is StoredMatch => m !== null)
    .sort((a, b) => b.playedAt - a.playedAt);
}

/** Snapshot of a finished match, ready to be archived. */
export function buildStoredMatch(game: CounterGame, playedAt: number): StoredMatch {
  return {
    id: `${playedAt}-${Math.round(Math.random() * 1e9).toString(36)}`,
    playedAt,
    startingScore: game.startingScore,
    matchFormat: game.matchFormat,
    winnerId: game.winnerId,
    players: game.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      setsWon: p.setsWon,
      legs: getPlayerLegs(p, game),
    })),
  };
}

export async function saveMatch(match: StoredMatch): Promise<void> {
  await migrateLegacyMatches();
  await idbPut(MATCH_STORE, match);

  const all = await idbGetAll<StoredMatch>(MATCH_STORE);
  if (all.length <= MAX_STORED_MATCHES) return;
  const excess = all
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(MAX_STORED_MATCHES);
  for (const old of excess) await idbDelete(MATCH_STORE, old.id);
}

export async function deleteMatch(id: string): Promise<void> {
  await migrateLegacyMatches();
  await idbDelete(MATCH_STORE, id);
}

export async function clearMatchHistory(): Promise<void> {
  await migrateLegacyMatches();
  await idbClear(MATCH_STORE);
}

/**
 * Matches are stored newest-first, so the count-based range is a plain slice
 * and the time-based ones a cutoff against `now`.
 */
export function filterMatches(
  matches: StoredMatch[],
  range: HistoryRange,
  now: number,
): StoredMatch[] {
  if (range === "all") return matches;
  if (range === "last10") return matches.slice(0, 10);
  const days = range === "week" ? 7 : range === "month" ? 30 : 365;
  const cutoff = now - days * DAY_MS;
  return matches.filter((m) => m.playedAt >= cutoff);
}

export interface PlayerAggregate {
  playerId: string;
  name: string;
  avatar?: string;
  matchesPlayed: number;
  matchesWon: number;
  lastPlayedAt: number;
  stats: PlayerStats;
}

/**
 * Per-player totals across a set of matches, keyed by profile id — two players
 * sharing a name stay apart, and one player who renamed stays merged.
 */
export function aggregateByPlayer(matches: StoredMatch[]): PlayerAggregate[] {
  const byId = new Map<string, { agg: Omit<PlayerAggregate, "stats">; legs: ScoredLeg[] }>();

  for (const match of matches) {
    for (const player of match.players) {
      let entry = byId.get(player.playerId);
      if (!entry) {
        entry = {
          agg: {
            playerId: player.playerId,
            name: player.name,
            matchesPlayed: 0,
            matchesWon: 0,
            lastPlayedAt: 0,
          },
          legs: [],
        };
        byId.set(player.playerId, entry);
      }
      entry.agg.matchesPlayed++;
      if (match.winnerId === player.playerId) entry.agg.matchesWon++;
      // Matches arrive newest-first, so the first row seen carries the freshest
      // name for a profile that has since been deleted.
      if (match.playedAt > entry.agg.lastPlayedAt) {
        entry.agg.lastPlayedAt = match.playedAt;
        entry.agg.name = player.name;
      }
      for (const leg of player.legs) {
        entry.legs.push({ leg, startingScore: match.startingScore });
      }
    }
  }

  return [...byId.values()]
    .map(({ agg, legs }) => ({
      ...agg,
      ...resolveIdentity(agg),
      stats: computeAggregateStats(legs),
    }))
    .sort((a, b) => b.stats.avgOverall - a.stats.avgOverall);
}

/**
 * The live profile is the source of truth for how a player is shown; the stored
 * name is only the fallback for a profile that has been deleted, which is why
 * renaming one relabels their whole history. A deleted profile keeps its name
 * and falls back to initials for the avatar.
 */
export function resolveIdentity(ref: { playerId: string; name: string }): {
  name: string;
  avatar?: string;
} {
  const profile = getProfile(ref.playerId);
  return profile ? { name: profile.name, avatar: profile.avatar } : { name: ref.name };
}

export type RecordKey =
  | "fewestDarts"
  | "bestLegAvg"
  | "bestSetAvg"
  | "bestMatchAvg"
  | "highscore"
  | "highestCheckout";

export const RECORD_KEYS: RecordKey[] = [
  "fewestDarts",
  "bestLegAvg",
  "bestSetAvg",
  "bestMatchAvg",
  "highscore",
  "highestCheckout",
];

const RECORD_META: Record<RecordKey, { lowerIsBetter: boolean; decimals: number }> = {
  fewestDarts: { lowerIsBetter: true, decimals: 0 },
  bestLegAvg: { lowerIsBetter: false, decimals: 1 },
  bestSetAvg: { lowerIsBetter: false, decimals: 1 },
  bestMatchAvg: { lowerIsBetter: false, decimals: 1 },
  highscore: { lowerIsBetter: false, decimals: 0 },
  highestCheckout: { lowerIsBetter: false, decimals: 0 },
};

export interface RecordRow {
  playerId: string;
  name: string;
  avatar?: string;
  value: number;
  /** When the match holding this personal best was played. */
  playedAt: number;
}

export interface RecordList {
  key: RecordKey;
  /** Fewest darts ranks ascending, every other record descending. */
  lowerIsBetter: boolean;
  decimals: number;
  /** One row per player — their personal best — already ranked. */
  rows: RecordRow[];
}

/**
 * Leaderboards over a set of matches. Each player contributes only their own
 * personal best per record, so one hot night cannot fill every place.
 */
export function computeRecords(matches: StoredMatch[]): RecordList[] {
  const best = new Map<RecordKey, Map<string, RecordRow>>(
    RECORD_KEYS.map((key) => [key, new Map<string, RecordRow>()]),
  );

  function offer(key: RecordKey, player: StoredMatchPlayer, value: number, playedAt: number) {
    const rows = best.get(key)!;
    const prev = rows.get(player.playerId);
    // Matches arrive newest-first, so a tie keeps the more recent occurrence.
    if (prev && (RECORD_META[key].lowerIsBetter ? prev.value <= value : prev.value >= value)) return;
    rows.set(player.playerId, {
      playerId: player.playerId,
      name: player.name,
      value,
      playedAt,
    });
  }

  for (const match of matches) {
    for (const player of match.players) {
      const bySet = new Map<number, { scored: number; visits: number }>();
      let matchScored = 0;
      let matchVisits = 0;

      for (const leg of player.legs) {
        // The leg in progress when the match ended is stored too, and is empty
        // for anyone who never threw in it.
        if (leg.history.length === 0) continue;
        const scored = legScored(leg, match.startingScore);
        const visits = leg.history.length;

        matchScored += scored;
        matchVisits += visits;
        const set = bySet.get(leg.setNum) ?? { scored: 0, visits: 0 };
        set.scored += scored;
        set.visits += visits;
        bySet.set(leg.setNum, set);

        for (const entry of leg.history) {
          if (!entry.bust && entry.value > 0) offer("highscore", player, entry.value, match.playedAt);
        }

        // Darts and checkout only mean anything on a leg that was actually closed.
        if (!leg.won) continue;
        const last = leg.history[leg.history.length - 1];
        offer("fewestDarts", player, last.dartsThrown, match.playedAt);
        offer("bestLegAvg", player, scored / visits, match.playedAt);
        if (!last.bust) offer("highestCheckout", player, last.value, match.playedAt);
      }

      for (const set of bySet.values()) {
        offer("bestSetAvg", player, set.scored / set.visits, match.playedAt);
      }
      if (matchVisits > 0) offer("bestMatchAvg", player, matchScored / matchVisits, match.playedAt);
    }
  }

  return RECORD_KEYS.map((key) => ({
    key,
    ...RECORD_META[key],
    rows: [...best.get(key)!.values()]
      .map((row) => ({ ...row, ...resolveIdentity(row) }))
      .sort((a, b) =>
        RECORD_META[key].lowerIsBetter ? a.value - b.value : b.value - a.value,
      ),
  }));
}
