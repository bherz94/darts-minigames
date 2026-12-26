import { describe, expect, it } from "vitest";
import {
  BOARD_RADII as R,
  REFERENCE_POINTS,
  SECTOR_ORDER,
  boardPointAt,
  createBoardMapper,
  createImageMapper,
  scoreBoardPoint,
  type Point,
} from "./boardGeometry";

/** A fixed angled "camera": board mm → image px, with real perspective (non-zero g, h). */
function camera({ x, y }: Point): Point {
  const w = 0.0006 * x - 0.0004 * y + 1;
  return { x: (6 * x + 1.2 * y + 1500) / w, y: (-0.8 * x + 4.5 * y + 1800) / w };
}

const RINGS = [
  { name: "single (inner)", r: 60, prefix: "S", mult: 1 },
  { name: "triple", r: 103, prefix: "T", mult: 3 },
  { name: "single (outer)", r: 135, prefix: "S", mult: 1 },
  { name: "double", r: 166, prefix: "D", mult: 2 },
] as const;

describe("scoreBoardPoint", () => {
  SECTOR_ORDER.forEach((n, i) => {
    for (const ring of RINGS) {
      it(`scores ${ring.prefix}${n} in the ${ring.name} ring`, () => {
        const hit = scoreBoardPoint(boardPointAt(ring.r, i * 18));
        expect(hit.label).toBe(`${ring.prefix}${n}`);
        expect(hit.value).toBe(n * ring.mult);
        expect(hit.isDouble).toBe(ring.prefix === "D");
      });
    }
  });

  it("scores the bulls and misses", () => {
    expect(scoreBoardPoint({ x: 0, y: 0 })).toEqual({ label: "Bull", value: 50, isDouble: true });
    expect(scoreBoardPoint(boardPointAt(R.bull - 0.1, 123))).toMatchObject({ label: "Bull" });
    expect(scoreBoardPoint(boardPointAt(R.bull + 0.1, 123))).toEqual({ label: "25", value: 25, isDouble: false });
    expect(scoreBoardPoint(boardPointAt(R.outerBull + 0.1, 0))).toMatchObject({ label: "S20" });
    expect(scoreBoardPoint(boardPointAt(R.doubleOut + 0.1, 0))).toEqual({ label: "Miss", value: 0, isDouble: false });
  });

  it("splits sectors on the wire between them", () => {
    expect(scoreBoardPoint(boardPointAt(60, -8.9)).label).toBe("S20");
    expect(scoreBoardPoint(boardPointAt(60, -9.1)).label).toBe("S5");
    expect(scoreBoardPoint(boardPointAt(60, 8.9)).label).toBe("S20");
    expect(scoreBoardPoint(boardPointAt(60, 9.1)).label).toBe("S1");
  });

  it("splits rings on their edges", () => {
    expect(scoreBoardPoint(boardPointAt(R.tripleIn - 0.1, 0)).label).toBe("S20");
    expect(scoreBoardPoint(boardPointAt(R.tripleIn + 0.1, 0)).label).toBe("T20");
    expect(scoreBoardPoint(boardPointAt(R.tripleOut + 0.1, 0)).label).toBe("S20");
    expect(scoreBoardPoint(boardPointAt(R.doubleIn - 0.1, 0)).label).toBe("S20");
    expect(scoreBoardPoint(boardPointAt(R.doubleIn + 0.1, 0)).label).toBe("D20");
  });
});

describe("REFERENCE_POINTS", () => {
  it("sit on the outer double wire at 5|20, 13|6, 17|3 and 8|11", () => {
    const sectorsEitherSide = REFERENCE_POINTS.map((p) => {
      const r = Math.hypot(p.x, p.y);
      expect(r).toBeCloseTo(R.doubleOut, 9);
      // Nudge 1° each way (and just inside the wire) to read the two neighbours.
      const deg = (Math.atan2(p.x, -p.y) * 180) / Math.PI;
      return [deg - 1, deg + 1].map((d) => scoreBoardPoint(boardPointAt(r - 1, d)).value / 2);
    });
    expect(sectorsEitherSide).toEqual([
      [5, 20],
      [13, 6],
      [17, 3],
      [8, 11],
    ]);
  });
});

describe("createBoardMapper", () => {
  const taps = REFERENCE_POINTS.map(camera);
  const toBoard = createBoardMapper(taps);

  it("maps the taps back onto the reference points", () => {
    taps.forEach((tap, i) => {
      const p = toBoard(tap);
      expect(p.x).toBeCloseTo(REFERENCE_POINTS[i].x, 6);
      expect(p.y).toBeCloseTo(REFERENCE_POINTS[i].y, 6);
    });
  });

  it("scores every number and ring correctly through an angled camera", () => {
    SECTOR_ORDER.forEach((n, i) => {
      for (const ring of RINGS) {
        // Away from the sector centre too, so the perspective actually matters.
        for (const offset of [-6, 0, 6]) {
          const truth = boardPointAt(ring.r, i * 18 + offset);
          const mapped = toBoard(camera(truth));
          expect(Math.hypot(mapped.x - truth.x, mapped.y - truth.y)).toBeLessThan(1e-6);
          expect(scoreBoardPoint(mapped).label).toBe(`${ring.prefix}${n}`);
        }
      }
    });
    expect(scoreBoardPoint(toBoard(camera({ x: 0, y: 0 }))).label).toBe("Bull");
  });

  it("is inverted by createImageMapper", () => {
    const toImage = createImageMapper(taps);
    for (const p of [{ x: 0, y: 0 }, boardPointAt(103, 40), boardPointAt(170, 200)]) {
      const expected = camera(p);
      const got = toImage(p);
      expect(got.x).toBeCloseTo(expected.x, 4);
      expect(got.y).toBeCloseTo(expected.y, 4);
    }
  });

  it("rejects the wrong number of taps", () => {
    expect(() => createBoardMapper(taps.slice(0, 3))).toThrow();
  });

  it("rejects taps that cannot define a board", () => {
    const collinear = [0, 1, 2, 3].map((i) => ({ x: 100 * i, y: 100 * i }));
    expect(() => createBoardMapper(collinear)).toThrow();
    const repeated = [taps[0], taps[0], taps[2], taps[3]];
    expect(() => createBoardMapper(repeated)).toThrow();
  });
});
