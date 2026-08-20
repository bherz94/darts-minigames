import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import { setBackInterceptor } from "../components/Header";
import MatchStatsTabs from "../components/MatchStatsTabs";
import StatsTable from "../components/StatsTable";
import PlayerAvatar from "../components/PlayerAvatar";
import PlayerSelect from "../components/PlayerSelect";
import {
  HISTORY_RANGES,
  HistoryRange,
  RecordList,
  StoredMatch,
  aggregateByPlayer,
  clearMatchHistory,
  computeRecords,
  deleteMatch,
  filterMatches,
  loadMatchHistory,
  resolveIdentity,
} from "../utils/matchHistory";
import { onProfilesChanged } from "../utils/profiles";

type Tab = "players" | "records" | "matches";

const TABS: Tab[] = ["players", "records", "matches"];

/** Places shown per record before the card has to be expanded. */
const RECORD_PREVIEW = 5;

const MEDALS = ["🥇", "🥈", "🥉"];

function formatDate(ts: number, language: string): string {
  return new Date(ts).toLocaleString(language === "de" ? "de-DE" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Record rows only have room for the day, not the time. */
function formatDay(ts: number, language: string): string {
  return new Date(ts).toLocaleDateString(language === "de" ? "de-DE" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

function formatDescription(match: StoredMatch, t: (k: string, v?: Record<string, string | number>) => string): string {
  const parts = [String(match.startingScore)];
  if (match.matchFormat.bestOfSets > 1) {
    parts.push(t("counter.archive.boSets", { n: match.matchFormat.bestOfSets }));
  }
  if (match.matchFormat.bestOfLegs > 1) {
    parts.push(t("counter.archive.boLegs", { n: match.matchFormat.bestOfLegs }));
  }
  if (match.matchFormat.doubleIn) parts.push("DI");
  if (match.matchFormat.doubleOut) parts.push("DO");
  return parts.join(" · ");
}

function RecordCard({ list }: { list: RecordList }) {
  const { t, language } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const hidden = list.rows.length - RECORD_PREVIEW;
  const rows = expanded ? list.rows : list.rows.slice(0, RECORD_PREVIEW);

  return (
    <div className="rounded-2xl border border-slate-700 bg-slate-900">
      <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-emerald-400">
        {t(`counter.archive.record.${list.key}`)}
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-slate-500">{t("counter.archive.noRecord")}</p>
      ) : (
        <ul>
          {rows.map((row, i) => (
            <li
              key={row.playerId}
              className="flex items-center gap-2.5 border-b border-slate-800/60 px-4 py-2 last:border-b-0"
            >
              <span className="w-6 shrink-0 text-center text-sm text-slate-500">
                {MEDALS[i] ?? i + 1}
              </span>
              <PlayerAvatar
                name={row.name}
                id={row.playerId}
                avatar={row.avatar}
                sizeClass="h-7 w-7"
                textClass="text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate text-sm text-slate-300">{row.name}</span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-semibold text-cyan-400">
                  {row.value.toFixed(list.decimals)}
                </span>
                <span className="block text-[10px] text-slate-500">
                  {formatDay(row.playedAt, language)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="w-full border-t border-slate-800 px-4 py-2 text-xs font-medium text-slate-400 transition hover:bg-slate-800/60 hover:text-slate-200"
        >
          {expanded ? t("counter.archive.showLess") : t("counter.archive.showAll", { n: hidden })}
        </button>
      )}
    </div>
  );
}

export default function DartHistoryPage() {
  const { t, language } = useTranslation();

  // null while the archive is still coming out of IndexedDB.
  const [matches, setMatches] = useState<StoredMatch[] | null>(null);
  const [range, setRange] = useState<HistoryRange>("all");
  const [tab, setTab] = useState<Tab>("players");
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [openMatchId, setOpenMatchId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // "Last week" is relative to when the page opened, not to every render.
  const [now] = useState(() => Date.now());

  useEffect(() => {
    setBackInterceptor(() => {
      window.location.hash = "/dartcounter";
    });
    return () => setBackInterceptor(null);
  }, []);

  useEffect(() => {
    let alive = true;
    void loadMatchHistory().then((loaded) => {
      if (alive) setMatches(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Renaming a profile relabels its whole history, so re-read on any change.
  const [profileRevision, setProfileRevision] = useState(0);
  useEffect(() => onProfilesChanged(() => setProfileRevision((n) => n + 1)), []);

  const visible = useMemo(
    () => filterMatches(matches ?? [], range, now),
    [matches, range, now],
  );
  const aggregates = useMemo(
    () => aggregateByPlayer(visible),
    // profileRevision re-runs the identity lookups inside aggregateByPlayer
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, profileRevision],
  );
  const records = useMemo(
    () => computeRecords(visible),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, profileRevision],
  );

  // The double-out rows only make sense if at least one match in view used it.
  const anyDoubleOut = visible.some((m) => m.matchFormat.doubleOut);

  // The selection falls back to the top of the ranking whenever the picked
  // player has no matches in the current range.
  const selected =
    aggregates.find((a) => a.playerId === selectedPlayerId) ?? aggregates[0] ?? null;

  // Writes are fire-and-forget; the list is updated in place rather than re-read.
  function handleDelete(id: string) {
    void deleteMatch(id);
    setMatches((prev) => (prev ?? []).filter((m) => m.id !== id));
    setOpenMatchId((prev) => (prev === id ? null : prev));
  }

  function handleClearAll() {
    void clearMatchHistory();
    setMatches([]);
    setConfirmClear(false);
    setOpenMatchId(null);
  }

  return (
    <>
      <main className="mx-auto max-w-xl px-4 py-4 md:py-5">
        <div className="mb-4 text-center">
          <h1 className="text-4xl font-bold tracking-tight">{t("counter.archive.title")}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {t("counter.archive.matchCount", { n: visible.length })}
          </p>
        </div>

        {matches === null ? (
          <div className="rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center text-slate-400">
            {t("counter.archive.loading")}
          </div>
        ) : matches.length === 0 ? (
          <div className="rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center">
            <p className="text-slate-400">{t("counter.archive.empty")}</p>
            <button
              onClick={() => {
                window.location.hash = "/dartcounter";
              }}
              className="mt-5 rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-slate-950 transition hover:opacity-90"
            >
              {t("counter.archive.backToCounter")}
            </button>
          </div>
        ) : (
          <>
            {/* Time range filter */}
            <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 py-1">
              {HISTORY_RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={[
                    "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition",
                    range === r
                      ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
                      : "bg-slate-800 text-slate-400 hover:bg-slate-700",
                  ].join(" ")}
                >
                  {t(`counter.archive.range.${r}`)}
                </button>
              ))}
            </div>

            {/* Players / Records / Matches switch */}
            <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-800/60 p-1">
              {TABS.map((tk) => (
                <button
                  key={tk}
                  onClick={() => setTab(tk)}
                  className={[
                    "rounded-lg px-3 py-2 text-sm font-medium transition",
                    tab === tk
                      ? "bg-cyan-500/20 text-cyan-300"
                      : "text-slate-400 hover:text-slate-200",
                  ].join(" ")}
                >
                  {t(`counter.archive.tab.${tk}`)}
                </button>
              ))}
            </div>

            {visible.length === 0 ? (
              <div className="rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center text-slate-400">
                {t("counter.archive.emptyRange")}
              </div>
            ) : tab === "players" ? (
              selected && (
                <>
                  {/* One player at a time — a table of ten columns is unreadable. */}
                  <PlayerSelect
                    className="mb-3"
                    options={aggregates.map((a) => ({
                      id: a.playerId,
                      name: a.name,
                      avatar: a.avatar,
                    }))}
                    value={selected.playerId}
                    onChange={setSelectedPlayerId}
                  />
                  <StatsTable
                    columns={[{ label: selected.name, playerId: selected.playerId }]}
                    stats={[selected.stats]}
                    showDoubleRows={anyDoubleOut}
                    hideHeader
                    summaryRows={[
                      {
                        label: t("counter.archive.matches"),
                        values: [`${selected.matchesWon}/${selected.matchesPlayed}`],
                      },
                    ]}
                  />
                </>
              )
            ) : tab === "records" ? (
              <div className="space-y-3">
                {records.map((list) => (
                  <RecordCard key={list.key} list={list} />
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {visible.map((match) => {
                  const open = openMatchId === match.id;
                  const winnerIdx = match.players.findIndex(
                    (p) => p.playerId === match.winnerId,
                  );
                  // The live profile supplies the picture and the current name.
                  const people = match.players.map((p) => ({ ...p, ...resolveIdentity(p) }));
                  return (
                    <div
                      key={match.id}
                      className="overflow-hidden rounded-2xl border border-slate-700 bg-slate-900"
                    >
                      <button
                        onClick={() => setOpenMatchId(open ? null : match.id)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-800/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <div className="flex shrink-0 -space-x-2">
                              {people.map((p) => (
                                <PlayerAvatar
                                  key={p.playerId}
                                  name={p.name}
                                  id={p.playerId}
                                  avatar={p.avatar}
                                  sizeClass="h-7 w-7"
                                  textClass="text-[10px]"
                                  className="ring-2 ring-slate-900"
                                />
                              ))}
                            </div>
                            <span className="truncate text-sm font-semibold text-slate-200">
                              {people.map((p) => p.name).join(" · ")}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            {formatDate(match.playedAt, language)} · {formatDescription(match, t)}
                          </div>
                          {winnerIdx >= 0 && (
                            <div className="mt-0.5 text-xs text-emerald-400">
                              🏆 {people[winnerIdx].name}
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 text-slate-500">{open ? "▲" : "▼"}</span>
                      </button>

                      {open && (
                        <div className="border-t border-slate-800 p-3">
                          <MatchStatsTabs
                            players={people.map((p, i) => ({
                              id: p.playerId,
                              name: p.name,
                              avatar: p.avatar,
                              winner: i === winnerIdx,
                              legs: p.legs,
                            }))}
                            startingScore={match.startingScore}
                            showDoubleRows={match.matchFormat.doubleOut}
                          />
                          <button
                            onClick={() => handleDelete(match.id)}
                            className="mt-3 w-full rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-500/20"
                          >
                            {t("counter.archive.deleteMatch")}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <button
              onClick={() => setConfirmClear(true)}
              className="mt-6 w-full rounded-xl border border-slate-700 px-4 py-3 text-sm font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
            >
              {t("counter.archive.clearAll")}
            </button>
          </>
        )}
      </main>

      {confirmClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <h2 className="text-2xl font-bold">{t("counter.archive.clearTitle")}</h2>
            <p className="mt-2 text-sm text-slate-400">{t("counter.archive.clearDescription")}</p>
            <div className="mt-6 grid gap-3">
              <button
                onClick={handleClearAll}
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 font-medium text-rose-200 transition hover:bg-rose-500/20"
              >
                {t("counter.archive.clearConfirm")}
              </button>
              <button
                onClick={() => setConfirmClear(false)}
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
