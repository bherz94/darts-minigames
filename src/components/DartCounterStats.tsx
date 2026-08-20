import { useTranslation } from "../hooks/useTranslation";
import MatchStatsTabs from "./MatchStatsTabs";
import { CounterGame, getPlayerLegs, playerName } from "../utils/dartCounterTypes";

interface DartCounterStatsProps {
  game: CounterGame;
  onPlayAgain: () => void;
  onNewGame: () => void;
}

export default function DartCounterStats({ game, onPlayAgain, onNewGame }: DartCounterStatsProps) {
  const { t } = useTranslation();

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

      <MatchStatsTabs
        players={game.players.map((p) => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          winner: p.id === game.winnerId,
          legs: getPlayerLegs(p, game),
        }))}
        startingScore={game.startingScore}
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
