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
