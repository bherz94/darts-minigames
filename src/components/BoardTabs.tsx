import { type PlayerSymbol } from "../utils/gameLogic";
import { type PlayerRef } from "../utils/profiles";
import PlayerAvatar from "./PlayerAvatar";

interface BoardTabsProps {
  players: { X: PlayerRef; O: PlayerRef };
  activeBoard: PlayerSymbol;
  onChange: (board: PlayerSymbol) => void;
}

export default function BoardTabs({ players, activeBoard, onChange }: BoardTabsProps) {
  return (
    <div className="mb-5 flex rounded-2xl border border-slate-700 bg-slate-900 p-1">
      {(["X", "O"] as const).map((symbol) => {
        const player = players[symbol];
        const active = activeBoard === symbol;
        return (
          <button
            key={symbol}
            onClick={() => onChange(symbol)}
            className={[
              "flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition",
              active
                ? symbol === "X"
                  ? "bg-cyan-400 text-slate-950"
                  : "bg-pink-400 text-slate-950"
                : symbol === "X"
                  ? "text-cyan-300 hover:bg-slate-800"
                  : "text-pink-300 hover:bg-slate-800",
            ].join(" ")}
          >
            <PlayerAvatar
              name={player.name}
              id={player.id}
              avatar={player.avatar}
              sizeClass="h-7 w-7"
              textClass="text-[10px]"
            />
            <span className="truncate">{player.name}</span>
          </button>
        );
      })}
    </div>
  );
}
