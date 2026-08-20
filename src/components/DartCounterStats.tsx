import { useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import StatsTable from "./StatsTable";
import {
  CounterGame,
  CounterPlayer,
  LegHistory,
  PlayerStats,
  computePlayerStats,
  getPlayerLegs,
  playerName,
} from "../utils/dartCounterTypes";

interface DartCounterStatsProps {
  game: CounterGame;
  onPlayAgain: () => void;
  onNewGame: () => void;
}

function getAllLegTabs(game: CounterGame): { setNum: number; legNum: number; key: string }[] {
  const seen = new Set<string>();
  const legs: { setNum: number; legNum: number; key: string }[] = [];

  for (const player of game.players) {
    for (const leg of player.completedLegs) {
      const key = `${leg.setNum}-${leg.legNum}`;
      if (!seen.has(key)) {
        seen.add(key);
        legs.push({ setNum: leg.setNum, legNum: leg.legNum, key });
      }
    }
  }

  const finalKey = `${game.currentSet}-${game.currentLeg}`;
  if (!seen.has(finalKey)) {
    legs.push({ setNum: game.currentSet, legNum: game.currentLeg, key: finalKey });
  }

  return legs.sort((a, b) => (a.setNum !== b.setNum ? a.setNum - b.setNum : a.legNum - b.legNum));
}

function getLegsForTab(
  player: CounterPlayer,
  game: CounterGame,
  tabKey: string | null,
): LegHistory[] {
  const allLegs = getPlayerLegs(player, game);
  if (!tabKey) return allLegs;
  const [s, l] = tabKey.split("-").map(Number);
  return allLegs.filter((leg) => leg.setNum === s && leg.legNum === l);
}

export default function DartCounterStats({ game, onPlayAgain, onNewGame }: DartCounterStatsProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<string>("game");

  const allLegTabs = getAllLegTabs(game);
  const showSets = game.matchFormat.bestOfSets > 1;
  const winnerIdx = game.players.findIndex((p) => p.id === game.winnerId);

  const tabLegKey = activeTab === "game" ? null : activeTab;
  const statsPerPlayer: PlayerStats[] = game.players.map((p) =>
    computePlayerStats(getLegsForTab(p, game, tabLegKey), game.startingScore),
  );

  function tabLabel(leg: { setNum: number; legNum: number }): string {
    if (showSets) {
      return `${t("counter.stats.set", { n: leg.setNum })} ${t("counter.stats.leg", { n: leg.legNum })}`;
    }
    return t("counter.stats.leg", { n: leg.legNum });
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-4 md:py-5">
      <div className="mb-4 text-center">
        <h1 className="text-4xl font-bold tracking-tight">{t("counter.stats.title")}</h1>
        {game.winnerId && (
          <p className="mt-1 text-sm text-emerald-400">
            {t("counter.win.title", { name: playerName(game, game.winnerId) })}
          </p>
        )}
      </div>

      {/* Tabs */}
      {/* px/py so the active tab's ring is not clipped by the scroll container */}
      <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 py-1">
        <button
          onClick={() => setActiveTab("game")}
          className={[
            "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition",
            activeTab === "game"
              ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
              : "bg-slate-800 text-slate-400 hover:bg-slate-700",
          ].join(" ")}
        >
          {t("counter.stats.game")}
        </button>
        {allLegTabs.map((leg) => (
          <button
            key={leg.key}
            onClick={() => setActiveTab(leg.key)}
            className={[
              "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition",
              activeTab === leg.key
                ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700",
            ].join(" ")}
          >
            {tabLabel(leg)}
          </button>
        ))}
      </div>

      <StatsTable
        columns={game.players.map((p, i) => ({
          label: p.name,
          playerId: p.id,
          avatar: p.avatar,
          winner: i === winnerIdx,
        }))}
        stats={statsPerPlayer}
        showDoubleRows={game.matchFormat.doubleOut}
      />

      <div className="mt-6 grid gap-3">
        <button
          onClick={onPlayAgain}
          className="rounded-xl bg-emerald-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
        >
          {t("counter.win.playAgain")}
        </button>
        <button
          onClick={onNewGame}
          className="rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
        >
          {t("counter.win.newGame")}
        </button>
        <button
          onClick={() => {
            window.location.hash = "/dartcounter/history";
          }}
          className="rounded-xl border border-slate-700 px-4 py-3 text-sm font-medium text-slate-300 transition hover:bg-slate-800"
        >
          {t("counter.archive.open")}
        </button>
      </div>
    </main>
  );
}
