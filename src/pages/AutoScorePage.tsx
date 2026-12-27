import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import {
  BOARD_RADII,
  BULL_CENTRE,
  REFERENCE_POINTS,
  SECTOR_ORDER,
  boardPointAt,
  crossingPoint,
  fitBoard,
  nearestCrossing,
  scoreBoardPoint,
  type BoardPair,
  type DartHit,
  type Point,
} from "../autoscore/boardGeometry";
import { centreSquare, isInsideCrop, sampleStem, toYoloLabels } from "../autoscore/labels";
import {
  hasLabel,
  pickDatasetFolder,
  renderCrop,
  saveSample,
  supportsDatasetFolder,
  type DatasetFolder,
} from "../autoscore/dataset";

/**
 * Photo test page for auto-scoring: load a photo, tap the four calibration
 * points and up to three dart tips, and read off the score. All points are
 * kept in the photo's own pixel coordinates (naturalWidth × naturalHeight),
 * so they stay valid at any zoom and can later double as training labels.
 */

type Photo = { url: string; width: number; height: number; stem: string };
type Status = { kind: "ok" | "info" | "error"; text: string };
type DragTarget = { kind: "calibration" | "bull" | "extra" | "dart"; index: number };
/** An extra wire point: where it was tapped, and which of the 20 crossings it stands for. */
type ExtraPoint = { p: Point; crossing: number };

/** Magnifier shown while dragging: diameter in CSS px, and its cap in CSS px per photo px. */
const LOUPE_SIZE = 128;
const LOUPE_MAX_SCALE = 3;

const CALIBRATION_STEPS = [
  { between: "5 / 20", position: "top" },
  { between: "13 / 6", position: "right" },
  { between: "17 / 3", position: "bottom" },
  { between: "8 / 11", position: "left" },
] as const;

const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 6];
const MAX_DARTS = 3;

/** Board outline drawn over the photo once it is calibrated. */
const RING_RADII = [
  BOARD_RADII.bull,
  BOARD_RADII.outerBull,
  BOARD_RADII.tripleIn,
  BOARD_RADII.tripleOut,
  BOARD_RADII.doubleIn,
  BOARD_RADII.doubleOut,
];

export default function AutoScorePage() {
  const { t } = useTranslation();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [calibration, setCalibration] = useState<Point[]>([]);
  const [bull, setBull] = useState<Point | null>(null);
  const [extras, setExtras] = useState<ExtraPoint[]>([]);
  const [refining, setRefining] = useState(false);
  const [darts, setDarts] = useState<Point[]>([]);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [drag, setDrag] = useState<DragTarget | null>(null);
  const [renderedWidth, setRenderedWidth] = useState(1);
  // Labelling (desktop only): a batch of photos worked through one by one.
  const [queue, setQueue] = useState<File[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [folder, setFolder] = useState<DatasetFolder | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const canLabel = useMemo(supportsDatasetFolder, []);

  const viewportRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const urlRef = useRef<string | null>(null);
  // Scroll centre (as a fraction of the content) to restore after a zoom change.
  const pendingCentre = useRef<{ x: number; y: number } | null>(null);

  const zoom = ZOOM_LEVELS[zoomIndex];

  // Revoke the last object URL when the page goes away.
  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  // Track the photo's on-screen width so handles keep a constant screen size.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setRenderedWidth(entry.contentRect.width || 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [photo]);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const centre = pendingCentre.current;
    if (!vp || !centre) return;
    vp.scrollLeft = centre.x * vp.scrollWidth - vp.clientWidth / 2;
    vp.scrollTop = centre.y * vp.scrollHeight - vp.clientHeight / 2;
    pendingCentre.current = null;
  }, [zoomIndex]);

  // The board fit: the four base taps, plus the bull and any extra wire points.
  // More points → a least-squares fit, so single tap errors average out.
  const fit = useMemo(() => {
    if (calibration.length !== 4) return null;
    const pairs: BoardPair[] = [
      ...calibration.map((image, i) => ({ image, board: REFERENCE_POINTS[i] })),
      ...(bull ? [{ image: bull, board: BULL_CENTRE }] : []),
      ...extras.map((e) => ({ image: e.p, board: crossingPoint(e.crossing) })),
    ];
    try {
      return fitBoard(pairs);
    } catch {
      return "invalid" as const;
    }
  }, [calibration, bull, extras]);
  const validFit = fit && fit !== "invalid" ? fit : null;

  const hits: DartHit[] = useMemo(() => {
    if (!validFit) return [];
    return darts.map((p) => scoreBoardPoint(validFit.toBoard(p)));
  }, [validFit, darts]);

  // Where the four board points sit according to the fit — what the labels record.
  const fittedBoardPoints = useMemo(
    () => (validFit ? REFERENCE_POINTS.map(validFit.toImage) : null),
    [validFit],
  );

  // Board wireframe in image pixels — rings as sampled polylines, wires as lines.
  const overlay = useMemo(() => {
    if (!validFit) return null;
    const { toImage } = validFit;
    const rings = RING_RADII.map((r) =>
      Array.from({ length: 121 }, (_, i) => toImage(boardPointAt(r, i * 3)))
        .map((p) => `${p.x},${p.y}`)
        .join(" "),
    );
    const wires = SECTOR_ORDER.map((_, i) => ({
      from: toImage(boardPointAt(BOARD_RADII.outerBull, i * 18 - 9)),
      to: toImage(boardPointAt(BOARD_RADII.doubleOut, i * 18 - 9)),
    }));
    const numbers = SECTOR_ORDER.map((n, i) => ({ n, at: toImage(boardPointAt(BOARD_RADII.doubleOut + 22, i * 18)) }));
    const crossings = Array.from({ length: 20 }, (_, k) => toImage(crossingPoint(k)));
    return { rings, wires, numbers, crossings };
  }, [validFit]);

  // One screen pixel, in image pixels.
  const unit = photo ? photo.width / renderedWidth : 1;

  // The centre square the model sees — training images are cropped to exactly this.
  const crop = photo ? centreSquare(photo.width, photo.height) : null;
  const pointOutsideCrop =
    crop !== null && [...(fittedBoardPoints ?? calibration), ...darts].some((p) => !isInsideCrop(p, crop));

  /**
   * Shows `file`. With `keepBoardPoints`, board points from the previous photo
   * stay (when the size matches) — photos from one session usually share a
   * phone position, so they only need a check and maybe a nudge.
   */
  function loadFile(file: File, keepBoardPoints: boolean) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      const sameSize = photo?.width === img.naturalWidth && photo?.height === img.naturalHeight;
      const keep = keepBoardPoints && sameSize && calibration.length === 4;
      setPhoto({ url, width: img.naturalWidth, height: img.naturalHeight, stem: sampleStem(file.name) });
      if (!keep) {
        setCalibration([]);
        setBull(null);
        setExtras([]);
      }
      setRefining(false);
      setDarts([]);
      setZoomIndex(0);
      setStatus(keep ? { kind: "info", text: t("autoscore.label.carriedOver") } : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus({ kind: "error", text: t("autoscore.label.loadFailed", { name: file.name }) });
    };
    img.src = url;
  }

  /** Opens photo `index` of `list`, skipping photos that already have a label file. */
  async function openFromQueue(list: File[], index: number, keepBoardPoints: boolean) {
    let i = index;
    if (folder) while (i < list.length && (await hasLabel(folder, sampleStem(list[i].name)))) i++;
    if (i >= list.length) {
      setStatus({ kind: "ok", text: t("autoscore.label.batchDone") });
      return false;
    }
    setQueueIndex(i);
    loadFile(list[i], keepBoardPoints);
    return true;
  }

  function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setQueue(files);
    void openFromQueue(files, 0, false);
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
      if (hasNext) {
        const opened = await openFromQueue(queue, queueIndex + 1, true);
        if (!opened) setStatus({ kind: "ok", text: `${saved} ${t("autoscore.label.batchDone")}` });
      }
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
        undo();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function toImagePoint(clientX: number, clientY: number): Point | null {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm || !photo) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const { x, y } = pt.matrixTransform(ctm.inverse());
    return { x: Math.min(Math.max(x, 0), photo.width), y: Math.min(Math.max(y, 0), photo.height) };
  }

  /** Whether a press on the photo would place a new point right now. */
  const canPlace =
    calibration.length < 4 || (!!validFit && (!bull || refining || darts.length < MAX_DARTS));

  /** Adds `p` as whatever point comes next: base tap, bull, wire point or dart. */
  function placePoint(p: Point) {
    if (calibration.length < 4) setCalibration((c) => [...c, p]);
    else if (!validFit) return;
    else if (!bull) setBull(p);
    else if (refining) {
      const crossing = nearestCrossing(p, validFit.toImage);
      if (crossing !== null) setExtras((e) => [...e, { p, crossing }]);
    } else if (darts.length < MAX_DARTS) setDarts((d) => [...d, p]);
  }

  // A TAP places a point, on release: press and let go without moving (however long
  // the hold). Pressing and sliding on empty photo is a scroll — the browser takes the
  // gesture and sends pointercancel, or we see it move past TAP_SLOP — and places
  // nothing. Sliding on an existing point drags it instead (startDrag).
  const TAP_SLOP = 10; // CSS px a tap may wobble
  const [pending, setPending] = useState<Point | null>(null);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);

  function cancelPress() {
    press.current = null;
    setPending(null);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (press.current) return cancelPress(); // a second finger: not a tap
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || !canPlace) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    setPending(toImagePoint(e.clientX, e.clientY)); // preview while held
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (press.current?.id === e.pointerId && e.type === "pointerup") {
      const p = toImagePoint(e.clientX, e.clientY);
      if (p) placePoint(p);
    }
    if (press.current?.id === e.pointerId || e.type === "pointercancel") cancelPress();
    setDrag(null);
  }

  function startDrag(e: React.PointerEvent<HTMLDivElement>, target: DragTarget) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag(target);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const pr = press.current;
    if (pr && pr.id === e.pointerId && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > TAP_SLOP) {
      cancelPress(); // it moved: a scroll (or a mouse drag), not a tap
      return;
    }
    if (!drag) return;
    const p = toImagePoint(e.clientX, e.clientY);
    if (!p) return;
    const update = (list: Point[]) => list.map((q, i) => (i === drag.index ? p : q));
    if (drag.kind === "calibration") setCalibration(update);
    else if (drag.kind === "bull") setBull(p);
    else if (drag.kind === "extra") setExtras((list) => list.map((e, i) => (i === drag.index ? { ...e, p } : e)));
    else setDarts(update);
  }

  /** The point being dragged, for the magnifier. */
  const dragged: Point | null = !drag
    ? null
    : drag.kind === "calibration"
      ? (calibration[drag.index] ?? null)
      : drag.kind === "bull"
        ? bull
        : drag.kind === "extra"
          ? (extras[drag.index]?.p ?? null)
          : (darts[drag.index] ?? null);

  function changeZoom(next: number) {
    const vp = viewportRef.current;
    if (vp) {
      pendingCentre.current = {
        x: (vp.scrollLeft + vp.clientWidth / 2) / vp.scrollWidth,
        y: (vp.scrollTop + vp.clientHeight / 2) / vp.scrollHeight,
      };
    }
    setZoomIndex(Math.min(Math.max(next, 0), ZOOM_LEVELS.length - 1));
  }

  function undo() {
    if (refining && extras.length > 0) setExtras((e) => e.slice(0, -1));
    else if (darts.length > 0) setDarts((d) => d.slice(0, -1));
    else if (extras.length > 0) setExtras((e) => e.slice(0, -1));
    else if (bull) setBull(null);
    else setCalibration((c) => c.slice(0, -1));
  }

  function resetBoardPoints() {
    setCalibration([]);
    setBull(null);
    setExtras([]);
    setRefining(false);
    setDarts([]);
  }

  function instruction(): string {
    if (!photo) return t("autoscore.noPhoto");
    if (calibration.length < 4) {
      const step = CALIBRATION_STEPS[calibration.length];
      return t("autoscore.tapCalibration", {
        n: calibration.length + 1,
        between: step.between,
        position: t(`autoscore.positions.${step.position}`),
      });
    }
    if (fit === "invalid") return t("autoscore.invalidCalibration");
    if (!bull) return t("autoscore.tapBull");
    if (refining) return t("autoscore.refineHint");
    if (darts.length < MAX_DARTS) return t("autoscore.tapDart", { n: darts.length + 1 });
    return t("autoscore.done");
  }

  function instructionHint(): string | undefined {
    if (calibration.length < 4) return t("autoscore.calibrateHint");
    if (validFit?.rmsMm != null) {
      return t("autoscore.fitQuality", { mm: validFit.rmsMm.toFixed(1), n: 5 + extras.length });
    }
    return undefined;
  }

  const total = hits.reduce((sum, h) => sum + h.value, 0);
  const handleR = 9 * unit;
  const stroke = 2 * unit;

  /** Every draggable point, with its grab radius in CSS px. */
  const grabTargets: { key: string; p: Point; target: DragTarget; radius: number }[] = [
    ...calibration.map((p, i) => ({ key: `c${i}`, p, target: { kind: "calibration" as const, index: i }, radius: 22 })),
    ...(bull ? [{ key: "b", p: bull, target: { kind: "bull" as const, index: 0 }, radius: 22 }] : []),
    ...extras.map((e, i) => ({ key: `x${i}`, p: e.p, target: { kind: "extra" as const, index: i }, radius: 13 })),
    ...darts.map((p, i) => ({ key: `d${i}`, p, target: { kind: "dart" as const, index: i }, radius: 22 })),
  ];

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("autoscore.title")}</h1>
      <p className="mt-1 text-sm text-slate-400">
        {t("autoscore.subtitle")}{" "}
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
      {!photo && <InstructionBox text={instruction()} />}

      {photo && (
        <>
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => changeZoom(zoomIndex - 1)}
              disabled={zoomIndex === 0}
              className="h-9 w-9 rounded-lg border border-slate-700 bg-slate-900 text-lg text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
              aria-label={t("autoscore.zoomOut")}
            >
              −
            </button>
            <span className="w-12 text-center text-sm tabular-nums text-slate-300">{zoom}×</span>
            <button
              onClick={() => changeZoom(zoomIndex + 1)}
              disabled={zoomIndex === ZOOM_LEVELS.length - 1}
              className="h-9 w-9 rounded-lg border border-slate-700 bg-slate-900 text-lg text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
              aria-label={t("autoscore.zoomIn")}
            >
              +
            </button>
            <span className="ml-auto text-xs text-slate-500">{t("autoscore.dragHint")}</span>
          </div>

          <div
            ref={viewportRef}
            className="mt-2 max-h-[70vh] overflow-auto rounded-xl border border-slate-700 bg-black"
          >
            <div
              ref={canvasRef}
              className="relative"
              style={{ width: `${zoom * 100}%` }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <img ref={imgRef} src={photo.url} alt="" className="block h-auto w-full select-none" draggable={false} />
              <svg
                ref={svgRef}
                viewBox={`0 0 ${photo.width} ${photo.height}`}
                className="absolute inset-0 h-full w-full"
              >
                {crop && (crop.size < photo.width || crop.size < photo.height) && (
                  // Shade what the model will never see: everything outside the centre square.
                  <path
                    d={`M0 0H${photo.width}V${photo.height}H0Z M${crop.x} ${crop.y}h${crop.size}v${crop.size}h${-crop.size}Z`}
                    fillRule="evenodd"
                    fill="rgb(0 0 0 / 0.5)"
                    pointerEvents="none"
                  />
                )}
                {overlay && (
                  <g fill="none" stroke="rgb(34 211 238 / 0.7)" strokeWidth={1.5 * unit} pointerEvents="none">
                    {overlay.rings.map((pts, i) => (
                      <polyline key={i} points={pts} />
                    ))}
                    {overlay.wires.map((w, i) => (
                      <line key={i} x1={w.from.x} y1={w.from.y} x2={w.to.x} y2={w.to.y} />
                    ))}
                    {overlay.numbers.map(({ n, at }) => (
                      <text
                        key={n}
                        x={at.x}
                        y={at.y}
                        fill="rgb(34 211 238)"
                        stroke="black"
                        strokeWidth={3 * unit}
                        paintOrder="stroke"
                        fontSize={13 * unit}
                        fontWeight={700}
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        {n}
                      </text>
                    ))}
                  </g>
                )}
                {overlay && refining && (
                  // Targets for extra points: where the fit expects each wire crossing.
                  <g pointerEvents="none" fill="none" stroke="rgb(250 204 21 / 0.8)" strokeWidth={1.5 * unit}>
                    {overlay.crossings.map((c, k) => (
                      <circle key={k} cx={c.x} cy={c.y} r={6 * unit} strokeDasharray={`${3 * unit} ${2 * unit}`} />
                    ))}
                  </g>
                )}

                {calibration.map((p, i) => (
                  <Handle key={`c${i}`} p={p} label={String(i + 1)} colour="rgb(250 204 21)" r={handleR} stroke={stroke} unit={unit} />
                ))}
                {bull && <Handle p={bull} label="B" colour="rgb(250 204 21)" r={handleR} stroke={stroke} unit={unit} />}
                {extras.map((e, i) => (
                  <Handle key={`x${i}`} p={e.p} label="" colour="rgb(250 204 21)" r={handleR * 0.6} stroke={stroke} unit={unit} />
                ))}
                {darts.map((p, i) => (
                  <Handle
                    key={`d${i}`}
                    p={p}
                    label={hits[i] ? displayLabel(hits[i], t) : String(i + 1)}
                    colour="rgb(244 63 94)"
                    r={handleR}
                    stroke={stroke}
                    unit={unit}
                  />
                ))}
                {pending && (
                  // Held but not released yet: placed on release, gone if the finger slides.
                  <g pointerEvents="none" stroke="white" strokeWidth={stroke}>
                    <circle cx={pending.x} cy={pending.y} r={handleR} fill="none" strokeDasharray={`${3 * unit} ${2 * unit}`} />
                    <line x1={pending.x - handleR} y1={pending.y} x2={pending.x + handleR} y2={pending.y} strokeWidth={stroke / 2} />
                    <line x1={pending.x} y1={pending.y - handleR} x2={pending.x} y2={pending.y + handleR} strokeWidth={stroke / 2} />
                  </g>
                )}
              </svg>
              {/* Grab areas are HTML, not SVG: Chrome ignores touch-action on shapes inside
                  an <svg>, so an SVG grab area would let the browser turn a drag into a
                  scroll (pointercancel) a few moves in. Off these, a slide scrolls the photo. */}
              {grabTargets.map(({ key, p, target, radius }) => (
                <div
                  key={key}
                  className="absolute rounded-full"
                  style={{
                    left: p.x / unit - radius,
                    top: p.y / unit - radius,
                    width: radius * 2,
                    height: radius * 2,
                    touchAction: "none",
                    cursor: drag ? "grabbing" : "grab",
                  }}
                  onPointerDown={(e) => startDrag(e, target)}
                />
              ))}
              {dragged && <Loupe photo={photo} p={dragged} unit={unit} />}
            </div>
          </div>

          <InstructionBox text={instruction()} hint={instructionHint()} error={fit === "invalid"} />

          <div className="mt-3 rounded-xl border border-slate-700 bg-slate-900 p-4">
            <div className="grid grid-cols-4 gap-2 text-center">
              {Array.from({ length: MAX_DARTS }, (_, i) => (
                <div key={i} className="rounded-lg bg-slate-800 px-2 py-2">
                  <div className="text-xs text-slate-400">{t("autoscore.dart", { n: i + 1 })}</div>
                  <div className="text-lg font-semibold tabular-nums text-white">
                    {hits[i] ? displayLabel(hits[i], t) : "–"}
                  </div>
                  {hits[i] && <div className="text-xs tabular-nums text-slate-400">{hits[i].value}</div>}
                </div>
              ))}
              <div className="rounded-lg bg-cyan-500/10 px-2 py-2">
                <div className="text-xs text-cyan-300">{t("autoscore.total")}</div>
                <div className="text-2xl font-bold tabular-nums text-cyan-200">{hits.length ? total : "–"}</div>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={undo}
              disabled={calibration.length === 0}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              ↶ {t("autoscore.undo")}
            </button>
            <button
              onClick={() => setDarts([])}
              disabled={darts.length === 0}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              {t("autoscore.clearDarts")}
            </button>
            <button
              onClick={() => setRefining((r) => !r)}
              disabled={!validFit || !bull}
              className={`rounded-lg border px-3 py-1.5 text-sm transition disabled:opacity-40 ${
                refining
                  ? "border-amber-400/60 bg-amber-400/15 text-amber-200 hover:bg-amber-400/25"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
              }`}
            >
              {refining ? `✓ ${t("autoscore.refineDone")}` : `＋ ${t("autoscore.refine")}`}
              {extras.length > 0 && ` (${extras.length})`}
            </button>
            <button
              onClick={resetBoardPoints}
              disabled={calibration.length === 0}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              {t("autoscore.recalibrate")}
            </button>
          </div>
        </>
      )}

      {!canLabel && (
        <section className="mt-6 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4">
          <h2 className="text-base font-semibold text-violet-200">{t("autoscore.label.title")}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {window.isSecureContext
              ? t("autoscore.label.unsupportedBrowser")
              : t("autoscore.label.unsupportedInsecure", {
                  url: `http://localhost:${window.location.port}${window.location.pathname}#/autoscore`,
                })}
          </p>
        </section>
      )}

      {canLabel && (
        <section className="mt-6 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4">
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
              <span className="text-xs text-slate-400">
                {photo.stem}
                {queue.length > 1 && ` · ${t("autoscore.label.progress", { n: queueIndex + 1, total: queue.length })}`}
              </span>
            )}
          </div>
          {photo && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={() => void saveLabels()}
                disabled={!canSave}
                className="rounded-lg border border-violet-500/50 bg-violet-500/20 px-3 py-1.5 text-sm font-medium text-violet-100 transition hover:bg-violet-500/30 disabled:opacity-40"
              >
                💾 {hasNext ? t("autoscore.label.saveNext") : t("autoscore.label.save")}
              </button>
              {hasNext && (
                <button
                  onClick={() => void openFromQueue(queue, queueIndex + 1, true)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800"
                >
                  {t("autoscore.label.skip")} →
                </button>
              )}
              <span className="text-xs text-slate-500">{t("autoscore.label.keys")}</span>
            </div>
          )}
          {pointOutsideCrop && (
            <p className="mt-2 text-xs text-red-300">{t("autoscore.label.outsideCrop")}</p>
          )}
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
      )}
    </main>
  );
}

function InstructionBox({ text, hint, error }: { text: string; hint?: string; error?: boolean }) {
  return (
    <div
      className={`mt-3 rounded-xl border px-3 py-2 text-sm ${
        error ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-slate-700 bg-slate-900 text-slate-200"
      }`}
    >
      {text}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </div>
  );
}

/**
 * Magnified view of the photo around `p`, shown above the dragged point so the
 * finger does not hide the spot being placed. Positioned in the zoomed canvas's
 * CSS pixels (photo px ÷ unit).
 */
function Loupe({ photo, p, unit }: { photo: Photo; p: Point; unit: number }) {
  const scale = Math.min(4 / unit, LOUPE_MAX_SCALE); // CSS px per photo px inside the loupe
  const sx = p.x / unit;
  const sy = p.y / unit;
  const above = sy - LOUPE_SIZE - 40;
  const half = LOUPE_SIZE / 2;
  return (
    <div
      className="pointer-events-none absolute z-10 overflow-hidden rounded-full border-2 border-white/80 bg-black shadow-xl"
      style={{
        width: LOUPE_SIZE,
        height: LOUPE_SIZE,
        left: sx - half,
        top: above >= 0 ? above : sy + 40,
      }}
    >
      <img
        src={photo.url}
        alt=""
        className="absolute max-w-none select-none"
        style={{
          width: photo.width * scale,
          height: photo.height * scale,
          left: half - p.x * scale,
          top: half - p.y * scale,
        }}
        draggable={false}
      />
      <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-rose-500/80" />
      <div className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-rose-500/80" />
    </div>
  );
}

function displayLabel(hit: DartHit, t: (key: string) => string): string {
  return hit.label === "Miss" ? t("autoscore.miss") : hit.label;
}

/** A point's marker. Visual only: its grab area is an HTML div (see grabTargets). */
function Handle({
  p,
  label,
  colour,
  r,
  stroke,
  unit,
}: {
  p: Point;
  label: string;
  colour: string;
  r: number;
  stroke: number;
  unit: number;
}) {
  return (
    <g pointerEvents="none">
      <circle cx={p.x} cy={p.y} r={r} fill="none" stroke={colour} strokeWidth={stroke} />
      {/* Crosshair — the exact point is its centre, not the label. */}
      <line x1={p.x - r} y1={p.y} x2={p.x + r} y2={p.y} stroke={colour} strokeWidth={stroke / 2} />
      <line x1={p.x} y1={p.y - r} x2={p.x} y2={p.y + r} stroke={colour} strokeWidth={stroke / 2} />
      <text
        x={p.x + r + 4 * unit}
        y={p.y - r - 4 * unit}
        fill={colour}
        stroke="black"
        strokeWidth={3 * unit}
        paintOrder="stroke"
        fontSize={14 * unit}
        fontWeight={700}
        pointerEvents="none"
      >
        {label}
      </text>
    </g>
  );
}
