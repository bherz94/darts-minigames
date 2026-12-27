import { describe, expect, it } from "vitest";
import type { DartHit } from "./boardGeometry";
import { evaluateVisit } from "./evaluateVisit";

const S = (n: number): DartHit => ({ label: `S${n}`, value: n, isDouble: false });
const D = (n: number): DartHit => ({ label: `D${n}`, value: n * 2, isDouble: true });
const T = (n: number): DartHit => ({ label: `T${n}`, value: n * 3, isDouble: false });
const BULL: DartHit = { label: "Bull", value: 50, isDouble: true };
const MISS: DartHit = { label: "Miss", value: 0, isDouble: false };

const DO = { doubleIn: false, doubleOut: true };
const SO = { doubleIn: false, doubleOut: false };
const DI = { doubleIn: true, doubleOut: true };

describe("evaluateVisit", () => {
  it("adds up an ordinary visit", () => {
    const r = evaluateVisit([T(20), T(20), S(20)], 501, DO);
    expect(r).toMatchObject({ scored: 140, bust: false, checkout: false, dartsUsed: 3, remainingAfter: 361 });
  });

  it("counts misses and fewer than three darts", () => {
    expect(evaluateVisit([T(20), MISS], 501, DO).scored).toBe(60);
    expect(evaluateVisit([], 501, DO)).toMatchObject({ scored: 0, bust: false, dartsUsed: 0 });
  });

  it("checks out on a double and reports the finishing dart", () => {
    const r = evaluateVisit([T(20), D(20)], 100, DO);
    expect(r).toMatchObject({ scored: 100, checkout: true, dartsUsed: 2, remainingAfter: 0 });
    expect(evaluateVisit([BULL], 50, DO)).toMatchObject({ checkout: true, dartsUsed: 1 });
  });

  it("busts when going below zero, leaving 1, or finishing on a single (double out)", () => {
    expect(evaluateVisit([T(20)], 40, DO)).toMatchObject({ bust: true, scored: 0, remainingAfter: 40 });
    expect(evaluateVisit([S(19)], 20, DO)).toMatchObject({ bust: true, scored: 0 });
    expect(evaluateVisit([S(20)], 20, DO)).toMatchObject({ bust: true, scored: 0 });
    // 60 left, T20 + S20: whichever order, the last dart reaching 0 is not a double.
    expect(evaluateVisit([T(20), S(20)], 60, DO).bust).toBe(true);
  });

  it("finishes on a single with straight out, and 1 is fine there", () => {
    expect(evaluateVisit([S(20)], 20, SO)).toMatchObject({ checkout: true, dartsUsed: 1 });
    expect(evaluateVisit([S(19)], 20, SO)).toMatchObject({ bust: false, remainingAfter: 1 });
  });

  it("picks the order that checks out, since a photo cannot tell the order", () => {
    // Tapped D10 first, then S20: thrown S20 then D10 is the only way this finishes.
    const r = evaluateVisit([D(10), S(20)], 40, DO);
    expect(r).toMatchObject({ checkout: true, dartsUsed: 2 });
    expect(r.darts.map((d) => d.label)).toEqual(["S20", "D10"]);
  });

  it("does not invent a checkout that leaves a dart thrown after it", () => {
    // D20 alone would finish 40, but a third dart (S5) is on the board too.
    expect(evaluateVisit([D(20), S(5)], 40, DO)).toMatchObject({ bust: true, checkout: false });
  });

  it("scores nothing before the opening double (double in)", () => {
    const r = evaluateVisit([T(20), D(10), S(5)], 501, DI, false);
    expect(r).toMatchObject({ scored: 25, opensScoring: true, remainingAfter: 476 });
    expect(evaluateVisit([T(20), T(20)], 501, DI, false)).toMatchObject({ scored: 0, opensScoring: false });
    expect(evaluateVisit([T(20)], 501, DI, true)).toMatchObject({ scored: 60, opensScoring: false });
  });
});
