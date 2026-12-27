import { describe, expect, it } from "vitest";
import { THUMB_SIZE, createTriggerState, markCaptured, updateTrigger, type Thumb } from "./stillTrigger";

const N = THUMB_SIZE * THUMB_SIZE;
const board = (): Thumb => new Uint8Array(N).fill(100);
/** A block of `px` pixels changed to `value`, starting at `at`. */
const withBlock = (base: Thumb, at: number, px: number, value = 220): Thumb => {
  const t = base.slice();
  t.fill(value, at, at + px);
  return t;
};
const noisy = (base: Thumb, seed: number): Thumb => base.map((v, i) => v + (((i * 7919 + seed * 104729) % 21) - 10));

describe("still trigger", () => {
  it("does nothing while the board is unchanged, even with sensor noise", () => {
    const s = createTriggerState();
    const fired = Array.from({ length: 40 }, (_, i) => updateTrigger(s, noisy(board(), i), i * 150));
    expect(fired.some(Boolean)).toBe(false);
  });

  it("fires once after a dart lands and the picture settles", () => {
    const s = createTriggerState();
    let t = 0;
    const step = (f: Thumb) => updateTrigger(s, f, (t += 150));
    for (let i = 0; i < 5; i++) step(board());
    // The dart arrives: a big change (the arm, the dart in flight), then the dart alone.
    expect(step(withBlock(board(), 0, 2000))).toBe(false);
    const dart = withBlock(board(), 5000, 120);
    const results = Array.from({ length: 12 }, () => step(dart)); // 1.8 s of stillness
    expect(results.filter(Boolean).length).toBeGreaterThan(0);
    const first = results.indexOf(true);
    expect(first * 150).toBeGreaterThanOrEqual(1000 - 150); // not before ~1 s of stillness
    markCaptured(s, dart);
    expect(Array.from({ length: 10 }, () => step(dart)).some(Boolean)).toBe(false); // and only once
  });

  it("waits while something keeps moving in front of the board", () => {
    const s = createTriggerState();
    let t = 0;
    updateTrigger(s, board(), t);
    const moving = Array.from({ length: 20 }, (_, i) => updateTrigger(s, withBlock(board(), (i % 2) * 8000, 3000), (t += 150)));
    expect(moving.some(Boolean)).toBe(false);
  });
});
