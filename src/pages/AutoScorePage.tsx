import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import { centreSquare, isInsideCrop, parseYoloLabels, sampleStem, toYoloLabels } from "../autoscore/labels";
import { BULL_CENTRE, createImageMapper, type Point } from "../autoscore/boardGeometry";
import { FINE_WIDTH, alignPhotos, mapToNext, photoThumb, type Alignment } from "../autoscore/align";
import {
  hasLabel,
  pickDatasetFolder,
  readLabels,
  renderCrop,
  saveSample,
  supportsDatasetFolder,
  type DatasetFolder,
} from "../autoscore/dataset";
import { sortByTaken } from "../autoscore/photoOrder";
import BoardCanvas, { BoardTools, InstructionBox } from "../autoscore/BoardCanvas";
import { MAX_DARTS, boardInstruction, displayLabel, useBoardPoints, type Photo } from "../autoscore/useBoardPoints";

/**
 * Photo test page for auto-scoring: load a photo, tap the four calibration
 * points and up to three dart tips, and read off the score. On desktop Chrome
 * or Edge the same taps can be saved as training labels. The photo, gestures
 * and board maths are shared with the dart counter (BoardCanvas, useBoardPoints).
 */

type Status = { kind: "ok" | "info" | "error"; text: string };

export default function AutoScorePage() {
  const { t } = useTranslation();
  const board = useBoardPoints();
  const { calibration, darts, bull, hits, fittedBoardPoints } = board;
  const [photo, setPhoto] = useState<Photo | null>(null);
  // Labelling (desktop only): a batch of photos worked through one by one.
  const [queue, setQueue] = useState<File[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [folder, setFolder] = useState<DatasetFolder | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const canLabel = useMemo(supportsDatasetFolder, []);

  const imgRef = useRef<HTMLImageElement>(null);
  const urlRef = useRef<string | null>(null);
  // Greyscale thumbnails of the photo on screen, to align the next photo against.
  const thumbRef = useRef<ReturnType<typeof photoThumb>>(null);

  // Revoke the last object URL when the page goes away.
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  // The centre square the model sees — training images are cropped to exactly this.
  const crop = photo ? centreSquare(photo.width, photo.height) : null;
  const pointOutsideCrop =
    crop !== null && [...(fittedBoardPoints ?? calibration), ...darts].some((p) => !isInsideCrop(p, crop));

  /**
   * Shows `file`. With `keepBoardPoints`, board points from the previous photo
   * stay (when the size matches) — photos from one session usually share a
   * phone position, so they only need a check and maybe a nudge.
   */
  function loadFile(file: File, keepBoardPoints: boolean, savedLabels: string | null = null) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      setPhoto({ url, width, height, stem: sampleStem(file.name) });
      const prevThumb = thumbRef.current;
      let thumb: ReturnType<typeof photoThumb> = null;
      try {
        thumb = photoThumb(img);
      } catch {
        thumb = null;
      }
      thumbRef.current = thumb;
      // A photo labelled before opens with its saved points, ready to correct.
      const saved = savedLabels ? parseYoloLabels(savedLabels, centreSquare(width, height)) : null;
      if (saved?.boardPoints) {
        const boardPoints = saved.boardPoints;
        // The saved board points are the fit's own, so four of them rebuild the same
        // fit exactly — and with it the bull, which the label file does not store.
        const bullAt = createImageMapper(boardPoints)(BULL_CENTRE);
        board.startPhoto(width, height, { width, height, calibration: boardPoints, bull: bullAt, extras: [] });
        board.setDarts(saved.tips.slice(0, MAX_DARTS));
        setStatus({ kind: "info", text: t("autoscore.label.loadedSaved") });
        return;
      }
      const previous = keepBoardPoints && photo ? board.saved(photo.width, photo.height) : null;
      // The camera's framing jumps between shots (autofocus zooms by up to ~2 %),
      // so the carried-over points follow the photo instead of staying put.
      let aligned: Alignment | null = null;
      let carried = previous;
      if (previous && prevThumb && thumb && previous.width === width && previous.height === height) {
        aligned = alignPhotos(prevThumb, thumb);
        const a = aligned;
        const move = (p: Point) => mapToNext(p, a, width, height, FINE_WIDTH);
        carried = {
          ...previous,
          calibration: previous.calibration.map(move),
          bull: previous.bull && move(previous.bull),
          extras: previous.extras.map((e) => ({ ...e, p: move(e.p) })),
        };
      }
      const kept = board.startPhoto(width, height, carried);
      if (!kept) setStatus(null);
      else if (!aligned) setStatus({ kind: "info", text: t("autoscore.label.carriedOver") });
      else {
        const k = width / FINE_WIDTH;
        setStatus({
          kind: "info",
          text: t("autoscore.label.carriedAligned", {
            zoom: `${aligned.scale <= 1 ? "+" : "−"}${(Math.abs(1 / aligned.scale - 1) * 100).toFixed(1)}`,
            shift: Math.round(Math.hypot(aligned.tx, aligned.ty) * k),
          }),
        });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus({ kind: "error", text: t("autoscore.label.loadFailed", { name: file.name }) });
    };
    img.src = url;
  }

  /**
   * Opens a batch at its first photo without a label file, so a batch picked again
   * later resumes where it stopped. With no unlabelled photo left it opens the last
   * one, so ← still reaches every saved photo.
   */
  async function openBatch(list: File[]) {
    let i = 0;
    if (folder) while (i < list.length && (await hasLabel(folder, sampleStem(list[i].name)))) i++;
    if (i >= list.length) {
      await openAt(list, list.length - 1, false);
      setStatus({ kind: "ok", text: t("autoscore.label.batchDone") });
      return;
    }
    await openAt(list, i, false);
  }

  /** Opens photo `index` of `list`, with its saved labels if it has any. */
  async function openAt(list: File[], index: number, keepBoardPoints: boolean) {
    if (index < 0 || index >= list.length) return false;
    const file = list[index];
    const saved = folder ? await readLabels(folder, sampleStem(file.name)) : null;
    setQueueIndex(index);
    loadFile(file, keepBoardPoints, saved);
    return true;
  }

  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length === 0) return;
    // In the order they were taken: one phone position after another, so the
    // carried-over board points fit most photos as they are.
    const files = await sortByTaken(picked);
    setQueue(files);
    void openBatch(files);
  }

  async function chooseFolder() {
    const picked = await pickDatasetFolder();
    if (picked) setFolder(picked);
  }

  const canSave = !!folder && !!photo && !!fittedBoardPoints && !!bull && !pointOutsideCrop && !saving;
  const hasNext = queueIndex < queue.length - 1;

  async function saveLabels() {
    const img = imgRef.current;
    if (!canSave || !folder || !photo || !crop || !img || !fittedBoardPoints) return;
    setSaving(true);
    try {
      // The fitted board points, not the raw taps: the fit has averaged out tap errors.
      const labels = toYoloLabels(crop, fittedBoardPoints, darts);
      const image = await renderCrop(img, crop);
      await saveSample(folder, photo.stem, image, labels);
      const saved = t("autoscore.label.saved", { name: photo.stem, n: darts.length });
      setStatus({ kind: "ok", text: saved });
      if (hasNext) await openAt(queue, queueIndex + 1, true);
      else setStatus({ kind: "ok", text: `${saved} ${t("autoscore.label.batchDone")}` });
    } catch (err) {
      setStatus({ kind: "error", text: t("autoscore.label.saveFailed", { error: String(err) }) });
    } finally {
      setSaving(false);
    }
  }

  // Keyboard: Enter saves, Backspace undoes — labelling hundreds of photos is mostly this.
  useEffect(() => {
    if (!canLabel) return;
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Enter" && canSave) {
        e.preventDefault();
        void saveLabels();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        board.undo();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && queue.length > 1 && !saving) {
        e.preventDefault();
        void openAt(queue, queueIndex + (e.key === "ArrowLeft" ? -1 : 1), true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const instruction = boardInstruction(board, t, !!photo);
  const total = hits.reduce((sum, h) => sum + h.value, 0);

  const labelSection = !canLabel ? (
    <section className="mt-6 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 lg:mt-3">
      <h2 className="text-base font-semibold text-violet-200">{t("autoscore.label.title")}</h2>
      <p className="mt-1 text-xs text-slate-400">
        {window.isSecureContext
          ? t("autoscore.label.unsupportedBrowser")
          : t("autoscore.label.unsupportedInsecure", {
              url: `http://localhost:${window.location.port}${window.location.pathname}#/autoscore`,
            })}
      </p>
    </section>
  ) : (
    <section className="mt-6 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 lg:mt-3">
      <h2 className="text-base font-semibold text-violet-200">{t("autoscore.label.title")}</h2>
      <p className="mt-1 text-xs text-slate-400">{t("autoscore.label.explain")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          onClick={chooseFolder}
          className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-700"
        >
          📁 {folder ? t("autoscore.label.folder", { name: folder.name }) : t("autoscore.label.chooseFolder")}
        </button>
        {photo && (
          <span className="break-all text-xs text-slate-400">
            {photo.stem}
            {queue.length > 1 && ` · ${t("autoscore.label.progress", { n: queueIndex + 1, total: queue.length })}`}
          </span>
        )}
      </div>
      {photo && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {queueIndex > 0 && (
            <button
              onClick={() => void openAt(queue, queueIndex - 1, true)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800"
            >
              ← {t("autoscore.label.back")}
            </button>
          )}
          <button
            onClick={() => void saveLabels()}
            disabled={!canSave}
            className="rounded-lg border border-violet-500/50 bg-violet-500/20 px-3 py-1.5 text-sm font-medium text-violet-100 transition hover:bg-violet-500/30 disabled:opacity-40"
          >
            💾 {hasNext ? t("autoscore.label.saveNext") : t("autoscore.label.save")}
          </button>
          {hasNext && (
            <button
              onClick={() => void openAt(queue, queueIndex + 1, true)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800"
            >
              {t("autoscore.label.skip")} →
            </button>
          )}
          <span className="text-xs text-slate-500">{t("autoscore.label.keys")}</span>
        </div>
      )}
      {pointOutsideCrop && <p className="mt-2 text-xs text-red-300">{t("autoscore.label.outsideCrop")}</p>}
      {status && (
        <p
          className={`mt-2 text-xs ${
            status.kind === "error" ? "text-red-300" : status.kind === "ok" ? "text-emerald-300" : "text-amber-200"
          }`}
        >
          {status.text}
        </p>
      )}
    </section>
  );

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 lg:max-w-7xl">
      <h1 className="text-2xl font-bold tracking-tight">{t("autoscore.title")}</h1>
      <p className="mt-1 text-sm text-slate-400">
        {t("autoscore.subtitle")}{" "}
        <a href="#/autoscore/capture" className="text-cyan-300 underline-offset-2 hover:underline">
          {t("autoscore.capture.link")} →
        </a>{" "}
        <a href="#/autoscore/speed" className="text-cyan-300 underline-offset-2 hover:underline">
          {t("autoscore.speed.link")} →
        </a>
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-sm font-medium text-cyan-300 transition hover:bg-cyan-500/20">
          📷 {t("autoscore.takePhoto")}
          <input type="file" accept="image/*" capture="environment" onChange={handleFiles} className="hidden" />
        </label>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-700">
          🖼️ {t("autoscore.choosePhoto")}
          <input type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" />
        </label>
      </div>

      {/* Instructions sit BELOW the photo: their height changes between steps,
          and anything above the photo that resizes would move it under the finger. */}
      {!photo && <InstructionBox text={instruction.text} />}

      {/* On a wide screen the score and the labelling controls sit in a column to the
          right of the photo, so the photo gets the full height and nothing moves under
          the mouse; on a phone everything stacks below it. */}
      {photo && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start lg:gap-5">
          <div>
            <BoardCanvas
              // Keyed on the size, not the photo: the next photo of a batch keeps the
              // zoom and scroll position, which mostly frame the same spot again.
              key={`${photo.width}x${photo.height}`}
              photo={photo}
              board={board}
              crop={crop}
              imgRef={imgRef}
              maxHeightClass="max-h-[70vh] lg:max-h-[calc(100vh-11rem)]"
            />
            <InstructionBox {...instruction} />
            <BoardTools board={board} />
          </div>

          <aside className="lg:sticky lg:top-16 lg:mt-14">
            <div className="mt-3 rounded-xl border border-slate-700 bg-slate-900 p-4 lg:mt-0">
              <div className="grid grid-cols-4 gap-2 text-center lg:grid-cols-1 lg:text-left">
                {Array.from({ length: MAX_DARTS }, (_, i) => (
                  <div
                    key={i}
                    className="rounded-lg bg-slate-800 px-2 py-2 lg:flex lg:items-baseline lg:gap-3 lg:px-3"
                  >
                    <div className="text-xs text-slate-400 lg:w-12">{t("autoscore.dart", { n: i + 1 })}</div>
                    <div className="text-lg font-semibold tabular-nums text-white lg:flex-1">
                      {hits[i] ? displayLabel(hits[i], t) : "–"}
                    </div>
                    {hits[i] && <div className="text-xs tabular-nums text-slate-400 lg:text-sm">{hits[i].value}</div>}
                  </div>
                ))}
                <div className="rounded-lg bg-cyan-500/10 px-2 py-2 lg:flex lg:items-baseline lg:gap-3 lg:px-3">
                  <div className="text-xs text-cyan-300 lg:flex-1">{t("autoscore.total")}</div>
                  <div className="text-2xl font-bold tabular-nums text-cyan-200">{hits.length ? total : "–"}</div>
                </div>
              </div>
            </div>
            {labelSection}
          </aside>
        </div>
      )}

      {!photo && labelSection}
    </main>
  );
}
