import { useTranslation } from "../hooks/useTranslation";
import { type Claim, type PlayerSymbol } from "../utils/gameLogic";
import { type PlayerRef } from "../utils/profiles";
import PlayerAvatar from "./PlayerAvatar";

interface ClaimModalProps {
  number: number;
  currentClaim: Claim;
  players: { X: PlayerRef; O: PlayerRef };
  onClaim: (symbol: PlayerSymbol) => void;
  onUnclaim: () => void;
  onClose: () => void;
}

export default function ClaimModal({
  number,
  currentClaim,
  players,
  onClaim,
  onUnclaim,
  onClose,
}: ClaimModalProps) {
  const { t } = useTranslation();

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/70 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <h2 className="text-2xl font-bold">
          {t("claim.numberTitle", { number })}
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          {!currentClaim
            ? t("claim.selectWhoCheckedOut")
            : t("claim.currentlyClaimedBy", {
                name: currentClaim === "X" ? players.X.name : players.O.name,
              })}
        </p>
        <div className="mt-6 grid gap-3">
          {(["X", "O"] as const).map((symbol) => {
            const player = players[symbol];
            const claimed = currentClaim === symbol;
            return (
              <button
                key={symbol}
                onClick={() => onClaim(symbol)}
                className={[
                  "flex items-center gap-3 rounded-xl border px-4 py-4 text-left transition",
                  symbol === "X"
                    ? claimed
                      ? "border-cyan-400 bg-cyan-500/20"
                      : "border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20"
                    : claimed
                      ? "border-pink-400 bg-pink-500/20"
                      : "border-pink-500/40 bg-pink-500/10 hover:bg-pink-500/20",
                ].join(" ")}
              >
                <PlayerAvatar
                  name={player.name}
                  id={player.id}
                  avatar={player.avatar}
                  sizeClass="h-11 w-11"
                  textClass="text-sm"
                />
                <div className="min-w-0">
                  <div
                    className={["text-sm", symbol === "X" ? "text-cyan-300" : "text-pink-300"].join(
                      " ",
                    )}
                  >
                    {symbol}
                  </div>
                  <div className="truncate text-lg font-semibold text-white">{player.name}</div>
                </div>
              </button>
            );
          })}
        </div>
        {currentClaim && (
          <button
            onClick={onUnclaim}
            className="mt-4 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 font-medium text-amber-200 transition hover:bg-amber-500/20"
          >
            {t("actions.unclaimNumber")}
          </button>
        )}
        <button
          onClick={onClose}
          className="mt-4 w-full rounded-xl border border-slate-600 px-4 py-3 font-medium text-white transition hover:bg-slate-800"
        >
          {t("actions.cancel")}
        </button>
      </div>
    </div>
  );
}
