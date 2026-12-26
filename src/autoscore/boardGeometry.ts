// Board geometry for auto-scoring: maps a point in a photo to board millimetres
// (via a homography from four tapped reference points) and scores it.
//
// Board coordinates are millimetres from the centre of the bull, x to the right,
// y DOWN (same orientation as the image), so the 20 sits at negative y.

export type Point = { x: number; y: number };
export type DartHit = { label: string; value: number; isDouble: boolean };

/** Sector numbers clockwise from the top. */
export const SECTOR_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

/** Radii in mm from the centre of the board (standard regulation sizes). */
export const BOARD_RADII = {
  bull: 6.35,
  outerBull: 15.9,
  tripleIn: 99,
  tripleOut: 107,
  doubleIn: 162,
  doubleOut: 170,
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

/**
 * Solves the homography that maps each `src[i]` onto `dst[i]` (four pairs) and
 * returns it as a point mapper. Throws when the points are degenerate (three
 * of them on one line, or two the same).
 */
function solveHomography(src: Point[], dst: Point[]): (p: Point) => Point {
  if (src.length !== 4 || dst.length !== 4) throw new Error("Four reference points are required");
  const m: number[][] = [];
  src.forEach(({ x, y }, i) => {
    const { x: u, y: v } = dst[i];
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    m.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  // Gauss-Jordan elimination with partial pivoting on the 8×9 augmented matrix.
  for (let c = 0; c < 8; c++) {
    let pivot = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    if (Math.abs(m[pivot][c]) < 1e-12) throw new Error("Reference points are not usable");
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  const h = m.map((row, i) => row[8] / row[i]);
  if (h.some((v) => !Number.isFinite(v))) throw new Error("Reference points are not usable");
  return ({ x, y }) => {
    const w = h[6] * x + h[7] * y + 1;
    return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
  };
}

/** Returns a function that maps an image point to board millimetres. */
export function createBoardMapper(taps: Point[]): (p: Point) => Point {
  return solveHomography(taps, REFERENCE_POINTS);
}

/** The inverse: maps board millimetres to an image point (for drawing the board over the photo). */
export function createImageMapper(taps: Point[]): (p: Point) => Point {
  return solveHomography(REFERENCE_POINTS, taps);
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
