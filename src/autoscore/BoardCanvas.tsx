import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "../hooks/useTranslation";
import { BOARD_RADII, SECTOR_ORDER, boardPointAt, crossingPoint, type Point } from "./boardGeometry";
import type { Crop } from "./labels";
import { displayLabel, type BoardPoints, type DragTarget, type Photo } from "./useBoardPoints";

/**
 * The photo with its zoom bar, the board drawn over it, and every point as a
 * draggable marker. Gestures: a tap places the next point on release; a slide
 * on empty photo scrolls natively; a slide on a point drags it with a magnifier.
 * With a mouse: Ctrl + wheel zooms around the cursor, middle button drags the photo.
 *
 * Its key decides when zoom and scroll start fresh: `photo.url` for every photo,
 * the photo size to keep the view across a batch of same-size photos.
 */

/** Magnifier shown while dragging: diameter in CSS px, and its cap in CSS px per photo px. */
const LOUPE_SIZE = 128;
const LOUPE_MAX_SCALE = 3;
/** Steps for the − / + buttons; Ctrl + wheel zooms smoothly in between. */
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 6, 8];
const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
// CSS px a tap may wobble: a finger needs room, a mouse does not — and on the PC a
// small nudge of a point should drag it right away.
const TAP_SLOP = { touch: 10, mouse: 3 };

/** Board outline drawn over the photo once it is calibrated. */
const RING_RADII = [
  BOARD_RADII.bull,
  BOARD_RADII.outerBull,
  BOARD_RADII.tripleIn,
  BOARD_RADII.tripleOut,
  BOARD_RADII.doubleIn,
  BOARD_RADII.doubleOut,
];

export default function BoardCanvas({
  photo,
  board,
  crop,
  imgRef,
  maxHeightClass = "max-h-[70vh]",
}: {
  photo: Photo;
  board: BoardPoints;
  /** Shades everything outside this square (the training crop). */
  crop?: Crop | null;
  imgRef?: RefObject<HTMLImageElement | null>;
  maxHeightClass?: string;
}) {
  const { t } = useTranslation();
  const { calibration, bull, extras, darts, refining, validFit, hits } = board;
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<DragTarget | null>(null);
  const [renderedWidth, setRenderedWidth] = useState(1);
  const [pending, setPending] = useState<Point | null>(null);
  // A press in progress. `target` is set when it started on an existing point:
  // released in place it still places a NEW point (darts often land right next
  // to another point — a bullseye sits on the bull marker), slid it drags.
  const press = useRef<{ id: number; x: number; y: number; slop: number; target?: DragTarget } | null>(null);
  // While dragging: point minus finger, in photo px, so the point keeps its
  // distance from the finger instead of jumping under it.
  const dragOffset = useRef<Point>({ x: 0, y: 0 });

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // After a zoom change: the content point (as a fraction of the content) that
  // must end up at viewport position (vx, vy) — the centre for the buttons, the
  // mouse for Ctrl + wheel, so the spot under the cursor stays put.
  const pendingAnchor = useRef<{ fx: number; fy: number; vx: number; vy: number } | null>(null);
  // Middle-mouse pan in progress: where it started, and the scroll position then.
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const [panning, setPanning] = useState(false);

  // Track the photo's on-screen width so handles keep a constant screen size.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setRenderedWidth(entry.contentRect.width || 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const a = pendingAnchor.current;
    if (!vp || !a) return;
    vp.scrollLeft = a.fx * vp.scrollWidth - a.vx;
    vp.scrollTop = a.fy * vp.scrollHeight - a.vy;
    pendingAnchor.current = null;
  }, [zoom]);

  /** Zooms to `next`, keeping the content under viewport position (vx, vy) in place. */
  function zoomTo(next: number, vx?: number, vy?: number) {
    const vp = viewportRef.current;
    const clamped = Math.min(Math.max(next, MIN_ZOOM), MAX_ZOOM);
    if (vp) {
      const x = vx ?? vp.clientWidth / 2;
      const y = vy ?? vp.clientHeight / 2;
      pendingAnchor.current = {
        fx: (vp.scrollLeft + x) / vp.scrollWidth,
        fy: (vp.scrollTop + y) / vp.scrollHeight,
        vx: x,
        vy: y,
      };
    }
    setZoom(clamped);
  }

  // Ctrl + wheel zooms around the mouse. A native listener, because React's wheel
  // handler is passive and could not stop the browser zooming the whole page.
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    function onWheel(e: WheelEvent) {
      if (!e.ctrlKey || !vp) return;
      e.preventDefault();
      // Pixel deltas from a mouse wheel are ~100 a notch; trackpad pinches are small.
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const rect = vp.getBoundingClientRect();
      const next = zoomRef.current * Math.exp(-delta / 400);
      zoomRef.current = Math.min(Math.max(next, MIN_ZOOM), MAX_ZOOM);
      zoomTo(next, e.clientX - rect.left, e.clientY - rect.top);
    }
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
    // Registered once: zoomTo only reads refs and the state setter.
  }, []);

  // Middle mouse: hold and drag to move the zoomed photo, like a finger on a phone.
  // Runs in the capture phase so a press over a point does not start a drag.
  function handlePanDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse" || e.button !== 1) return;
    const vp = viewportRef.current;
    if (!vp) return;
    e.preventDefault();
    e.stopPropagation();
    vp.setPointerCapture(e.pointerId);
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: vp.scrollTop };
    setPanning(true);
  }

  function handlePanMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    const vp = viewportRef.current;
    if (!p || p.id !== e.pointerId || !vp) return;
    e.stopPropagation();
    vp.scrollLeft = p.left - (e.clientX - p.x);
    vp.scrollTop = p.top - (e.clientY - p.y);
  }

  function handlePanUp(e: React.PointerEvent<HTMLDivElement>) {
    if (pan.current?.id !== e.pointerId) return;
    e.stopPropagation();
    pan.current = null;
    setPanning(false);
  }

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
  const unit = photo.width / renderedWidth;

  function toImagePoint(clientX: number, clientY: number): Point | null {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const { x, y } = pt.matrixTransform(ctm.inverse());
    return { x: Math.min(Math.max(x, 0), photo.width), y: Math.min(Math.max(y, 0), photo.height) };
  }

  // A TAP places a point, on release: press and let go without moving (however long
  // the hold), also on top of an existing point. Pressing and sliding on empty photo
  // is a scroll — the browser takes the gesture and sends pointercancel, or we see it
  // move past TAP_SLOP — and places nothing. Sliding on an existing point drags it.
  function slopFor(e: React.PointerEvent) {
    return e.pointerType === "mouse" ? TAP_SLOP.mouse : TAP_SLOP.touch;
  }

  function cancelPress() {
    press.current = null;
    setPending(null);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (press.current) return cancelPress(); // a second finger: not a tap
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || !board.canPlace) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, slop: slopFor(e) };
    setPending(toImagePoint(e.clientX, e.clientY)); // preview while held
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (press.current?.id === e.pointerId && e.type === "pointerup" && board.canPlace) {
      const p = toImagePoint(e.clientX, e.clientY);
      if (p) board.placePoint(p);
    }
    if (press.current?.id === e.pointerId || e.type === "pointercancel") cancelPress();
    setDrag(null);
  }

  /** A press on an existing point: a tap or a drag, decided by whether it moves. */
  function pressPoint(e: React.PointerEvent<HTMLDivElement>, target: DragTarget) {
    e.stopPropagation();
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, slop: slopFor(e), target };
    if (board.canPlace) setPending(toImagePoint(e.clientX, e.clientY));
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const pr = press.current;
    if (pr && pr.id === e.pointerId && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > pr.slop) {
      cancelPress(); // it moved: not a tap
      if (pr.target) {
        // ...and it started on a point: drag that point.
        const start = toImagePoint(pr.x, pr.y);
        const point = board.pointAt(pr.target);
        dragOffset.current = start && point ? { x: point.x - start.x, y: point.y - start.y } : { x: 0, y: 0 };
        setDrag(pr.target);
      } else {
        return; // a scroll (or a mouse drag on empty photo)
      }
    }
    const target = drag ?? (press.current ? null : pr?.target);
    if (!target) return;
    const p = toImagePoint(e.clientX, e.clientY);
    if (!p) return;
    const o = dragOffset.current;
    board.movePoint(target, {
      x: Math.min(Math.max(p.x + o.x, 0), photo.width),
      y: Math.min(Math.max(p.y + o.y, 0), photo.height),
    });
  }

  /** The buttons step through ZOOM_LEVELS from wherever Ctrl + wheel left the zoom. */
  function stepZoom(direction: 1 | -1) {
    const next =
      direction > 0
        ? ZOOM_LEVELS.find((z) => z > zoom + 0.01)
        : [...ZOOM_LEVELS].reverse().find((z) => z < zoom - 0.01);
    if (next !== undefined) zoomTo(next);
  }

  /** The point being dragged, for the magnifier. */
  const dragged = drag ? board.pointAt(drag) : null;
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
    <>
      <div className="mt-3 flex items-center gap-2">
        <button
          onClick={() => stepZoom(-1)}
          disabled={zoom <= MIN_ZOOM + 0.01}
          className="h-9 w-9 rounded-lg border border-slate-700 bg-slate-900 text-lg text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
          aria-label={t("autoscore.zoomOut")}
        >
          −
        </button>
        <span className="w-12 text-center text-sm tabular-nums text-slate-300">
          {Number.isInteger(Math.round(zoom * 10) / 10) ? Math.round(zoom) : zoom.toFixed(1)}×
        </span>
        <button
          onClick={() => stepZoom(1)}
          disabled={zoom >= MAX_ZOOM - 0.01}
          className="h-9 w-9 rounded-lg border border-slate-700 bg-slate-900 text-lg text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
          aria-label={t("autoscore.zoomIn")}
        >
          +
        </button>
        <span className="ml-auto text-xs text-slate-500 pointer-fine:hidden">{t("autoscore.dragHint")}</span>
        <span className="ml-auto hidden text-xs text-slate-500 pointer-fine:inline">{t("autoscore.mouseHint")}</span>
      </div>

      <div
        ref={viewportRef}
        className={`mt-2 ${maxHeightClass} overflow-auto rounded-xl border border-slate-700 bg-black ${panning ? "cursor-grabbing" : ""}`}
        onPointerDownCapture={handlePanDown}
        onPointerMoveCapture={handlePanMove}
        onPointerUpCapture={handlePanUp}
        onPointerCancelCapture={handlePanUp}
        // Windows Chrome/Edge start autoscroll on a middle press; this stops it.
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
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
          <svg ref={svgRef} viewBox={`0 0 ${photo.width} ${photo.height}`} className="absolute inset-0 h-full w-full">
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
              onPointerDown={(e) => pressPoint(e, target)}
            />
          ))}
          {dragged && <Loupe photo={photo} p={dragged} unit={unit} />}
        </div>
      </div>
    </>
  );
}

/** Undo · clear darts · extra wire points · redo board points. */
export function BoardTools({ board }: { board: BoardPoints }) {
  const { t } = useTranslation();
  const { calibration, darts, validFit, bull, refining, extras } = board;
  const plain =
    "rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 transition hover:bg-slate-800 disabled:opacity-40";
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button onClick={board.undo} disabled={calibration.length === 0} className={plain}>
        ↶ {t("autoscore.undo")}
      </button>
      <button onClick={() => board.setDarts([])} disabled={darts.length === 0} className={plain}>
        {t("autoscore.clearDarts")}
      </button>
      <button
        onClick={() => board.setRefining((r) => !r)}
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
      <button onClick={board.resetBoardPoints} disabled={calibration.length === 0} className={plain}>
        {t("autoscore.recalibrate")}
      </button>
    </div>
  );
}

export function InstructionBox({ text, hint, error }: { text: string; hint?: string; error?: boolean }) {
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
