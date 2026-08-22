const SINGLES = Array.from({ length: 20 }, (_, i) => i + 1);
const DOUBLES = Array.from({ length: 20 }, (_, i) => (i + 1) * 2);
const TREBLES = Array.from({ length: 20 }, (_, i) => (i + 1) * 3);

/** Everything one dart can score, including a miss. */
const ALL_DART_SCORES = [...new Set([0, ...SINGLES, ...DOUBLES, ...TREBLES, 25, 50])];

function getThreeDartCheckoutScores(): number[] {
  const finishingDarts = [...DOUBLES, 50];

  const checkoutScores = new Set<number>();

  for (const first of ALL_DART_SCORES) {
    for (const second of ALL_DART_SCORES) {
      for (const finish of finishingDarts) {
        const total = first + second + finish;
        if (total > 1 && total <= 170) {
          checkoutScores.add(total);
        }
      }
    }
  }

  return [...checkoutScores].sort((a, b) => a - b);
}

function getThreeDartTotals(): number[] {
  const totals = new Set<number>();

  for (const first of ALL_DART_SCORES) {
    for (const second of ALL_DART_SCORES) {
      for (const third of ALL_DART_SCORES) {
        totals.add(first + second + third);
      }
    }
  }

  return [...totals].sort((a, b) => a - b);
}

/** Scores checkoutable with three darts finishing on a double (2–170, no bogey numbers). */
export const THREE_DART_CHECKOUTS: number[] = getThreeDartCheckoutScores();

/**
 * Every total three darts can actually add up to. Straight-out finishes are not
 * limited to doubles, so this is the wider set — it still excludes impossible
 * totals like 163, 166 and 169.
 */
export const THREE_DART_SCORES: number[] = getThreeDartTotals();

/** Everything one dart can actually score — a miss is not a score. */
const SCORING_DARTS = [...new Set([...SINGLES, ...DOUBLES, ...TREBLES, 25, 50])];

/**
 * Fewest darts a finish can possibly take, per remaining score. A dart may
 * score nothing, so anything reachable in k darts is reachable in k+1 too —
 * which makes the minimum the only bound worth storing.
 */
function buildMinDarts(finishingDarts: number[]): Map<number, 1 | 2 | 3> {
  const map = new Map<number, 1 | 2 | 3>();
  const offer = (total: number, darts: 1 | 2 | 3) => {
    // Filled in dart order, so the first entry for a total is the smallest.
    if (total >= 1 && total <= 180 && !map.has(total)) map.set(total, darts);
  };

  for (const finish of finishingDarts) offer(finish, 1);
  for (const first of SCORING_DARTS) {
    for (const finish of finishingDarts) offer(first + finish, 2);
  }
  for (const first of SCORING_DARTS) {
    for (const second of SCORING_DARTS) {
      for (const finish of finishingDarts) offer(first + second + finish, 3);
    }
  }
  return map;
}

const MIN_DARTS_DOUBLE_OUT = buildMinDarts([...DOUBLES, 50]);
const MIN_DARTS_STRAIGHT_OUT = buildMinDarts(SCORING_DARTS);

/**
 * Fewest darts a checkout of `score` can be done in, or null when it cannot be
 * finished in one visit at all. 40 is a one-darter (D20), 110 needs two
 * (T20 + bull) and 170 all three — so a finish never allows fewer than this.
 */
export function minDartsToFinish(score: number, doubleOut: boolean): 1 | 2 | 3 | null {
  const map = doubleOut ? MIN_DARTS_DOUBLE_OUT : MIN_DARTS_STRAIGHT_OUT;
  return map.get(score) ?? null;
}

/**
 * The conventional checkout for every finishable score, as a caller would say
 * it: setup darts first, finishing double last. This is the standard
 * three-dart chart every board in a pub has hanging next to it — the *common*
 * way out rather than the mathematically cheapest, which is why 90 is
 * T18 D18 (two big targets) and not T20 S10 D10.
 *
 * Covers 2–170 minus the bogey numbers (159, 162, 163, 165, 166, 168, 169),
 * so any score a double-out finish is possible from has an entry.
 */
const DOUBLE_OUT_CHECKOUTS: Record<number, string> = {
  170: "T20 T20 Bull",
  167: "T20 T19 Bull",
  164: "T20 T18 Bull",
  161: "T20 T17 Bull",
  160: "T20 T20 D20",
  158: "T20 T20 D19",
  157: "T20 T19 D20",
  156: "T20 T20 D18",
  155: "T20 T19 D19",
  154: "T20 T18 D20",
  153: "T20 T19 D18",
  152: "T20 T20 D16",
  151: "T20 T17 D20",
  150: "T20 T18 D18",
  149: "T20 T19 D16",
  148: "T20 T16 D20",
  147: "T20 T17 D18",
  146: "T20 T18 D16",
  145: "T20 T15 D20",
  144: "T20 T20 D12",
  143: "T20 T17 D16",
  142: "T20 T14 D20",
  141: "T20 T19 D12",
  140: "T20 T16 D16",
  139: "T20 T13 D20",
  138: "T20 T18 D12",
  137: "T20 T19 D10",
  136: "T20 T20 D8",
  135: "T20 T17 D12",
  134: "T20 T14 D16",
  133: "T20 T19 D8",
  132: "T20 T16 D12",
  131: "T20 T13 D16",
  130: "T20 T18 D8",
  129: "T19 T16 D12",
  128: "T18 T14 D16",
  127: "T20 T17 D8",
  126: "T19 T19 D6",
  125: "T20 T19 D4",
  124: "T20 T16 D8",
  123: "T19 T16 D9",
  122: "T18 T18 D7",
  121: "T20 T11 D14",
  120: "T20 S20 D20",
  119: "T19 T10 D16",
  118: "T20 S18 D20",
  117: "T20 S17 D20",
  116: "T20 S16 D20",
  115: "T20 S15 D20",
  114: "T20 S14 D20",
  113: "T20 S13 D20",
  112: "T20 S12 D20",
  111: "T20 S19 D16",
  110: "T20 S18 D16",
  109: "T20 S17 D16",
  108: "T20 S16 D16",
  107: "T19 S18 D16",
  106: "T20 S10 D18",
  105: "T20 S13 D16",
  104: "T18 S18 D16",
  103: "T19 S10 D18",
  102: "T20 S10 D16",
  101: "T17 S10 D20",
  100: "T20 D20",
  99: "T19 S10 D16",
  98: "T20 D19",
  97: "T19 D20",
  96: "T20 D18",
  95: "T19 D19",
  94: "T18 D20",
  93: "T19 D18",
  92: "T20 D16",
  91: "T17 D20",
  90: "T18 D18",
  89: "T19 D16",
  88: "T16 D20",
  87: "T17 D18",
  86: "T18 D16",
  85: "T15 D20",
  84: "T20 D12",
  83: "T17 D16",
  82: "T14 D20",
  81: "T19 D12",
  80: "T20 D10",
  79: "T19 D11",
  78: "T18 D12",
  77: "T19 D10",
  76: "T20 D8",
  75: "T17 D12",
  74: "T14 D16",
  73: "T19 D8",
  72: "T16 D12",
  71: "T13 D16",
  70: "T18 D8",
  69: "T19 D6",
  68: "T20 D4",
  67: "T17 D8",
  66: "T10 D18",
  65: "T19 D4",
  64: "T16 D8",
  63: "T13 D12",
  62: "T10 D16",
  61: "T15 D8",
  60: "S20 D20",
  59: "S19 D20",
  58: "S18 D20",
  57: "S17 D20",
  56: "S16 D20",
  55: "S15 D20",
  54: "S14 D20",
  53: "S13 D20",
  52: "S12 D20",
  51: "S11 D20",
  50: "S10 D20",
  49: "S9 D20",
  48: "S16 D16",
  47: "S15 D16",
  46: "S6 D20",
  45: "S13 D16",
  44: "S4 D20",
  43: "S3 D20",
  42: "S10 D16",
  41: "S9 D16",
  40: "D20",
  39: "S7 D16",
  38: "D19",
  37: "S5 D16",
  36: "D18",
  35: "S3 D16",
  34: "D17",
  33: "S1 D16",
  32: "D16",
  31: "S15 D8",
  30: "D15",
  29: "S13 D8",
  28: "D14",
  27: "S11 D8",
  26: "D13",
  25: "S9 D8",
  24: "D12",
  23: "S7 D8",
  22: "D11",
  21: "S5 D8",
  20: "D10",
  19: "S3 D8",
  18: "D9",
  17: "S1 D8",
  16: "D8",
  15: "S7 D4",
  14: "D7",
  13: "S5 D4",
  12: "D6",
  11: "S3 D4",
  10: "D5",
  9: "S1 D4",
  8: "D4",
  7: "S3 D2",
  6: "D3",
  5: "S1 D2",
  4: "D2",
  3: "S1 D1",
  2: "D1",
};

/** One dart, written the plainest way it can be hit. */
function buildDartLabels(): Map<number, string> {
  const labels = new Map<number, string>();
  for (const n of SINGLES) labels.set(n, `S${n}`);
  labels.set(25, "25");
  labels.set(50, "Bull");
  // Doubles before trebles: 36 reads better as D18 than as T12.
  for (const n of SINGLES) if (!labels.has(n * 2)) labels.set(n * 2, `D${n}`);
  for (const n of SINGLES) if (!labels.has(n * 3)) labels.set(n * 3, `T${n}`);
  return labels;
}

const DART_LABELS = buildDartLabels();
const DARTS_DESCENDING = [...DART_LABELS.keys()].sort((a, b) => b - a);

const DOUBLE_LABELS = new Map<number, string>();
for (const n of SINGLES) DOUBLE_LABELS.set(n * 2, `D${n}`);
DOUBLE_LABELS.set(50, "Bull");

/**
 * Depth-first over the biggest dart first, so a route reads like a player
 * throws: score down with trebles, then take the finish.
 */
function searchRoute(
  score: number,
  darts: number,
  finishers: Map<number, string>,
  minRest: number,
): string[] | null {
  const finish = finishers.get(score);
  if (finish) return [finish];
  if (darts <= 1) return null;

  for (const value of DARTS_DESCENDING) {
    const rest = score - value;
    // A double-out finish needs at least a D1 left; a straight-out one a S1.
    if (rest < minRest) continue;
    const tail = searchRoute(rest, darts - 1, finishers, minRest);
    if (tail) return [DART_LABELS.get(value)!, ...tail];
  }
  return null;
}

/**
 * How to finish `score` with three darts, one label per dart (e.g.
 * `["T20", "T20", "Bull"]`), or null when it cannot be done in one visit.
 *
 * Double-out reads the standard chart; straight-out is searched, shortest
 * route first, because no such chart is in common use.
 */
export function checkoutRoute(score: number, doubleOut: boolean): string[] | null {
  if (score < 1) return null;

  if (doubleOut) {
    const listed = DOUBLE_OUT_CHECKOUTS[score];
    if (listed) return listed.split(" ");
    return searchRoute(score, 3, DOUBLE_LABELS, 2);
  }

  for (const darts of [1, 2, 3] as const) {
    const route = searchRoute(score, darts, DART_LABELS, 1);
    if (route) return route;
  }
  return null;
}

export function randomUniqueCheckoutNumbers(min: number, max: number, count = 9): number[] {
  const pool = THREE_DART_CHECKOUTS.filter(
    (score) => score >= min && score <= max,
  );

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const result = pool.slice(0, count);

  while (result.length < count && pool.length > 0) {
    const randomIndex = Math.floor(Math.random() * pool.length);
    result.push(pool[randomIndex]);
  }

  return result;
}
