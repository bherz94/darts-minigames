// Turns the darts of one visit into what the dart counter needs: points scored,
// bust or checkout, and how many darts counted. Pure, so it is unit-tested.

import type { DartHit } from "./boardGeometry";

export type VisitRules = { doubleIn: boolean; doubleOut: boolean };

export type VisitResult = {
  /** Points taken off the score (0 on a bust, and for darts before a double-in). */
  scored: number;
  bust: boolean;
  checkout: boolean;
  /** Darts thrown up to the checkout or bust; all of them otherwise. */
  dartsUsed: number;
  /** A double-in was hit during this visit. */
  opensScoring: boolean;
  /** The darts in the order they were evaluated. */
  darts: DartHit[];
  /** Score left after the visit. */
  remainingAfter: number;
};

/** Evaluates `darts` in exactly the order given. */
function evaluateInOrder(darts: DartHit[], remaining: number, rules: VisitRules, opened: boolean): VisitResult {
  let rem = remaining;
  let isOpen = opened;
  let opensScoring = false;
  for (let i = 0; i < darts.length; i++) {
    const dart = darts[i];
    if (!isOpen) {
      if (!dart.isDouble) continue; // scores nothing until the opening double
      isOpen = true;
      opensScoring = true;
    }
    rem -= dart.value;
    const bust = rem < 0 || (rem === 0 && rules.doubleOut && !dart.isDouble) || (rules.doubleOut && rem === 1);
    if (bust) {
      return { scored: 0, bust: true, checkout: false, dartsUsed: i + 1, opensScoring, darts, remainingAfter: remaining };
    }
    if (rem === 0) {
      return { scored: remaining, bust: false, checkout: true, dartsUsed: i + 1, opensScoring, darts, remainingAfter: 0 };
    }
  }
  return {
    scored: remaining - rem,
    bust: false,
    checkout: false,
    dartsUsed: darts.length,
    opensScoring,
    darts,
    remainingAfter: rem,
  };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

/**
 * Evaluates one visit. A photo shows where the darts landed but not in which
 * order they were thrown, and order only matters at the edges: which dart
 * finished, or which one opened a double-in. A player stops throwing after a
 * checkout, so an order that checks out before its last dart cannot have
 * happened. Of the orders that can, one that checks out wins; otherwise the
 * first possible one, trying the order given first.
 */
export function evaluateVisit(
  darts: DartHit[],
  remaining: number,
  rules: VisitRules,
  hasOpened = true,
): VisitResult {
  // permutations() yields the given order first.
  const possible = permutations(darts)
    .map((order) => evaluateInOrder(order, remaining, rules, hasOpened))
    .filter((r) => !r.checkout || r.dartsUsed === darts.length);
  return (
    possible.find((r) => r.checkout) ?? possible[0] ?? evaluateInOrder(darts, remaining, rules, hasOpened)
  );
}
