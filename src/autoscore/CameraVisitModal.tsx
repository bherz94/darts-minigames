import { useEffect, useRef, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import BoardCanvas, { BoardTools, InstructionBox } from "./BoardCanvas";
import { evaluateVisit, type VisitResult, type VisitRules } from "./evaluateVisit";
import { sampleStem } from "./labels";
import { boardInstruction, displayLabel, useBoardPoints, type Photo, type SavedBoard } from "./useBoardPoints";

/**
 * The dart counter's camera screen: photo → board points → dart tips → a
 * confirmed visit. Board points are remembered between visits (and page loads)
 * for photos of the same size, since the phone usually stays where it is.
 */

const BOARD_STORAGE_KEY = "darts-autoscore-board";

function loadSavedBoard(): SavedBoard | null {
  try {
    const raw = window.localStorage.getItem(BOARD_STORAGE_KEY);
    const b = raw ? (JSON.parse(raw) as SavedBoard) : null;
    return b && Array.isArray(b.calibration) && Array.isArray(b.extras) ? b : null;
  } catch {
    return null;
  }
}

export default function CameraVisitModal({
  playerName,
  remaining,
  rules,
  hasOpened,
  onSubmit,
  onClose,
}: {
  playerName: string;
  remaining: number;
  rules: VisitRules;
  hasOpened: boolean;
  onSubmit: (result: VisitResult) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const board = useBoardPoints();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [kept, setKept] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  // Remember the board points for the next visit.
  const saved = photo ? board.saved(photo.width, photo.height) : null;
  const savedJson = saved ? JSON.stringify(saved) : null;
  useEffect(() => {
    if (!savedJson) return;
    try {
      window.localStorage.setItem(BOARD_STORAGE_KEY, savedJson);
    } catch {
      // Quota or private mode: the board points just won't carry over.
    }
  }, [savedJson]);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      setKept(board.startPhoto(img.naturalWidth, img.naturalHeight, loadSavedBoard()));
      setPhoto({ url, width: img.naturalWidth, height: img.naturalHeight, stem: sampleStem(file.name) });
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }

  const ready = !!board.validFit && !!board.bull;
  const result = ready ? evaluateVisit(board.hits, remaining, rules, hasOpened) : null;
  const instruction = boardInstruction(board, t, !!photo);

  const submitLabel = !result
    ? t("autoscore.visit.submit", { score: "–" })
    : result.checkout
      ? t("autoscore.visit.submitCheckout")
      : result.bust
        ? t("autoscore.visit.submitBust")
        : t("autoscore.visit.submit", { score: result.scored });

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950">
      <div className="mx-auto max-w-3xl px-4 py-4">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold text-white">{t("autoscore.visit.title")}</h2>
            <p className="truncate text-sm text-slate-400">
              {t("autoscore.visit.needs", { name: playerName, score: remaining })}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800"
          >
            {t("autoscore.visit.cancel")}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-sm font-medium text-cyan-300 transition hover:bg-cyan-500/20">
            📷 {t("autoscore.takePhoto")}
            <input type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden" />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-700">
            🖼️ {t("autoscore.choosePhoto")}
            <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
          </label>
        </div>

        {!photo && <InstructionBox text={instruction.text} />}

        {photo && (
          <>
            <BoardCanvas key={photo.url} photo={photo} board={board} maxHeightClass="max-h-[60vh]" />
            <InstructionBox
              {...instruction}
              hint={[kept && board.darts.length === 0 ? t("autoscore.visit.kept") : null, instruction.hint]
                .filter(Boolean)
                .join(" · ") || undefined}
            />

            {result && (
              <div className="mt-3 rounded-xl border border-slate-700 bg-slate-900 p-4">
                <div className="flex flex-wrap items-baseline gap-2">
                  {result.darts.length === 0 && <span className="text-slate-400">{t("autoscore.visit.noDarts")}</span>}
                  {result.darts.map((d, i) => (
                    <span
                      key={i}
                      className={`rounded-lg px-2 py-1 text-lg font-semibold tabular-nums ${
                        i < result.dartsUsed ? "bg-slate-800 text-white" : "bg-slate-800/40 text-slate-500 line-through"
                      }`}
                    >
                      {displayLabel(d, t)}
                    </span>
                  ))}
                  <span className="ml-auto text-right">
                    {result.checkout ? (
                      <span className="text-lg font-bold text-emerald-300">{t("autoscore.visit.checkout")}</span>
                    ) : result.bust ? (
                      <span className="text-lg font-bold text-rose-300">{t("autoscore.visit.bust")}</span>
                    ) : (
                      <span className="text-2xl font-bold tabular-nums text-cyan-200">{result.scored}</span>
                    )}
                    <span className="block text-xs text-slate-400">
                      {t("autoscore.visit.left", { n: result.remainingAfter })}
                    </span>
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {!hasOpened && !result.opensScoring ? `${t("autoscore.visit.notOpened")} ` : ""}
                  {t("autoscore.visit.missing")}
                </p>
              </div>
            )}

            <BoardTools board={board} />
          </>
        )}

        <button
          onClick={() => result && onSubmit(result)}
          disabled={!result}
          className="mt-4 h-14 w-full rounded-xl bg-cyan-400 text-lg font-bold text-slate-950 transition hover:opacity-90 disabled:bg-slate-800 disabled:text-slate-500"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
