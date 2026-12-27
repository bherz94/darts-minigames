import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import DartCounterStats from "../components/DartCounterStats";
import { setBackInterceptor } from "../components/Header";
import { caller } from "../utils/caller";
import { clipsForThrow, isFinishRange } from "../utils/callerCues";
import { checkoutRoute, minDartsToFinish } from "../utils/checkouts";
import {
  CounterGame,
  CounterPlayer,
  HistoryEntry,
  LegHistory,
  MatchFormat,
  hydrateDarts,
  playerName,
} from "../utils/dartCounterTypes";
import CameraVisitModal from "../autoscore/CameraVisitModal";
import type { VisitResult } from "../autoscore/evaluateVisit";
import { buildStoredMatch, saveMatch } from "../utils/matchHistory";
import { PlayerRef, onProfilesChanged, profileSlot, syncAllToProfiles } from "../utils/profiles";
import PlayerAvatar from "../components/PlayerAvatar";
import ProfileModal from "../components/ProfileModal";

const COUNTER_STORAGE_KEY = "darts-counter-gamestate";
const COUNTER_SETUP_KEY = "darts-counter-last-setup";
const CALLER_MUTED_KEY = "darts-counter-caller-muted";

/** The setup screen's fields, as they are remembered between matches. */
interface CounterSetup {
  slots: (PlayerRef | null)[];
  startingScore: 301 | 501;
  bestOfLegs: string;
  bestOfSets: string;
  doubleIn: boolean;
  doubleOut: boolean;
}

const FRESH_SETUP: CounterSetup = {
  slots: [null, null],
  startingScore: 501,
  bestOfLegs: "1",
  bestOfSets: "1",
  doubleIn: false,
  doubleOut: true,
};

/**
 * The setup the last match was started with, so a rematch is one tap away.
 * Only profile *ids* are stored — names and avatars are read back from the
 * profile store, and a seat whose profile has been deleted comes back empty.
 */
function loadLastSetup(): CounterSetup {
  try {
    const raw = window.localStorage.getItem(COUNTER_SETUP_KEY);
    if (!raw) return FRESH_SETUP;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return FRESH_SETUP;
    const p = parsed as Record<string, unknown>;
    const ids = Array.isArray(p.playerIds) ? p.playerIds : [];
    const slots = ids
      .slice(0, 6)
      .map((id) => profileSlot(typeof id === "string" ? id : null));
    // The seat count is remembered too, but never below the two the screen shows.
    while (slots.length < 2) slots.push(null);
    return {
      slots,
      startingScore: p.startingScore === 301 ? 301 : 501,
      bestOfLegs: typeof p.bestOfLegs === "string" ? p.bestOfLegs : FRESH_SETUP.bestOfLegs,
      bestOfSets: typeof p.bestOfSets === "string" ? p.bestOfSets : FRESH_SETUP.bestOfSets,
      doubleIn: !!p.doubleIn,
      doubleOut: p.doubleOut !== false,
    };
  } catch {
    return FRESH_SETUP;
  }
}

function saveLastSetup(setup: CounterSetup) {
  try {
    window.localStorage.setItem(
      COUNTER_SETUP_KEY,
      JSON.stringify({
        playerIds: setup.slots.map((s) => s?.id ?? null),
        startingScore: setup.startingScore,
        bestOfLegs: setup.bestOfLegs,
        bestOfSets: setup.bestOfSets,
        doubleIn: setup.doubleIn,
        doubleOut: setup.doubleOut,
      }),
    );
  } catch {
    // ignore storage write failures (quota, private mode)
  }
}

function loadCallerMuted(): boolean {
  try {
    return window.localStorage.getItem(CALLER_MUTED_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Autoplay stays blocked until a real user gesture, so every entry point into a
 * live game (start, resume, play again) has to prime the caller.
 */
function wakeCaller() {
  caller.unlock();
  caller.preloadCommon();
}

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
    finishingDart: e.finishingDart === 1 || e.finishingDart === 2 || e.finishingDart === 3 ? e.finishingDart : undefined,
    darts: hydrateDarts(e.darts),
  };
}

function hydrateLeg(raw: unknown): LegHistory | null {
  if (!isObj(raw)) return null;
  if (!Array.isArray(raw.history)) return null;
  return {
    history: raw.history.map(hydrateEntry),
    setNum: typeof raw.setNum === "number" ? raw.setNum : 1,
    legNum: typeof raw.legNum === "number" ? raw.legNum : 1,
    won: !!raw.won,
  };
}

function hydrateGame(raw: unknown): CounterGame | null {
  if (!isObj(raw)) return null;

  const { startingScore, players, currentPlayerIndex, winner } = raw;

  if (startingScore !== 301 && startingScore !== 501) return null;
  if (!Array.isArray(players) || players.length < 2 || players.length > 6) return null;

  let matchFormat: MatchFormat = {
    bestOfSets: 1,
    bestOfLegs: 1,
    doubleIn: false,
    doubleOut: false,
  };
  if (isObj(raw.matchFormat)) {
    const mf = raw.matchFormat;
    matchFormat = {
      bestOfSets: typeof mf.bestOfSets === "number" && mf.bestOfSets >= 1 ? mf.bestOfSets : 1,
      bestOfLegs: typeof mf.bestOfLegs === "number" && mf.bestOfLegs >= 1 ? mf.bestOfLegs : 1,
      doubleIn: !!mf.doubleIn,
      doubleOut: !!mf.doubleOut,
    };
  }

  for (const p of players) {
    if (!isObj(p)) return null;
    if (typeof p.name !== "string" || !p.name.trim()) return null;
    if (typeof p.score !== "number" || !Number.isInteger(p.score)) return null;
    if (p.score < 0 || p.score > startingScore) return null;
    if (!Array.isArray(p.history)) return null;
  }

  if (
    typeof currentPlayerIndex !== "number" ||
    !Number.isInteger(currentPlayerIndex) ||
    currentPlayerIndex < 0 ||
    currentPlayerIndex >= players.length
  )
    return null;

  if (winner !== null && winner !== undefined && typeof winner !== "string") return null;

  const currentSet = typeof raw.currentSet === "number" && raw.currentSet >= 1 ? raw.currentSet : 1;
  const currentLeg = typeof raw.currentLeg === "number" && raw.currentLeg >= 1 ? raw.currentLeg : 1;

  const hydratedPlayers: CounterPlayer[] = players.map((p) => {
    const player = p as Record<string, unknown>;
    const completedLegsRaw = Array.isArray(player.completedLegs) ? player.completedLegs : [];
    return {
      // Games saved before profiles existed fall back to the name as identity.
      id: typeof player.id === "string" && player.id ? player.id : (player.name as string),
      name: player.name as string,
      avatar: typeof player.avatar === "string" ? player.avatar : undefined,
      score: player.score as number,
      history: (Array.isArray(player.history) ? player.history : []).map(hydrateEntry),
      legsWon: typeof player.legsWon === "number" ? player.legsWon : 0,
      setsWon: typeof player.setsWon === "number" ? player.setsWon : 0,
      hasOpenedScoring:
        typeof player.hasOpenedScoring === "boolean"
          ? player.hasOpenedScoring
          : !matchFormat.doubleIn,
      completedLegs: completedLegsRaw
        .map(hydrateLeg)
        .filter((l): l is LegHistory => l !== null),
    };
  });

  // A leg winner pending its overlay is stored by id; legacy saves hold a name.
  const legWinnerId =
    typeof raw.legWinnerId === "string"
      ? raw.legWinnerId
      : typeof raw.legWinner === "string"
        ? (hydratedPlayers.find((p) => p.name === raw.legWinner)?.id ?? null)
        : null;

  return {
    startingScore,
    matchFormat,
    players: hydratedPlayers,
    currentPlayerIndex,
    legStartPlayerIndex:
      raw.legStartPlayerIndex === null
        ? null
        : typeof raw.legStartPlayerIndex === "number"
          ? raw.legStartPlayerIndex
          : currentPlayerIndex,
    currentSet,
    currentLeg,
    legWinnerId: hydratedPlayers.some((p) => p.id === legWinnerId) ? legWinnerId : null,
    legWinnerWonSet: !!raw.legWinnerWonSet,
    winnerId:
      typeof raw.winnerId === "string"
        ? raw.winnerId
        : (hydratedPlayers.find((p) => p.name === winner)?.id ?? null),
    inProgress: !!raw.inProgress,
    lastSnapshot: null,
  };
}

function loadSavedGame(): CounterGame | null {
  try {
    const saved = window.localStorage.getItem(COUNTER_STORAGE_KEY);
    if (!saved) return null;
    const hydrated = hydrateGame(JSON.parse(saved));
    if (!hydrated || !hydrated.inProgress) {
      window.localStorage.removeItem(COUNTER_STORAGE_KEY);
      return null;
    }
    return hydrated;
  } catch {
    return null;
  }
}

function validateSetup(
  slots: (PlayerRef | null)[],
  bestOfLegs: string,
  bestOfSets: string,
  t: (key: string) => string,
): { valid: boolean; error: string } {
  const chosen = slots.filter((s): s is PlayerRef => s !== null);
  if (chosen.length !== slots.length) {
    return { valid: false, error: t("counter.validation.emptySlot") };
  }
  if (new Set(chosen.map((s) => s.id)).size !== chosen.length) {
    return { valid: false, error: t("counter.validation.duplicateProfiles") };
  }
  const legs = parseInt(bestOfLegs, 10);
  if (!Number.isInteger(legs) || legs < 1) {
    return { valid: false, error: t("counter.validation.invalidLegs") };
  }
  const sets = parseInt(bestOfSets, 10);
  if (!Number.isInteger(sets) || sets < 1) {
    return { valid: false, error: t("counter.validation.invalidSets") };
  }
  return { valid: true, error: "" };
}

function applyLegWin(updatedGame: CounterGame, winnerIdx: number): CounterGame {
  const { matchFormat } = updatedGame;
  const player = updatedGame.players[winnerIdx];
  const newLegsWon = player.legsWon + 1;
  const winsNeededForSet = Math.ceil(matchFormat.bestOfLegs / 2);
  const wonSet = newLegsWon >= winsNeededForSet;

  if (wonSet) {
    const newSetsWon = player.setsWon + 1;
    const winsNeededForMatch = Math.ceil(matchFormat.bestOfSets / 2);
    const wonMatch = newSetsWon >= winsNeededForMatch;

    const newPlayers = updatedGame.players.map((p, i) =>
      i === winnerIdx ? { ...p, legsWon: 0, setsWon: newSetsWon } : { ...p, legsWon: 0 },
    );

    if (wonMatch) {
      return {
        ...updatedGame,
        players: newPlayers,
        winnerId: player.id,
        inProgress: false,
        legWinnerId: null,
        legWinnerWonSet: false,
      };
    }

    return { ...updatedGame, players: newPlayers, legWinnerId: player.id, legWinnerWonSet: true };
  }

  const newPlayers = updatedGame.players.map((p, i) =>
    i === winnerIdx ? { ...p, legsWon: newLegsWon } : p,
  );
  return { ...updatedGame, players: newPlayers, legWinnerId: player.id, legWinnerWonSet: false };
}

export default function DartCounterPage() {
  const { t } = useTranslation();

  const [savedGame] = useState<CounterGame | null>(loadSavedGame);

  // A match left in progress fills the screen behind the resume modal; failing
  // that, the fields come back the way the last match was set up.
  const [initialSetup] = useState<CounterSetup>(() =>
    savedGame
      ? {
          slots: savedGame.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar })),
          startingScore: savedGame.startingScore,
          bestOfLegs: String(savedGame.matchFormat.bestOfLegs),
          bestOfSets: String(savedGame.matchFormat.bestOfSets),
          doubleIn: savedGame.matchFormat.doubleIn,
          doubleOut: savedGame.matchFormat.doubleOut,
        }
      : loadLastSetup(),
  );

  // One entry per seat; null means "no profile chosen yet".
  const [playerSlots, setPlayerSlots] = useState<(PlayerRef | null)[]>(initialSetup.slots);
  const [startingScore, setStartingScore] = useState<301 | 501>(initialSetup.startingScore);
  const [bestOfLegs, setBestOfLegs] = useState(initialSetup.bestOfLegs);
  const [bestOfSets, setBestOfSets] = useState(initialSetup.bestOfSets);
  const [doubleIn, setDoubleIn] = useState(initialSetup.doubleIn);
  const [doubleOut, setDoubleOut] = useState(initialSetup.doubleOut);

  const [game, setGame] = useState<CounterGame | null>(null);
  const [numpadInput, setNumpadInput] = useState("");
  const [doubleInHit, setDoubleInHit] = useState(false);
  // Player ids in bull-off finishing order, built by tapping on the bull screen
  const [bullOrder, setBullOrder] = useState<string[]>([]);
  const [doubleOutConfirm, setDoubleOutConfirm] = useState<{
    idx: number;
    effectiveScore: number;
    opensScoring: boolean;
  } | null>(null);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showResumeModal, setShowResumeModal] = useState(!!savedGame);
  const [historyPopupPlayer, setHistoryPopupPlayer] = useState<number | null>(null);
  const [callerMuted, setCallerMuted] = useState(loadCallerMuted);
  /** Seat index whose profile picker is open, or "manage" for the profile manager. */
  const [profileModal, setProfileModal] = useState<number | "manage" | null>(null);

  const playerCardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const numpadRef = useRef<HTMLDivElement | null>(null);
  const announcedTurnRef = useRef<string | null>(null);

  // The two-player layout sizes itself against the fixed numpad, so its height
  // has to be a real measurement rather than a guess baked into a class.
  const [numpadHeight, setNumpadHeight] = useState(368);

  const attachNumpad = useCallback((el: HTMLDivElement | null) => {
    numpadRef.current = el;
    if (el) setNumpadHeight(el.offsetHeight);
  }, []);

  useEffect(() => {
    function onResize() {
      const h = numpadRef.current?.offsetHeight;
      if (h) setNumpadHeight(h);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    try {
      if (game) {
        window.localStorage.setItem(COUNTER_STORAGE_KEY, JSON.stringify(game));
      }
    } catch {
      // ignore storage write failures
    }
  }, [game]);

  useEffect(() => {
    caller.setMuted(callerMuted);
    try {
      window.localStorage.setItem(CALLER_MUTED_KEY, String(callerMuted));
    } catch {
      // ignore storage write failures
    }
  }, [callerMuted]);

  // Leaving the counter should not leave a call talking over the next screen.
  useEffect(() => () => caller.stop(), []);

  // Renaming a profile mid-match should relabel the seats immediately. Slots and
  // players are only caches of the profile store, keyed by the profile id.
  useEffect(
    () =>
      onProfilesChanged(() => {
        setPlayerSlots((prev) => {
          const chosen = prev.filter((s): s is PlayerRef => s !== null);
          const synced = syncAllToProfiles(chosen);
          if (synced === chosen) return prev;
          let n = 0;
          return prev.map((s) => (s === null ? null : synced[n++]));
        });
        setGame((prev) => {
          if (!prev) return prev;
          const players = syncAllToProfiles(prev.players);
          return players === prev.players ? prev : { ...prev, players };
        });
      }),
    [],
  );

  const gameInProgress = !!(game && !game.winnerId);
  // Head-to-head fits two full cards side by side in the space above the numpad;
  // three or more fall back to the scrolling stack.
  const twoPlayer = !!game && game.players.length === 2;
  const bullPending = !!(game && !game.winnerId && game.legStartPlayerIndex === null);
  // A checkout of 110 cannot have come off the first dart; anything below the
  // minimum is not an option the player could have thrown.
  const minFinishDart = doubleOutConfirm
    ? (minDartsToFinish(doubleOutConfirm.effectiveScore, true) ?? 1)
    : 1;
  const finishDartOptions = ([1, 2, 3] as const).filter((n) => n >= minFinishDart);

  const anyModalOpen = !!(bullPending || doubleOutConfirm || (game && game.legWinnerId) || leaveModalOpen || historyPopupPlayer !== null || cameraOpen);

  // Index of the card highlighted as "on throw", or null when no one is active
  const activePlayerIndex =
    game && !game.winnerId && !game.legWinnerId && game.legStartPlayerIndex !== null
      ? game.currentPlayerIndex
      : null;

  // "You require ..." when the player coming on throw can finish this visit.
  const onThrowScore =
    game && activePlayerIndex !== null ? game.players[activePlayerIndex].score : null;
  const onThrowDoubleOut = !!game?.matchFormat.doubleOut;

  useEffect(() => {
    // Announce once per turn: the key is set even when nothing is announced, so
    // the same player coming back on throw is a new turn, while StrictMode's
    // double-invoked mount effect is not.
    const turnKey = `${activePlayerIndex}:${onThrowScore}`;
    if (announcedTurnRef.current === turnKey) return;
    announcedTurnRef.current = turnKey;

    if (activePlayerIndex === null || onThrowScore === null) return;
    if (!isFinishRange(onThrowScore, onThrowDoubleOut)) return;

    void caller.require(onThrowScore);
  }, [activePlayerIndex, onThrowScore, onThrowDoubleOut]);

  // Keep the active player's card inside the band between the fixed header and
  // the fixed numpad — with 4+ players it otherwise sits off-screen on its turn.
  useEffect(() => {
    if (activePlayerIndex === null || anyModalOpen || twoPlayer) return;
    const el = playerCardRefs.current[activePlayerIndex];
    if (!el) return;

    const HEADER_HEIGHT = 56; // Header.tsx: fixed bar, h-14
    const MARGIN = 12;
    const topBound = HEADER_HEIGHT + MARGIN;
    const bottomBound = window.innerHeight - (numpadRef.current?.offsetHeight ?? 0) - MARGIN;

    const rect = el.getBoundingClientRect();
    let delta = 0;
    if (rect.bottom > bottomBound) delta = rect.bottom - bottomBound;
    // Align the top instead if the card is above the band, or too tall to fit in it
    if (rect.top - delta < topBound) delta = rect.top - topBound;
    if (delta === 0) return;

    window.scrollBy({ top: delta, behavior: "smooth" });
  }, [activePlayerIndex, anyModalOpen, twoPlayer]);

  useEffect(() => {
    if (gameInProgress) {
      setBackInterceptor(() => setLeaveModalOpen(true));
    } else {
      setBackInterceptor(null);
    }
    return () => setBackInterceptor(null);
  }, [gameInProgress]);

  const setupValidation = validateSetup(playerSlots, bestOfLegs, bestOfSets, t);
  const anySlotFilled = playerSlots.some((s) => s !== null);

  const numpadValue = numpadInput === "" ? null : parseInt(numpadInput, 10);
  const numpadScoreValid = numpadValue !== null && numpadValue >= 0 && numpadValue <= 180;

  useEffect(() => {
    if (!gameInProgress || anyModalOpen) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key >= "0" && e.key <= "9") {
        const d = parseInt(e.key, 10);
        setNumpadInput((prev) => {
          if (prev === "0") return prev;
          const next = prev + String(d);
          return parseInt(next, 10) > 9999 ? prev : next;
        });
      } else if (e.key === "Backspace") {
        setNumpadInput((prev) => prev.slice(0, -1));
      } else if (e.key === "Enter" && numpadScoreValid && numpadValue !== null) {
        handleSubmitScore(numpadValue);
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  // handleSubmitScore closes over game which is captured transitively via gameInProgress
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameInProgress, anyModalOpen, numpadValue, numpadScoreValid]);

  function handleStartGame() {
    if (!setupValidation.valid) return;
    wakeCaller();
    saveLastSetup({ slots: playerSlots, startingScore, bestOfLegs, bestOfSets, doubleIn, doubleOut });
    const legs = parseInt(bestOfLegs, 10);
    const sets = parseInt(bestOfSets, 10);
    const fmt: MatchFormat = { bestOfSets: sets, bestOfLegs: legs, doubleIn, doubleOut };
    setGame({
      startingScore,
      matchFormat: fmt,
      players: playerSlots.filter((s): s is PlayerRef => s !== null).map((slot) => ({
        id: slot.id,
        name: slot.name,
        avatar: slot.avatar,
        score: startingScore,
        history: [],
        legsWon: 0,
        setsWon: 0,
        hasOpenedScoring: !doubleIn,
        completedLegs: [],
      })),
      currentPlayerIndex: 0,
      legStartPlayerIndex: null,
      currentSet: 1,
      currentLeg: 1,
      legWinnerId: null,
      legWinnerWonSet: false,
      winnerId: null,
      inProgress: true,
      lastSnapshot: null,
    });
    setNumpadInput("");
    setDoubleInHit(false);
    setBullOrder([]);
  }

  function handleBullWinner(idx: number) {
    if (!game) return;
    void caller.call("game-on");
    setGame({ ...game, legStartPlayerIndex: idx, currentPlayerIndex: idx });
  }

  function toggleBullOrder(id: string) {
    setBullOrder((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  /**
   * Commits the bull-off order for three or more players by reordering
   * `players` itself — the throw rotation, the cards and the leg rotation all
   * read that array, and at bull time no one has thrown yet, so there is no
   * history to keep in step.
   */
  function handleBullOrderConfirm() {
    if (!game) return;
    const ranked = bullOrder
      .map((id) => game.players.find((p) => p.id === id))
      .filter((p): p is CounterPlayer => !!p);
    // The last player never has to be tapped: whoever is left is last.
    const rest = game.players.filter((p) => !bullOrder.includes(p.id));
    void caller.call("game-on");
    setGame({
      ...game,
      players: [...ranked, ...rest],
      legStartPlayerIndex: 0,
      currentPlayerIndex: 0,
    });
    setBullOrder([]);
  }

  function commitThrow(
    idx: number,
    effectiveScore: number,
    isBust: boolean,
    opensScoring: boolean,
    extras: { noScore?: boolean; doubleHit?: boolean; finishingDart?: 1 | 2 | 3; darts?: string[] } = {},
  ) {
    if (!game) return;
    const player = game.players[idx];
    const prevDarts =
      player.history.length > 0 ? player.history[player.history.length - 1].dartsThrown : 0;
    const dartsThrown = prevDarts + (extras.finishingDart ?? 3);
    const newScore = isBust ? player.score : player.score - effectiveScore;
    const isWin = !isBust && newScore === 0;

    const entry: HistoryEntry = {
      value: effectiveScore,
      bust: isBust,
      noScore: extras.noScore ?? false,
      dartsThrown,
      remainingAfter: newScore,
      doubleAttempted: game.matchFormat.doubleOut && player.score <= 170,
      doubleHit: extras.doubleHit ?? false,
      finishingDart: extras.finishingDart,
      ...(extras.darts ? { darts: extras.darts } : {}),
    };

    const updatedPlayer: CounterPlayer = {
      ...player,
      score: newScore,
      history: [...player.history, entry],
      hasOpenedScoring: player.hasOpenedScoring || opensScoring,
    };

    const snapshot = game;
    let nextGame: CounterGame = {
      ...game,
      players: game.players.map((p, i) => (i === idx ? updatedPlayer : p)),
      currentPlayerIndex: isWin ? idx : (idx + 1) % game.players.length,
      lastSnapshot: snapshot,
    };

    if (isWin) {
      nextGame = applyLegWin(nextGame, idx);
      // A finished match is archived right away — the stats screen has no undo,
      // so this is the last point where the full leg history is in hand.
      if (nextGame.winnerId) {
        void saveMatch(buildStoredMatch(nextGame, Date.now()));
      }
    }

    const win = !isWin
      ? null
      : nextGame.winnerId
        ? "match"
        : nextGame.legWinnerWonSet
          ? "set"
          : "leg";

    void caller.sequence(
      clipsForThrow({
        score: effectiveScore,
        bust: isBust,
        noScore: entry.noScore,
        win,
        dartsThrown,
      }),
    );

    setGame(nextGame);
    setDoubleInHit(false);
    setNumpadInput("");
  }

  function handleSubmitScore(score: number, extras: { noScore?: boolean } = {}) {
    if (!game || game.winnerId || game.legWinnerId) return;
    if (score < 0 || score > 180) return;

    const idx = game.currentPlayerIndex;
    const player = game.players[idx];
    const { matchFormat } = game;

    const notOpened = matchFormat.doubleIn && !player.hasOpenedScoring;
    let effectiveScore = score;
    let opensScoring = false;

    if (notOpened) {
      if (doubleInHit) {
        opensScoring = true;
      } else {
        effectiveScore = 0;
      }
    }

    const newScore = player.score - effectiveScore;
    const isBust = newScore < 0 || (matchFormat.doubleOut && newScore === 1);

    if (!isBust && newScore === 0 && matchFormat.doubleOut) {
      // A 170 finish can only have come off the third dart, so there is nothing
      // to ask; the picker is skipped whenever one answer is the only one.
      if (minDartsToFinish(effectiveScore, true) === 3) {
        commitThrow(idx, effectiveScore, false, opensScoring, {
          doubleHit: true,
          finishingDart: 3,
        });
        return;
      }
      setDoubleOutConfirm({ idx, effectiveScore, opensScoring });
      return;
    }

    commitThrow(idx, effectiveScore, isBust, opensScoring, extras);
  }

  function confirmDoubleOut(dartNumber: 1 | 2 | 3) {
    if (!doubleOutConfirm) return;
    const { idx, effectiveScore, opensScoring } = doubleOutConfirm;
    setDoubleOutConfirm(null);
    commitThrow(idx, effectiveScore, false, opensScoring, { doubleHit: true, finishingDart: dartNumber });
  }

  /**
   * A visit confirmed on the camera screen. evaluateVisit has already applied
   * double in/out and bust rules dart by dart, and on a checkout it knows the
   * finishing dart, so the "which dart?" question never comes up.
   */
  function handleSubmitVisit(result: VisitResult) {
    setCameraOpen(false);
    if (!game || game.winnerId || game.legWinnerId) return;
    commitThrow(game.currentPlayerIndex, result.scored, result.bust, result.opensScoring, {
      doubleHit: result.checkout && game.matchFormat.doubleOut,
      finishingDart: result.checkout ? (Math.min(Math.max(result.dartsUsed, 1), 3) as 1 | 2 | 3) : undefined,
      darts: result.darts.map((d) => d.label),
    });
  }

  function handleNextLeg() {
    if (!game?.legWinnerId) return;
    caller.stop();
    void caller.call("leg-start");
    setGame({
      ...game,
      players: game.players.map((p) => {
        const legEntry: LegHistory = {
          history: p.history,
          setNum: game.currentSet,
          legNum: game.currentLeg,
          won: p.id === game.legWinnerId,
        };
        return {
          ...p,
          score: game.startingScore,
          history: [],
          hasOpenedScoring: !game.matchFormat.doubleIn,
          completedLegs: [...p.completedLegs, legEntry],
        };
      }),
      currentPlayerIndex: ((game.legStartPlayerIndex ?? 0) + 1) % game.players.length,
      legStartPlayerIndex: ((game.legStartPlayerIndex ?? 0) + 1) % game.players.length,
      currentLeg: game.legWinnerWonSet ? 1 : game.currentLeg + 1,
      currentSet: game.legWinnerWonSet ? game.currentSet + 1 : game.currentSet,
      legWinnerId: null,
      legWinnerWonSet: false,
      lastSnapshot: null,
    });
    setNumpadInput("");
    setDoubleInHit(false);
  }

  function handleUndo() {
    if (!game?.lastSnapshot) return;
    caller.stop();
    setGame(game.lastSnapshot);
    setNumpadInput("");
    setDoubleInHit(false);
    setDoubleOutConfirm(null);
  }

  function goToSetup() {
    caller.stop();
    if (game) {
      setPlayerSlots(game.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar })));
      setStartingScore(game.startingScore);
      setBestOfLegs(String(game.matchFormat.bestOfLegs));
      setBestOfSets(String(game.matchFormat.bestOfSets));
      setDoubleIn(game.matchFormat.doubleIn);
      setDoubleOut(game.matchFormat.doubleOut);
    }
    window.localStorage.removeItem(COUNTER_STORAGE_KEY);
    setGame(null);
    setNumpadInput("");
    setDoubleInHit(false);
    setDoubleOutConfirm(null);
    setLeaveModalOpen(false);
    setHistoryPopupPlayer(null);
    setBullOrder([]);
  }

  function handlePlayAgain() {
    if (!game) return;
    wakeCaller();
    setGame({
      ...game,
      players: game.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        score: game.startingScore,
        history: [],
        legsWon: 0,
        setsWon: 0,
        hasOpenedScoring: !game.matchFormat.doubleIn,
        completedLegs: [],
      })),
      currentPlayerIndex: 0,
      legStartPlayerIndex: null,
      currentSet: 1,
      currentLeg: 1,
      legWinnerId: null,
      legWinnerWonSet: false,
      winnerId: null,
      inProgress: true,
      lastSnapshot: null,
    });
    setNumpadInput("");
    setDoubleInHit(false);
    setBullOrder([]);
  }

  function pressDigit(d: number) {
    if (numpadInput === "0") return;
    const newInput = numpadInput + String(d);
    if (parseInt(newInput, 10) > 9999) return;
    setNumpadInput(newInput);
  }

  function pressRest() {
    if (!game) return;
    const remaining = game.players[game.currentPlayerIndex].score;
    const typed = numpadValue ?? 0;
    handleSubmitScore(remaining - typed);
  }

  function pressNoScore() {
    handleSubmitScore(0, { noScore: true });
  }

  // Setup screen
  if (!game) {
    return (
      <>
        <main className="mx-auto max-w-lg px-4 py-4 md:py-5">
          <div className="mb-5">
            <h1 className="text-4xl font-bold tracking-tight">{t("counter.title")}</h1>
          </div>

          <div className="rounded-2xl border border-slate-700 bg-slate-900 p-6">
            <div className="mb-5">
              <label className="mb-2 block text-sm text-slate-300">
                {t("counter.setup.startingScore")}
              </label>
              <div className="flex gap-2">
                {([301, 501] as const).map((score) => (
                  <button
                    key={score}
                    onClick={() => setStartingScore(score)}
                    className={[
                      "flex-1 rounded-xl border px-4 py-3 font-semibold transition",
                      startingScore === score
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-300"
                        : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700",
                    ].join(" ")}
                  >
                    {score}
                  </button>
                ))}
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between">
              <label className="text-sm text-slate-300">{t("counter.setup.players")}</label>
              <button
                onClick={() => setProfileModal("manage")}
                className="text-xs text-cyan-400 transition hover:text-cyan-300"
              >
                {t("profiles.manage")}
              </button>
            </div>

            <div className="mb-5 space-y-2">
              {playerSlots.map((slot, i) => (
                <div key={i} className="flex items-center gap-2">
                  <button
                    onClick={() => setProfileModal(i)}
                    className={[
                      "flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition",
                      slot
                        ? "border-slate-700 bg-slate-950 hover:border-cyan-500/50"
                        : "border-dashed border-slate-600 bg-transparent hover:border-slate-500",
                    ].join(" ")}
                  >
                    {slot ? (
                      <>
                        <PlayerAvatar
                          name={slot.name}
                          id={slot.id}
                          avatar={slot.avatar}
                          sizeClass="h-9 w-9"
                          textClass="text-sm"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{slot.name}</span>
                      </>
                    ) : (
                      <>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-slate-600 text-slate-500">
                          +
                        </span>
                        <span className="min-w-0 flex-1 truncate text-slate-500">
                          {t("counter.setup.pickProfile", { n: i + 1 })}
                        </span>
                      </>
                    )}
                  </button>
                  {i >= 2 && (
                    <button
                      onClick={() => setPlayerSlots((prev) => prev.filter((_, j) => j !== i))}
                      aria-label={t("counter.setup.removePlayer")}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-400 transition hover:bg-slate-700 hover:text-white"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>

            {playerSlots.length < 6 && (
              <button
                onClick={() => setPlayerSlots((prev) => [...prev, null])}
                className="mb-5 w-full rounded-xl border border-dashed border-slate-600 px-4 py-3 text-sm text-slate-400 transition hover:border-slate-500 hover:text-slate-300"
              >
                + {t("counter.setup.addPlayer")}
              </button>
            )}

            <div className="mb-5 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-2 block text-sm text-slate-300">
                  {t("counter.setup.bestOfLegs")}
                </label>
                <input
                  type="number"
                  min="1"
                  value={bestOfLegs}
                  onChange={(e) => setBestOfLegs(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none transition focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="mb-2 block text-sm text-slate-300">
                  {t("counter.setup.bestOfSets")}
                </label>
                <input
                  type="number"
                  min="1"
                  value={bestOfSets}
                  onChange={(e) => setBestOfSets(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 outline-none transition focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="mb-5 space-y-3 rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-300">{t("counter.setup.doubleIn")}</span>
                <button
                  type="button"
                  onClick={() => setDoubleIn((v) => !v)}
                  className={[
                    "relative flex h-6 w-11 items-center rounded-full transition-colors",
                    doubleIn ? "bg-cyan-500" : "bg-slate-600",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "absolute h-4 w-4 rounded-full bg-white transition-transform",
                      doubleIn ? "translate-x-6" : "translate-x-1",
                    ].join(" ")}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-300">{t("counter.setup.doubleOut")}</span>
                <button
                  type="button"
                  onClick={() => setDoubleOut((v) => !v)}
                  className={[
                    "relative flex h-6 w-11 items-center rounded-full transition-colors",
                    doubleOut ? "bg-cyan-500" : "bg-slate-600",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "absolute h-4 w-4 rounded-full bg-white transition-transform",
                      doubleOut ? "translate-x-6" : "translate-x-1",
                    ].join(" ")}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-300">{t("counter.setup.caller")}</span>
                <button
                  type="button"
                  onClick={() => setCallerMuted((v) => !v)}
                  aria-label={t("counter.setup.caller")}
                  className={[
                    "relative flex h-6 w-11 items-center rounded-full transition-colors",
                    !callerMuted ? "bg-cyan-500" : "bg-slate-600",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "absolute h-4 w-4 rounded-full bg-white transition-transform",
                      !callerMuted ? "translate-x-6" : "translate-x-1",
                    ].join(" ")}
                  />
                </button>
              </div>
            </div>

            {anySlotFilled && setupValidation.error && (
              <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
                {setupValidation.error}
              </div>
            )}

            <button
              onClick={handleStartGame}
              disabled={!setupValidation.valid}
              className={[
                "w-full rounded-xl px-4 py-3 font-semibold transition",
                setupValidation.valid
                  ? "bg-cyan-400 text-slate-950 hover:opacity-90"
                  : "cursor-not-allowed bg-slate-700 text-slate-400",
              ].join(" ")}
            >
              {t("counter.setup.startGame")}
            </button>
          </div>

          <button
            onClick={() => {
              window.location.hash = "/dartcounter/history";
            }}
            className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium text-slate-300 transition hover:bg-slate-800"
          >
            {t("counter.archive.open")}
          </button>
        </main>

        {profileModal !== null && (
          <ProfileModal
            onSelect={
              profileModal === "manage"
                ? undefined
                : (profile) => {
                    setPlayerSlots((prev) =>
                      prev.map((s, j) =>
                        j === profileModal
                          ? { id: profile.id, name: profile.name, avatar: profile.avatar }
                          : s,
                      ),
                    );
                    setProfileModal(null);
                  }
            }
            disabledIds={
              profileModal === "manage"
                ? []
                : playerSlots
                    .filter((s, j): s is PlayerRef => s !== null && j !== profileModal)
                    .map((s) => s.id)
            }
            onClose={() => setProfileModal(null)}
          />
        )}

        {showResumeModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
              <h2 className="text-2xl font-bold">{t("counter.resume.title")}</h2>
              <p className="mt-2 text-sm text-slate-400">{t("counter.resume.description")}</p>
              <div className="mt-6 grid gap-3">
                <button
                  onClick={() => {
                    wakeCaller();
                    if (savedGame) setGame(savedGame);
                    setShowResumeModal(false);
                  }}
                  className="rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
                >
                  {t("counter.resume.continue")}
                </button>
                <button
                  onClick={() => {
                    window.localStorage.removeItem(COUNTER_STORAGE_KEY);
                    setShowResumeModal(false);
                  }}
                  className="rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
                >
                  {t("counter.resume.newGame")}
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // Stats screen (match over)
  if (game.winnerId) {
    return <DartCounterStats game={game} onPlayAgain={handlePlayAgain} onNewGame={goToSetup} />;
  }

  // Game screen
  const canUndo = !!game.lastSnapshot;
  const { matchFormat } = game;
  const showSets = matchFormat.bestOfSets > 1;
  const showLegs = matchFormat.bestOfLegs > 1;
  const hasMatchFormat = showSets || showLegs;
  const currentPlayer = game.players[game.currentPlayerIndex];
  const restValue = numpadValue !== null ? currentPlayer.score - numpadValue : null;

  return (
    <>
      <div className={anyModalOpen ? "pointer-events-none select-none blur-sm" : ""}>
        <main
          className={
            twoPlayer
              ? "mx-auto flex max-w-3xl flex-col px-4 py-4 md:py-5"
              : "mx-auto max-w-xl px-4 py-4 pb-96 md:py-5 md:pb-96"
          }
          style={
            twoPlayer
              ? { height: "calc(100dvh - 3.5rem)", paddingBottom: numpadHeight + 12 }
              : undefined
          }
        >
          <div
            className={[
              "relative w-full text-center",
              twoPlayer ? "mb-3 shrink-0" : "mb-5",
            ].join(" ")}
          >
            <h1 className="text-4xl font-bold tracking-tight">{t("counter.title")}</h1>
            <button
              onClick={() => setCallerMuted((v) => !v)}
              aria-label={t("counter.setup.caller")}
              aria-pressed={!callerMuted}
              className={[
                "absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition",
                callerMuted
                  ? "border-slate-700 bg-slate-900 text-slate-500 hover:bg-slate-800"
                  : "border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20",
              ].join(" ")}
            >
              {callerMuted ? "🔇" : "🔊"}
            </button>
            {hasMatchFormat && (
              <div className="mt-1 text-sm text-slate-400">
                {showSets && t("counter.game.set", { n: game.currentSet })}
                {showSets && showLegs && " · "}
                {showLegs && t("counter.game.leg", { n: game.currentLeg })}
              </div>
            )}
          </div>

          <div className={twoPlayer ? "grid min-h-0 flex-1 grid-cols-2 gap-3" : "space-y-3"}>
            {game.players.map((player, i) => {
              const isActive = i === game.currentPlayerIndex && !game.legWinnerId;
              const lastEntry = player.history[player.history.length - 1];

              const legsSets =
                showLegs || showSets
                  ? [showLegs && `${player.legsWon}L`, showSets && `${player.setsWon}S`]
                      .filter(Boolean)
                      .join(" ")
                  : null;

              const legVisits = player.history.length;
              const legAvg =
                legVisits > 0
                  ? (game.startingScore - player.score) / legVisits
                  : 0;

              const allVisits =
                player.completedLegs.reduce((n, l) => n + l.history.length, 0) + legVisits;
              const allScored =
                player.completedLegs.reduce((sum, leg) => {
                  const last = leg.history[leg.history.length - 1];
                  return sum + (last ? game.startingScore - last.remainingAfter : 0);
                }, 0) +
                (game.startingScore - player.score);
              const overallAvg = allVisits > 0 ? allScored / allVisits : 0;

              const dAttempted = player.history.filter((e) => e.doubleAttempted).length;
              const dHit = player.history.filter((e) => e.doubleHit).length;
              const dPercent = dAttempted > 0 ? Math.round((dHit / dAttempted) * 100) : 0;

              const stats = (
                <>
                  <span>
                    Avg: {legAvg > 0 ? legAvg.toFixed(1) : "—"} /{" "}
                    {overallAvg > 0 ? overallAvg.toFixed(1) : "—"}
                  </span>
                  {matchFormat.doubleOut && <span>D%: {dAttempted > 0 ? `${dPercent}%` : "—"}</span>}
                  <span>Darts: {legVisits * 3}</span>
                </>
              );

              const recentHistory = player.history.slice(-3);
              const notOpened = matchFormat.doubleIn && !player.hasOpenedScoring;

              // Suggested way out, for the player on throw only — and not while
              // they still have to double in, since no route starts there.
              const finishRoute =
                isActive && !notOpened ? checkoutRoute(player.score, matchFormat.doubleOut) : null;
              const finishHint = finishRoute && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                    {t("counter.game.checkout")}
                  </span>
                  {finishRoute.map((dart, k) => (
                    <span
                      key={k}
                      className="rounded-md bg-cyan-500/10 px-1.5 py-0.5 text-xs font-semibold text-cyan-300"
                    >
                      {dart}
                    </span>
                  ))}
                </div>
              );

              // Head-to-head: both players keep a full card, the active one lit up
              if (twoPlayer) {
                return (
                  <div
                    key={player.id}
                    ref={(el) => {
                      playerCardRefs.current[i] = el;
                    }}
                    onClick={() => setHistoryPopupPlayer(i)}
                    className={[
                      "flex h-full min-h-0 cursor-pointer flex-col overflow-hidden rounded-2xl border p-3 transition",
                      isActive
                        ? "border-cyan-500/60 bg-cyan-500/5"
                        : "border-slate-800 bg-slate-900/60",
                    ].join(" ")}
                  >
                    <div className="flex shrink-0 items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <PlayerAvatar
                          name={player.name}
                          id={player.id}
                          avatar={player.avatar}
                          sizeClass="h-7 w-7"
                          textClass="text-[10px]"
                          className={isActive ? "ring-2 ring-cyan-400/70" : ""}
                        />
                        <span
                          className={[
                            "truncate text-sm font-semibold",
                            isActive ? "text-cyan-300" : "text-slate-400",
                          ].join(" ")}
                        >
                          {player.name}
                        </span>
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {matchFormat.doubleIn && player.hasOpenedScoring && (
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-400">
                            DI ✓
                          </span>
                        )}
                        {legsSets && <span className="text-xs text-slate-500">{legsSets}</span>}
                      </div>
                    </div>

                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
                      <div
                        className={[
                          "text-5xl font-black leading-none sm:text-6xl",
                          isActive ? "text-white" : "text-slate-300",
                        ].join(" ")}
                      >
                        {player.score}
                      </div>
                      {lastEntry?.bust && (
                        <span className="mt-2 rounded-lg bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-400">
                          {t("counter.game.bust")}
                        </span>
                      )}
                      {finishHint && (
                        <div className="mt-2 flex w-full justify-center">{finishHint}</div>
                      )}
                    </div>

                    {recentHistory.length > 0 && (
                      <div className="flex shrink-0 justify-center gap-3 border-t border-slate-800/80 pt-2">
                        {recentHistory.map((entry, j) => (
                          <span
                            key={j}
                            className={
                              entry.bust ? "text-sm text-amber-400" : "text-sm text-slate-400"
                            }
                          >
                            {entry.bust ? t("counter.game.bust") : entry.value}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-2 flex shrink-0 flex-wrap justify-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500">
                      {stats}
                    </div>

                    {isActive && notOpened && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2 flex shrink-0 items-center justify-between gap-2 rounded-lg bg-slate-800 px-2 py-1.5"
                      >
                        <span className="text-[11px] text-slate-400">
                          {t("counter.game.doubleInRequired")}
                        </span>
                        <button
                          onClick={() => setDoubleInHit((v) => !v)}
                          className={[
                            "shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium transition",
                            doubleInHit
                              ? "bg-cyan-500/20 text-cyan-300"
                              : "bg-slate-700 text-slate-400 hover:bg-slate-600",
                          ].join(" ")}
                        >
                          {t("counter.game.doubledIn")}
                          {doubleInHit ? " ✓" : ""}
                        </button>
                      </div>
                    )}
                  </div>
                );
              }

              // Waiting players collapse to a single row so the active card stands out
              if (!isActive) {
                return (
                  <div
                    key={player.id}
                    ref={(el) => {
                      playerCardRefs.current[i] = el;
                    }}
                    onClick={() => setHistoryPopupPlayer(i)}
                    className="flex cursor-pointer items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 transition"
                  >
                    <PlayerAvatar
                      name={player.name}
                      id={player.id}
                      avatar={player.avatar}
                      sizeClass="h-9 w-9"
                      className="opacity-70"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-400">
                          {player.name}
                        </span>
                        {legsSets && <span className="text-xs text-slate-600">{legsSets}</span>}
                        {matchFormat.doubleIn && player.hasOpenedScoring && (
                          <span className="rounded bg-cyan-500/10 px-1.5 py-0.5 text-xs text-cyan-500/80">
                            DI ✓
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs text-slate-600">
                        {stats}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {lastEntry &&
                        (lastEntry.bust ? (
                          <span className="rounded-lg bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-400">
                            {t("counter.game.bust")}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-600">{lastEntry.value}</span>
                        ))}
                      <span className="text-2xl font-bold text-slate-300">{player.score}</span>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={player.id}
                  ref={(el) => {
                    playerCardRefs.current[i] = el;
                  }}
                  onClick={() => setHistoryPopupPlayer(i)}
                  className="cursor-pointer rounded-2xl border border-cyan-500/60 bg-cyan-500/5 p-4 transition"
                >
                  <div className="flex items-start justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <PlayerAvatar
                          name={player.name}
                          id={player.id}
                          avatar={player.avatar}
                          sizeClass="h-8 w-8"
                          className="ring-2 ring-cyan-400/70"
                        />
                        <span className="truncate text-sm font-semibold text-cyan-300">
                          {player.name}
                        </span>
                        {legsSets && <span className="text-xs text-slate-500">{legsSets}</span>}
                        {matchFormat.doubleIn && player.hasOpenedScoring && (
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-xs text-cyan-400">
                            DI ✓
                          </span>
                        )}
                      </div>
                      <div className="text-5xl font-black text-white">{player.score}</div>
                      <div className="mt-1 flex gap-3 text-xs text-slate-500">{stats}</div>
                      {recentHistory.length > 0 && (
                        <div className="mt-1 flex gap-3">
                          {recentHistory.map((entry, j) => (
                            <span
                              key={j}
                              className={
                                entry.bust ? "text-sm text-amber-400" : "text-sm text-slate-400"
                              }
                            >
                              {entry.bust ? t("counter.game.bust") : entry.value}
                            </span>
                          ))}
                        </div>
                      )}
                      {finishHint && <div className="mt-2">{finishHint}</div>}
                    </div>
                  </div>

                  {notOpened && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-3 flex items-center justify-between rounded-lg bg-slate-800 px-3 py-2"
                    >
                      <span className="text-xs text-slate-400">
                        {t("counter.game.doubleInRequired")}
                      </span>
                      <button
                        onClick={() => setDoubleInHit((v) => !v)}
                        className={[
                          "rounded-lg px-3 py-1 text-xs font-medium transition",
                          doubleInHit
                            ? "bg-cyan-500/20 text-cyan-300"
                            : "bg-slate-700 text-slate-400 hover:bg-slate-600",
                        ].join(" ")}
                      >
                        {t("counter.game.doubledIn")}
                        {doubleInHit ? " ✓" : ""}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </main>
      </div>

      {/* Fixed-bottom numpad */}
      {!anyModalOpen && (
        <div
          ref={attachNumpad}
          className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-700 bg-slate-900"
        >
          <div className="mx-auto max-w-xl px-3 py-3">
            <div className="grid grid-cols-5 gap-2">
              <button
                onClick={handleUndo}
                disabled={!canUndo}
                className={[
                  "h-14 rounded-xl px-2 text-base font-medium transition",
                  canUndo
                    ? "bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30"
                    : "bg-slate-800 text-slate-600",
                ].join(" ")}
              >
                {t("counter.game.undo")}
              </button>
              <button
                onClick={() => numpadScoreValid && handleSubmitScore(numpadValue!)}
                className={[
                  "col-span-3 h-14 rounded-xl text-3xl font-black tracking-wide transition",
                  numpadScoreValid
                    ? "bg-cyan-400 text-slate-950 hover:opacity-90"
                    : "bg-slate-800 text-slate-400",
                ].join(" ")}
              >
                {numpadInput === "" ? "–" : numpadInput}
              </button>
              <button
                onClick={pressRest}
                disabled={restValue === null || restValue < 0 || restValue > 180}
                className={[
                  "h-14 rounded-xl text-base font-medium transition",
                  restValue !== null && restValue >= 0 && restValue <= 180
                    ? "bg-slate-700 text-slate-200 hover:bg-slate-600"
                    : "bg-slate-800 text-slate-600",
                ].join(" ")}
              >
                {t("counter.game.rest")}
              </button>

              <button
                onClick={() => handleSubmitScore(26)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                26
              </button>
              {[1, 2, 3].map((d) => (
                <button
                  key={d}
                  onClick={() => pressDigit(d)}
                  className="h-16 rounded-xl bg-slate-700 text-2xl font-semibold text-white transition hover:bg-slate-600"
                >
                  {d}
                </button>
              ))}
              <button
                onClick={() => handleSubmitScore(60)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                60
              </button>

              <button
                onClick={() => handleSubmitScore(41)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                41
              </button>
              {[4, 5, 6].map((d) => (
                <button
                  key={d}
                  onClick={() => pressDigit(d)}
                  className="h-16 rounded-xl bg-slate-700 text-2xl font-semibold text-white transition hover:bg-slate-600"
                >
                  {d}
                </button>
              ))}
              <button
                onClick={() => handleSubmitScore(85)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                85
              </button>

              <button
                onClick={() => handleSubmitScore(45)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                45
              </button>
              {[7, 8, 9].map((d) => (
                <button
                  key={d}
                  onClick={() => pressDigit(d)}
                  className="h-16 rounded-xl bg-slate-700 text-2xl font-semibold text-white transition hover:bg-slate-600"
                >
                  {d}
                </button>
              ))}
              <button
                onClick={() => handleSubmitScore(100)}
                className="h-16 rounded-xl border border-amber-500/40 bg-amber-500/10 text-base font-semibold text-amber-200 transition hover:bg-amber-500/20"
              >
                100
              </button>

              <button
                onClick={() => setNumpadInput("")}
                className="h-16 rounded-xl border border-rose-500/40 bg-rose-500/10 text-base font-semibold text-rose-300 transition hover:bg-rose-500/20"
              >
                {t("counter.game.clear")}
              </button>
              <button
                onClick={() => setCameraOpen(true)}
                aria-label={t("autoscore.visit.title")}
                title={t("autoscore.visit.title")}
                className="h-16 rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-2xl transition hover:bg-cyan-500/20"
              >
                📷
              </button>
              <button
                onClick={() => pressDigit(0)}
                className="h-16 rounded-xl bg-slate-700 text-2xl font-semibold text-white transition hover:bg-slate-600"
              >
                0
              </button>
              <button
                onClick={numpadInput === "" ? pressNoScore : () => numpadScoreValid && handleSubmitScore(numpadValue!)}
                className={[
                  "col-span-2 h-16 rounded-xl text-base font-semibold transition",
                  numpadInput === ""
                    ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                    : numpadScoreValid
                      ? "bg-cyan-400 text-slate-950 hover:opacity-90"
                      : "bg-slate-800 text-slate-600",
                ].join(" ")}
              >
                {numpadInput === "" ? t("counter.game.noScore") : t("counter.game.submit")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Camera screen: score the visit from a photo, then confirm. */}
      {cameraOpen && game && (
        <CameraVisitModal
          playerName={game.players[game.currentPlayerIndex].name}
          remaining={game.players[game.currentPlayerIndex].score}
          rules={game.matchFormat}
          hasOpened={game.players[game.currentPlayerIndex].hasOpenedScoring}
          onSubmit={handleSubmitVisit}
          onClose={() => setCameraOpen(false)}
        />
      )}

      {/* Bull-off popup — one tap picks the winner head-to-head, a tapped
          ranking sets the whole throw order for three or more players */}
      {bullPending && game && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 py-4">
          <div className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <h2 className="text-xl font-bold">
              {twoPlayer ? t("counter.bull.title") : t("counter.bull.orderTitle")}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {twoPlayer ? t("counter.bull.description") : t("counter.bull.orderDescription")}
            </p>
            <div className="mt-5 grid gap-3">
              {game.players.map((p, i) => {
                if (twoPlayer) {
                  return (
                    <button
                      key={p.id}
                      onClick={() => handleBullWinner(i)}
                      className="flex items-center gap-3 rounded-xl border border-slate-600 bg-slate-800 px-4 py-3 text-left font-medium text-white transition hover:border-cyan-500/60 hover:bg-cyan-500/10 hover:text-cyan-300"
                    >
                      <PlayerAvatar name={p.name} id={p.id} avatar={p.avatar} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </button>
                  );
                }

                const rank = bullOrder.indexOf(p.id);
                // Whoever is left over once everyone else is placed is last by
                // elimination, so their place is shown without being tapped.
                const impliedLast = rank === -1 && bullOrder.length === game.players.length - 1;
                const placed = rank >= 0;
                return (
                  <button
                    key={p.id}
                    onClick={() => toggleBullOrder(p.id)}
                    className={[
                      "flex items-center gap-3 rounded-xl border px-4 py-3 text-left font-medium transition",
                      placed
                        ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-300"
                        : "border-slate-600 bg-slate-800 text-white hover:border-cyan-500/60 hover:bg-cyan-500/10 hover:text-cyan-300",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                        placed
                          ? "bg-cyan-500 text-slate-950"
                          : impliedLast
                            ? "bg-slate-700 text-slate-300"
                            : "bg-slate-800 text-slate-600 ring-1 ring-slate-700",
                      ].join(" ")}
                    >
                      {placed ? rank + 1 : impliedLast ? game.players.length : "·"}
                    </span>
                    <PlayerAvatar name={p.name} id={p.id} avatar={p.avatar} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
            {!twoPlayer && (
              <>
                <div className="mt-4 min-h-5 text-center text-sm text-slate-400">
                  {bullOrder.length > 0 &&
                    [
                      ...bullOrder.map((id) => game.players.find((p) => p.id === id)?.name ?? ""),
                      ...(bullOrder.length === game.players.length - 1
                        ? game.players.filter((p) => !bullOrder.includes(p.id)).map((p) => p.name)
                        : []),
                    ].join(" → ")}
                </div>
                <div className="mt-3 flex gap-3">
                  <button
                    onClick={() => setBullOrder([])}
                    disabled={bullOrder.length === 0}
                    className={[
                      "rounded-xl px-4 py-3 text-sm font-medium transition",
                      bullOrder.length === 0
                        ? "bg-slate-800 text-slate-600"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700",
                    ].join(" ")}
                  >
                    {t("counter.bull.clearOrder")}
                  </button>
                  <button
                    onClick={handleBullOrderConfirm}
                    disabled={bullOrder.length < game.players.length - 1}
                    className={[
                      "flex-1 rounded-xl px-4 py-3 font-semibold transition",
                      bullOrder.length < game.players.length - 1
                        ? "bg-slate-800 text-slate-600"
                        : "bg-cyan-500 text-slate-950 hover:bg-cyan-400",
                    ].join(" ")}
                  >
                    {t("counter.setup.startGame")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Score history popup */}
      {historyPopupPlayer !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 py-4"
          onClick={() => setHistoryPopupPlayer(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const p = game.players[historyPopupPlayer];
              const entries = [...p.history].reverse();
              return (
                <>
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-semibold text-slate-200">
                      {t("counter.history.title", { name: p.name })}
                    </h3>
                    <button
                      onClick={() => setHistoryPopupPlayer(null)}
                      className="text-slate-400 hover:text-white"
                    >
                      ✕
                    </button>
                  </div>
                  {entries.length === 0 ? (
                    <p className="text-sm text-slate-500">{t("counter.history.empty")}</p>
                  ) : (
                    <div className="space-y-1 max-h-64 overflow-y-auto">
                      {entries.map((e, j) => (
                        <div
                          key={j}
                          className="flex items-center justify-between rounded-lg px-3 py-1.5 text-sm"
                        >
                          <span className={e.bust ? "text-amber-400" : "text-slate-200"}>
                            {e.bust
                              ? `${t("counter.game.bust")} (${e.value})`
                              : e.noScore
                                ? t("counter.game.noScore")
                                : e.value}
                          </span>
                          <span className="text-xs text-slate-500">{e.dartsThrown} darts</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Leg/Set winner overlay */}
      {game.legWinnerId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-500/40 bg-slate-900 p-8 text-center shadow-2xl">
            <div className="text-4xl font-black text-cyan-300">
              {game.legWinnerWonSet
                ? t("counter.game.setWin", { name: playerName(game, game.legWinnerId) })
                : t("counter.game.legWin", { name: playerName(game, game.legWinnerId) })}
            </div>
            {canUndo && (
              <button
                onClick={handleUndo}
                className="mt-4 text-sm text-slate-400 underline transition hover:text-slate-200"
              >
                {t("counter.game.undo")}
              </button>
            )}
            <div className="mt-6">
              <button
                onClick={handleNextLeg}
                className="w-full rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
              >
                {game.legWinnerWonSet ? t("counter.game.nextSet") : t("counter.game.nextLeg")}
              </button>
            </div>
          </div>
        </div>
      )}

      {doubleOutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <h2 className="text-xl font-bold">{t("counter.game.finishDartTitle")}</h2>
            <p className="mt-1 text-sm text-slate-400">{t("counter.game.finishDartDescription")}</p>
            {/* 110 cannot be a one-darter, so only the darts it could have been. */}
            <div
              className={[
                "mt-5 grid gap-3",
                finishDartOptions.length === 2 ? "grid-cols-2" : "grid-cols-3",
              ].join(" ")}
            >
              {finishDartOptions.map((n) => (
                <button
                  key={n}
                  onClick={() => confirmDoubleOut(n)}
                  className="rounded-xl bg-emerald-500/20 py-3 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/30"
                >
                  {t(`counter.game.dart${n}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {leaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <h2 className="text-2xl font-bold">{t("counter.leave.title")}</h2>
            <p className="mt-2 text-sm text-slate-400">{t("counter.leave.description")}</p>
            <div className="mt-6 grid gap-3">
              <button
                onClick={() => {
                  window.localStorage.setItem(COUNTER_STORAGE_KEY, JSON.stringify(game));
                  window.location.hash = "/";
                }}
                className="rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
              >
                {t("counter.leave.save")}
              </button>
              <button
                onClick={() => {
                  window.localStorage.removeItem(COUNTER_STORAGE_KEY);
                  window.location.hash = "/";
                }}
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 font-medium text-rose-200 transition hover:bg-rose-500/20"
              >
                {t("counter.leave.stop")}
              </button>
              <button
                onClick={() => setLeaveModalOpen(false)}
                className="rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
              >
                {t("actions.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
