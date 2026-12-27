import { useMemo, useState } from "react";
import {
  BULL_CENTRE,
  REFERENCE_POINTS,
  crossingPoint,
  fitBoard,
  nearestCrossing,
  scoreBoardPoint,
  type BoardFit,
  type BoardPair,
  type DartHit,
  type Point,
} from "./boardGeometry";

/**
 * Everything tapped on one photo — the four base board points, the bull, extra
 * wire points and the dart tips — plus the board fit and scores derived from
 * them. Shared by the photo test page and the dart counter's camera screen.
 * All points are in the photo's own pixels (naturalWidth × naturalHeight).
 */

export type Photo = { url: string; width: number; height: number; stem: string };
export type DragTarget = { kind: "calibration" | "bull" | "extra" | "dart"; index: number };
/** An extra wire point: where it was tapped, and which of the 20 crossings it stands for. */
export type ExtraPoint = { p: Point; crossing: number };
/** The board points alone — what carries over from one photo to the next. */
export type SavedBoard = { width: number; height: number; calibration: Point[]; bull: Point | null; extras: ExtraPoint[] };

export const MAX_DARTS = 3;

export const CALIBRATION_STEPS = [
  { between: "5 / 20", position: "top" },
  { between: "13 / 6", position: "right" },
  { between: "17 / 3", position: "bottom" },
  { between: "8 / 11", position: "left" },
] as const;

type T = (key: string, vars?: Record<string, string | number>) => string;

export function displayLabel(hit: DartHit, t: T): string {
  return hit.label === "Miss" ? t("autoscore.miss") : hit.label;
}

/** What to tap next, shown below the photo. */
export function boardInstruction(board: BoardPoints, t: T, hasPhoto: boolean): { text: string; hint?: string; error?: boolean } {
  const { calibration, fit, validFit, bull, refining, darts, extras } = board;
  if (!hasPhoto) return { text: t("autoscore.noPhoto") };
  if (calibration.length < 4) {
    const step = CALIBRATION_STEPS[calibration.length];
    return {
      text: t("autoscore.tapCalibration", {
        n: calibration.length + 1,
        between: step.between,
        position: t(`autoscore.positions.${step.position}`),
      }),
      hint: t("autoscore.calibrateHint"),
    };
  }
  if (fit === "invalid") return { text: t("autoscore.invalidCalibration"), error: true };
  const hint =
    validFit?.rmsMm != null ? t("autoscore.fitQuality", { mm: validFit.rmsMm.toFixed(1), n: 5 + extras.length }) : undefined;
  if (!bull) return { text: t("autoscore.tapBull"), hint };
  if (refining) return { text: t("autoscore.refineHint"), hint };
  if (darts.length < MAX_DARTS) return { text: t("autoscore.tapDart", { n: darts.length + 1 }), hint };
  return { text: t("autoscore.done"), hint };
}

export function useBoardPoints() {
  const [calibration, setCalibration] = useState<Point[]>([]);
  const [bull, setBull] = useState<Point | null>(null);
  const [extras, setExtras] = useState<ExtraPoint[]>([]);
  const [refining, setRefining] = useState(false);
  const [darts, setDarts] = useState<Point[]>([]);

  // The board fit: the four base taps, plus the bull and any extra wire points.
  // More points → a least-squares fit, so single tap errors average out.
  const fit: BoardFit | "invalid" | null = useMemo(() => {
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

  const hits: DartHit[] = useMemo(
    () => (validFit ? darts.map((p) => scoreBoardPoint(validFit.toBoard(p))) : []),
    [validFit, darts],
  );

  // Where the four board points sit according to the fit — what training labels record.
  const fittedBoardPoints = useMemo(() => (validFit ? REFERENCE_POINTS.map(validFit.toImage) : null), [validFit]);

  /** Whether a tap on the photo would place a new point right now. */
  const canPlace = calibration.length < 4 || (!!validFit && (!bull || refining || darts.length < MAX_DARTS));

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

  function movePoint(target: DragTarget, p: Point) {
    const update = (list: Point[]) => list.map((q, i) => (i === target.index ? p : q));
    if (target.kind === "calibration") setCalibration(update);
    else if (target.kind === "bull") setBull(p);
    else if (target.kind === "extra") setExtras((list) => list.map((e, i) => (i === target.index ? { ...e, p } : e)));
    else setDarts(update);
  }

  function pointAt(target: DragTarget): Point | null {
    if (target.kind === "calibration") return calibration[target.index] ?? null;
    if (target.kind === "bull") return bull;
    if (target.kind === "extra") return extras[target.index]?.p ?? null;
    return darts[target.index] ?? null;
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

  /**
   * Prepares for a new photo: darts always go, board points stay only when
   * `keep` is a board saved for a photo of the same size.
   */
  function startPhoto(width: number, height: number, keep: SavedBoard | null) {
    const usable = keep && keep.width === width && keep.height === height && keep.calibration.length === 4;
    setCalibration(usable ? keep.calibration : []);
    setBull(usable ? keep.bull : null);
    setExtras(usable ? keep.extras : []);
    setRefining(false);
    setDarts([]);
    return !!usable;
  }

  function saved(width: number, height: number): SavedBoard | null {
    return calibration.length === 4 ? { width, height, calibration, bull, extras } : null;
  }

  return {
    calibration,
    bull,
    extras,
    refining,
    setRefining,
    darts,
    setDarts,
    fit,
    validFit,
    hits,
    fittedBoardPoints,
    canPlace,
    placePoint,
    movePoint,
    pointAt,
    undo,
    resetBoardPoints,
    startPhoto,
    saved,
  };
}

export type BoardPoints = ReturnType<typeof useBoardPoints>;
