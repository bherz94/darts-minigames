import { describe, expect, it } from "vitest";
import { COARSE_WIDTH, FINE_WIDTH, alignPhotos, mapToNext, toGrey, type Grey } from "./align";

const PHOTO_W = 4032;
const PHOTO_H = 3024;

/** A textured scene in photo px: rings and blobs, roughly like a board on a wall. */
function scene(x: number, y: number): number {
  const r = Math.hypot(x - 2000, y - 1500);
  return (
    Math.sin(r / 40) * (r < 1200 ? 1 : 0.2) +
    0.6 * Math.sin(x / 97 + Math.cos(y / 133)) +
    0.4 * Math.cos((x + y) / 71) +
    (Math.hypot(x - 2600, y - 900) < 150 ? 2 : 0)
  );
}

/**
 * The scene as a camera framing it with zoom `s` and shift (tx, ty) photo px:
 * new-photo point p shows the scene at c + s·(p − c) + t.
 */
function shot(width: number, s = 1, tx = 0, ty = 0, dart?: { x: number; y: number }): Grey {
  const height = Math.round((PHOTO_H * width) / PHOTO_W);
  const k = PHOTO_W / width;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const px = (i + 0.5) * k;
      const py = (j + 0.5) * k;
      const sx = PHOTO_W / 2 + s * (px - PHOTO_W / 2) + tx;
      const sy = PHOTO_H / 2 + s * (py - PHOTO_H / 2) + ty;
      let v = scene(sx, sy);
      // A dart in the new photo only: a dark streak the old photo does not have.
      if (dart && Math.abs(px - dart.x) < 25 && py > dart.y - 300 && py < dart.y) v = -3;
      const byte = Math.max(0, Math.min(255, 128 + v * 40));
      rgba.set([byte, byte, byte, 255], (j * width + i) * 4);
    }
  }
  return toGrey(rgba, width, height);
}

const pair = (s?: number, tx?: number, ty?: number, dart?: { x: number; y: number }) => ({
  coarse: shot(COARSE_WIDTH, s, tx, ty, dart),
  fine: shot(FINE_WIDTH, s, tx, ty, dart),
});

describe("alignPhotos", () => {
  it("measures the zoom and shift between two shots and maps points across", () => {
    const prev = pair();
    // 1.8 % zoomed out and nudged — like the autofocus jumps in the real photos — plus a new dart.
    const s = 0.982;
    const tx = 85;
    const ty = -20;
    const next = pair(s, tx, ty, { x: 2300, y: 1400 });
    const a = alignPhotos(prev, next);
    expect(a.scale).toBeCloseTo(s, 3);

    // A board point: where the scene point sits in each photo.
    const old = { x: 2000, y: 300 }; // scene point (2000, 300) is at photo px (2000, 300) in prev
    const expected = {
      x: PHOTO_W / 2 + (old.x - tx - PHOTO_W / 2) / s,
      y: PHOTO_H / 2 + (old.y - ty - PHOTO_H / 2) / s,
    };
    const moved = mapToNext(old, a, PHOTO_W, PHOTO_H, FINE_WIDTH);
    expect(Math.hypot(moved.x - expected.x, moved.y - expected.y)).toBeLessThan(6);
  });

  it("leaves points where they are when nothing changed", () => {
    const prev = pair();
    const a = alignPhotos(prev, pair(1, 0, 0, { x: 1800, y: 1600 }));
    const p = mapToNext({ x: 3000, y: 1500 }, a, PHOTO_W, PHOTO_H, FINE_WIDTH);
    expect(Math.hypot(p.x - 3000, p.y - 1500)).toBeLessThan(3);
  });
});
