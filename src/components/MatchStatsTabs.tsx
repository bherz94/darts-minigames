import { useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import StatsTable from "./StatsTable";
import { LegHistory, computePlayerStats } from "../utils/dartCounterTypes";

export interface StatsPlayer {
  id: string;
  name: string;
  avatar?: string;
  winner?: boolean;
  /** Every leg this player played, including the one that ended the match. */
  legs: LegHistory[];
}

interface MatchStatsTabsProps {
  players: StatsPlayer[];
  startingScore: number;
  showDoubleRows: boolean;
}

/** What a tab narrows the table down to; a null field means "all of them". */
interface Scope {
  key: string;
  label: string;
  setNum: number | null;
  legNum: number | null;
}

type TFunction = (key: string, vars?: Record<string, string | number>) => string;

/**
 * Whole match, then each set with its legs nested after it. Set tabs only
 * appear once a match actually spans more than one set.
 */
function buildScopes(players: StatsPlayer[], t: TFunction): Scope[] {
  const legsBySet = new Map<number, Set<number>>();
  for (const player of players) {
    for (const leg of player.legs) {
      const legs = legsBySet.get(leg.setNum) ?? new Set<number>();
      legs.add(leg.legNum);
      legsBySet.set(leg.setNum, legs);
    }
  }

  const setNums = [...legsBySet.keys()].sort((a, b) => a - b);
  const multiSet = setNums.length > 1;
  const legCount = [...legsBySet.values()].reduce((sum, legs) => sum + legs.size, 0);
  // One leg means the leg tab would just repeat the match tab.
  if (legCount <= 1) return [];

  const scopes: Scope[] = [
    { key: "match", label: t("counter.stats.game"), setNum: null, legNum: null },
  ];

  for (const setNum of setNums) {
    if (multiSet) {
      scopes.push({
        key: `s${setNum}`,
        label: t("counter.stats.set", { n: setNum }),
        setNum,
        legNum: null,
      });
    }
    for (const legNum of [...legsBySet.get(setNum)!].sort((a, b) => a - b)) {
      scopes.push({
        key: `s${setNum}-l${legNum}`,
        label: multiSet
          ? `${t("counter.stats.set", { n: setNum })} ${t("counter.stats.leg", { n: legNum })}`
          : t("counter.stats.leg", { n: legNum }),
        setNum,
        legNum,
      });
    }
  }

  return scopes;
}

/** Stats for a set of players, narrowable to one set or one leg. */
export default function MatchStatsTabs({
  players,
  startingScore,
  showDoubleRows,
}: MatchStatsTabsProps) {
  const { t } = useTranslation();
  const [activeKey, setActiveKey] = useState("match");

  const scopes = buildScopes(players, t);
  const scope = scopes.find((s) => s.key === activeKey) ?? scopes[0] ?? null;

  const stats = players.map((p) =>
    computePlayerStats(
      p.legs.filter(
        (leg) =>
          (scope?.setNum == null || leg.setNum === scope.setNum) &&
          (scope?.legNum == null || leg.legNum === scope.legNum),
      ),
      startingScore,
    ),
  );

  return (
    <>
      {scopes.length > 0 && (
        // px/py so the active tab's ring is not clipped by the scroll container
        <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 py-1">
          {scopes.map((s) => (
            <button
              key={s.key}
              onClick={() => setActiveKey(s.key)}
              className={[
                "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition",
                s.key === scope?.key
                  ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
                  : s.legNum === null
                    ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    : "bg-slate-800/60 text-slate-400 hover:bg-slate-700",
              ].join(" ")}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <StatsTable
        columns={players.map((p) => ({
          label: p.name,
          playerId: p.id,
          avatar: p.avatar,
          winner: p.winner,
        }))}
        stats={stats}
        showDoubleRows={showDoubleRows}
      />
    </>
  );
}
