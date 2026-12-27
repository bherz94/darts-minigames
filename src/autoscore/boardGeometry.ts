// Board geometry for auto-scoring: maps a point in a photo to board millimetres
// (via a homography from four tapped reference points) and scores it.
//
// Board coordinates are millimetres from the centre of the bull, x to the right,
// y DOWN (same orientation as the image), so the 20 sits at negative y.

export type Point = { x: number; y: number };
export type DartHit = { label: string; value: number; isDouble: boolean };

/** Sector numbers clockwise from the top. */
export const SECTOR_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

/**
 * Assumed wire thickness. Regulation boards don't fix it; ~1 mm is typical, and
 * thin-wire boards come in a little under.
 */
export const WIRE_MM = 1;

/**
 * Scoring boundaries in mm from the centre of the board, taken at the CENTRE
 * of each wire — a dart lands on one side of the wire or the other.
 *
 * The regulation sizes are measured to the OUTSIDE of the double and treble
 * wires (170 and 107 mm), and the 8 mm ring widths and the bull diameters
 * (12.7 / 31.8 mm) are INSIDE the wires. So each ring's inner wire sits a full
 * wire thickness further in than "170 − 8" suggests. Using 162 / 99 drew the
 * inner edges of both rings ~1.5 mm too far out on a real board.
 */
export const BOARD_RADII = {
  bull: 12.7 / 2 + WIRE_MM / 2,
  outerBull: 31.8 / 2 + WIRE_MM / 2,
  tripleIn: 107 - WIRE_MM - 8 - WIRE_MM / 2,
  tripleOut: 107 - WIRE_MM / 2,
  doubleIn: 170 - WIRE_MM - 8 - WIRE_MM / 2,
  doubleOut: 170 - WIRE_MM / 2,
} as const;

const R = BOARD_RADII;

/** Board point at a polar position: `deg` clockwise from straight up. */
export function boardPointAt(radiusMm: number, deg: number): Point {
  const a = (deg * Math.PI) / 180;
  return { x: radiusMm * Math.sin(a), y: -radiusMm * Math.cos(a) };
}

/**
 * Where the four calibration taps go, in tap order: the outer edge of the
 * double ring, on the wire between 5|20 (top), 13|6 (right), 17|3 (bottom)
 * and 8|11 (left).
 */
export const REFERENCE_ANGLES = [-9, 81, 171, 261] as const;
export const REFERENCE_POINTS: Point[] = REFERENCE_ANGLES.map((deg) => boardPointAt(R.doubleOut, deg));

/** The bull centre — the easiest point on the board to tap precisely. */
export const BULL_CENTRE: Point = { x: 0, y: 0 };

/**
 * The 20 places where a sector wire meets the outer edge of the double ring.
 * Crossing k sits at k·18° − 9°, so 0 = 5|20, 5 = 13|6, 10 = 17|3, 15 = 8|11 —
 * the four REFERENCE_POINTS are crossings 0, 5, 10 and 15.
 */
export function crossingPoint(k: number): Point {
  return boardPointAt(R.doubleOut, k * 18 - 9);
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

function mul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9) as Mat3;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out;
}

/**
 * Hartley normalisation: moves the points' centroid to the origin and scales
 * their mean distance to √2. Without it, pixel coordinates in the thousands
 * make the least-squares system badly conditioned.
 */
function normalisation(pts: Point[]): { forward: Mat3; inverse: Mat3 } {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length;
  if (!(d > 0)) throw new Error("Reference points are not usable");
  const s = Math.SQRT2 / d;
  return {
    forward: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1],
    inverse: [1 / s, 0, cx, 0, 1 / s, cy, 0, 0, 1],
  };
}

function apply3(h: Mat3, { x, y }: Point): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

/**
 * Fits the homography mapping each `src[i]` onto `dst[i]`. With exactly four
 * pairs it passes through all of them; with more it is the least-squares best
 * fit, so small errors in individual taps average out instead of skewing the
 * whole board. Throws when the points cannot define one (fewer than four
 * distinct points, or three of four on one line).
 */
function fitHomography(src: Point[], dst: Point[]): Mat3 {
  if (src.length < 4 || src.length !== dst.length) throw new Error("At least four point pairs are required");
  const ns = normalisation(src);
  const nd = normalisation(dst);
  // Normal equations (AᵀA)h = Aᵀb of the DLT system with h₈ fixed at 1.
  const ata = Array.from({ length: 8 }, () => new Array<number>(9).fill(0));
  src.forEach((p, i) => {
    const { x, y } = apply3(ns.forward, p);
    const { x: u, y: v } = apply3(nd.forward, dst[i]);
    for (const [row, rhs] of [
      [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
      [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
    ] as [number[], number][]) {
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) ata[r][c] += row[r] * row[c];
        ata[r][8] += row[r] * rhs;
      }
    }
  });
  // Gauss-Jordan elimination with partial pivoting on the 8×9 augmented matrix.
  const m = ata;
  for (let c = 0; c < 8; c++) {
    let pivot = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    if (Math.abs(m[pivot][c]) < 1e-9) throw new Error("Reference points are not usable");
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  const h = m.map((row, i) => row[8] / row[i]);
  const hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const full = mul3(nd.inverse, mul3(hn, ns.forward));
  if (full.some((v) => !Number.isFinite(v))) throw new Error("Reference points are not usable");
  return full;
}

/** One tapped point and the board position it stands for. */
export type BoardPair = { image: Point; board: Point };

export type BoardFit = {
  toBoard: (p: Point) => Point;
  toImage: (p: Point) => Point;
  /** RMS distance (mm) between where the taps land on the board and where they should be. Null with only four points, which always fit exactly. */
  rmsMm: number | null;
};

/** Fits the board to four or more tapped points. Throws if they cannot define a board. */
export function fitBoard(pairs: BoardPair[]): BoardFit {
  const image = pairs.map((p) => p.image);
  const board = pairs.map((p) => p.board);
  const toBoardH = fitHomography(image, board);
  const toImageH = fitHomography(board, image);
  const toBoard = (p: Point) => apply3(toBoardH, p);
  const rmsMm =
    pairs.length > 4
      ? Math.sqrt(
          pairs.reduce((s, { image: i, board: b }) => {
            const q = toBoard(i);
            return s + (q.x - b.x) ** 2 + (q.y - b.y) ** 2;
          }, 0) / pairs.length,
        )
      : null;
  return { toBoard, toImage: (p: Point) => apply3(toImageH, p), rmsMm };
}

/**
 * The wire crossing (0–19) a tap at `p` most likely means, judged against the
 * current fit; null if it is not clearly closer to one crossing than to its
 * neighbours.
 */
export function nearestCrossing(p: Point, toImage: (p: Point) => Point): number | null {
  const predicted = Array.from({ length: 20 }, (_, k) => toImage(crossingPoint(k)));
  let best = 0;
  let bestDist = Infinity;
  predicted.forEach((q, k) => {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestDist) {
      bestDist = d;
      best = k;
    }
  });
  const q = predicted[best];
  const neighbour = predicted[(best + 1) % 20];
  const spacing = Math.hypot(neighbour.x - q.x, neighbour.y - q.y);
  return bestDist < spacing / 2 ? best : null;
}

/** The four base taps alone. */
function basePairs(taps: Point[]): BoardPair[] {
  if (taps.length !== 4) throw new Error("Four reference points are required");
  return taps.map((image, i) => ({ image, board: REFERENCE_POINTS[i] }));
}

/** Returns a function that maps an image point to board millimetres (four base taps). */
export function createBoardMapper(taps: Point[]): (p: Point) => Point {
  return fitBoard(basePairs(taps)).toBoard;
}

/** The inverse: maps board millimetres to an image point (for drawing the board over the photo). */
export function createImageMapper(taps: Point[]): (p: Point) => Point {
  return fitBoard(basePairs(taps)).toImage;
}

/** Scores a point given in board millimetres. */
export function scoreBoardPoint({ x, y }: Point): DartHit {
  const r = Math.hypot(x, y);
  if (r <= R.bull) return { label: "Bull", value: 50, isDouble: true };
  if (r <= R.outerBull) return { label: "25", value: 25, isDouble: false };
  if (r > R.doubleOut) return { label: "Miss", value: 0, isDouble: false };
  const deg = (Math.atan2(x, -y) * 180) / Math.PI;
  const n = SECTOR_ORDER[Math.floor(((((deg + 9) % 360) + 360) % 360) / 18)];
  if (r >= R.doubleIn) return { label: `D${n}`, value: n * 2, isDouble: true };
  if (r >= R.tripleIn && r <= R.tripleOut) return { label: `T${n}`, value: n * 3, isDouble: false };
  return { label: `S${n}`, value: n, isDouble: false };
}
