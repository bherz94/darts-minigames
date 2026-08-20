import { useTranslation } from "../hooks/useTranslation";
import PlayerAvatar from "./PlayerAvatar";
import { PlayerStats } from "../utils/dartCounterTypes";

export interface StatsColumn {
  /** Column heading — the player's name. */
  label: string;
  /** Profile id, for a stable avatar colour. */
  playerId?: string;
  avatar?: string;
  winner?: boolean;
}

interface StatsTableProps {
  columns: StatsColumn[];
  stats: PlayerStats[];
  /** Double rows only make sense in double-out formats. */
  showDoubleRows: boolean;
  /** Extra rows rendered in the summary section, e.g. matches played. */
  summaryRows?: { label: string; values: string[] }[];
  /**
   * Drops the avatar/name heading row. For a single player picked elsewhere
   * (the archive's dropdown) the heading only repeats what the picker says.
   */
  hideHeader?: boolean;
}

function fmt(n: number): string {
  return n.toFixed(1);
}

function dash(n: number | null): string {
  return n === null || n === 0 ? "—" : String(n);
}

function dashAvg(n: number): string {
  return n === 0 ? "—" : fmt(n);
}

function SectionHeader({ label, cols }: { label: string; cols: number }) {
  return (
    <tr>
      <td
        colSpan={cols}
        className="bg-emerald-900/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-400"
      >
        {label}
      </td>
    </tr>
  );
}

function StatRow({
  label,
  values,
  winnerIdx,
  alignRight,
}: {
  label: string;
  values: string[];
  winnerIdx: number;
  /** With no heading to sit under, values read better against the edge. */
  alignRight: boolean;
}) {
  return (
    <tr className="border-b border-slate-800/60">
      <td className="whitespace-nowrap px-3 py-2 text-sm text-slate-400">{label}</td>
      {values.map((v, i) => (
        <td
          key={i}
          className={[
            "py-2 text-sm tabular-nums",
            alignRight ? "px-3 text-right" : "px-2 text-center",
            i === winnerIdx ? "text-cyan-400" : "text-slate-300",
          ].join(" ")}
        >
          {v}
        </td>
      ))}
    </tr>
  );
}

export default function StatsTable({
  columns,
  stats,
  showDoubleRows,
  summaryRows = [],
  hideHeader = false,
}: StatsTableProps) {
  const { t } = useTranslation();

  const winnerIdx = columns.findIndex((c) => c.winner);
  const cols = 1 + columns.length;
  // Without explicit widths the label column swallows every spare pixel and the
  // players end up huddled against the right edge. Percentages give each player
  // an equal share and leave the remainder to the labels; `min-w-max` on the
  // table still lets a crowded field scroll rather than squash.
  const share =
    columns.length === 1 ? (hideHeader ? 30 : 50) : Math.floor(66 / columns.length);

  const BUCKETS = [
    t("counter.stats.noScore"),
    "1–19",
    "20+",
    "40+",
    "60+",
    "80+",
    "100+",
    "120+",
    "140+",
    "160+",
    "180",
  ];

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-700">
      <table className="w-full min-w-max">
        <colgroup>
          <col />
          {columns.map((c, i) => (
            <col key={(c.playerId ?? c.label) + i} style={{ width: `${share}%` }} />
          ))}
        </colgroup>
        {!hideHeader && (
          <thead>
            <tr className="bg-slate-800/80">
              <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500" />
              {columns.map((c, i) => (
                <th
                  key={(c.playerId ?? c.label) + i}
                  className={[
                    "px-2 py-2.5 text-sm font-semibold",
                    c.winner ? "text-emerald-400" : "text-slate-200",
                  ].join(" ")}
                >
                  <div className="flex flex-col items-center gap-1">
                    <PlayerAvatar
                      name={c.label}
                      id={c.playerId}
                      avatar={c.avatar}
                      sizeClass="h-9 w-9"
                      className={c.winner ? "ring-2 ring-emerald-400" : ""}
                    />
                    <span className="max-w-24 truncate">
                      {c.label} {c.winner && "🏆"}
                    </span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody className="divide-y divide-slate-800/40 bg-slate-900">
          {/* Summary */}
          <SectionHeader label={t("counter.stats.summary")} cols={cols} />
          {summaryRows.map((row) => (
            <StatRow
              key={row.label}
              label={row.label}
              values={row.values}
              winnerIdx={winnerIdx}
              alignRight={hideHeader}
            />
          ))}
          <StatRow
            label={t("counter.stats.legs")}
            values={stats.map((s) => `${s.legsWon}/${s.legsPlayed}`)}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.darts")}
            values={stats.map((s) => String(s.totalDarts))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />

          {/* 3-Dart Average */}
          <SectionHeader label={t("counter.stats.avg3dart")} cols={cols} />
          <StatRow
            label={t("counter.stats.avgOverall")}
            values={stats.map((s) => dashAvg(s.avgOverall))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.avgFirst9")}
            values={stats.map((s) => dashAvg(s.avgFirst9))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.avgFirst12")}
            values={stats.map((s) => dashAvg(s.avgFirst12))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.avgFirst15")}
            values={stats.map((s) => dashAvg(s.avgFirst15))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.avgUntil100")}
            values={stats.map((s) => dashAvg(s.avgUntil100))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.avgUntil170")}
            values={stats.map((s) => dashAvg(s.avgUntil170))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />

          {/* Checkout */}
          <SectionHeader label={t("counter.stats.checkout")} cols={cols} />
          <StatRow
            label={t("counter.stats.coAvg")}
            values={stats.map((s) => dashAvg(s.checkoutAvg))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.highestCO")}
            values={stats.map((s) => dash(s.highestCheckout))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          {showDoubleRows && (
            <>
              <StatRow
                label={t("counter.stats.doubles")}
                values={stats.map((s) => `${s.doublesHit}/${s.doublesAttempted}`)}
                winnerIdx={winnerIdx}
            alignRight={hideHeader}
              />
              <StatRow
                label={t("counter.stats.doublePercent")}
                values={stats.map((s) =>
                  s.doublesAttempted > 0
                    ? `${Math.round((s.doublesHit / s.doublesAttempted) * 100)}%`
                    : "—",
                )}
                winnerIdx={winnerIdx}
            alignRight={hideHeader}
              />
            </>
          )}

          {/* Best */}
          <SectionHeader label={t("counter.stats.best")} cols={cols} />
          <StatRow
            label={t("counter.stats.bestLeg")}
            values={stats.map((s) => (s.bestLegDarts !== null ? String(s.bestLegDarts) : "—"))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.bestLegAvg")}
            values={stats.map((s) => (s.bestLegAvg !== null ? fmt(s.bestLegAvg) : "—"))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />
          <StatRow
            label={t("counter.stats.highscore")}
            values={stats.map((s) => dash(s.highscore))}
            winnerIdx={winnerIdx}
            alignRight={hideHeader}
          />

          {/* Visit breakdown */}
          <SectionHeader label={t("counter.stats.visits")} cols={cols} />
          {BUCKETS.map((bucketLabel, bi) => (
            <StatRow
              key={bi}
              label={bucketLabel}
              values={stats.map((s) => String(s.buckets[bi]))}
              winnerIdx={winnerIdx}
              alignRight={hideHeader}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
