import { useTranslation } from "../hooks/useTranslation";
import { type Game } from "../utils/gameLogic";
import PlayerAvatar from "./PlayerAvatar";

interface MatchScoreboardProps {
  game: Game;
}

export default function MatchScoreboard({ game }: MatchScoreboardProps) {
  const { t } = useTranslation();

  return (
    <div className="mb-4 rounded-2xl border border-slate-700 bg-slate-900 px-5 py-4 text-center">
      <div className="text-sm uppercase tracking-wide text-slate-400">
        {game.bestOf === 0
          ? t("match.infiniteMatch")
          : t("match.bestOf", { count: game.bestOf })}
      </div>
      <div className="mt-2 flex items-center justify-center gap-3 text-lg font-semibold text-white">
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2">
          <span className="truncate">{game.players.X.name}</span>
          <PlayerAvatar
            name={game.players.X.name}
            id={game.players.X.id}
            avatar={game.players.X.avatar}
            className="ring-2 ring-cyan-400/60"
          />
        </span>
        <span className="shrink-0 tabular-nums">
          {game.matchWins.X} - {game.matchWins.O}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <PlayerAvatar
            name={game.players.O.name}
            id={game.players.O.id}
            avatar={game.players.O.avatar}
            className="ring-2 ring-pink-400/60"
          />
          <span className="truncate">{game.players.O.name}</span>
        </span>
      </div>
      <div className="mt-1 text-sm text-slate-400">
        {game.winsNeeded === null
          ? t("match.infiniteDescription")
          : t("match.firstToWins", {
              count: game.winsNeeded,
              suffix: game.winsNeeded === 1 ? "" : t("match.roundsSuffix"),
            })}
      </div>
    </div>
  );
}
