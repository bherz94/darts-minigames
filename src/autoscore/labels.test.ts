import { describe, expect, it } from "vitest";
import { centreSquare, isInsideCrop, parseYoloLabels, sampleStem, toYoloLabels } from "./labels";
import { BULL_CENTRE, REFERENCE_POINTS, createImageMapper, fitBoard } from "./boardGeometry";

describe("centreSquare", () => {
  it("centres the largest square in landscape and portrait photos", () => {
    expect(centreSquare(4000, 3000)).toEqual({ x: 500, y: 0, size: 3000 });
    expect(centreSquare(3000, 4000)).toEqual({ x: 0, y: 500, size: 3000 });
    expect(centreSquare(1000, 1000)).toEqual({ x: 0, y: 0, size: 1000 });
  });
});

describe("toYoloLabels", () => {
  const crop = centreSquare(4000, 3000); // x 500..3500, y 0..3000
  const board = [
    { x: 2000, y: 300 },
    { x: 3200, y: 1500 },
    { x: 2000, y: 2700 },
    { x: 800, y: 1500 },
  ];

  it("writes board points as classes 1–4, then tips as class 0, relative to the crop", () => {
    const text = toYoloLabels(crop, board, [{ x: 2000, y: 1500 }, { x: 500, y: 0 }]);
    expect(text).toBe(
      [
        "1 0.500000 0.100000 0.040000 0.040000",
        "2 0.900000 0.500000 0.040000 0.040000",
        "3 0.500000 0.900000 0.040000 0.040000",
        "4 0.100000 0.500000 0.040000 0.040000",
        "0 0.500000 0.500000 0.040000 0.040000",
        "0 0.000000 0.000000 0.040000 0.040000",
        "",
      ].join("\n"),
    );
  });

  it("labels an empty board with just its board points", () => {
    expect(toYoloLabels(crop, board, []).trim().split("\n")).toHaveLength(4);
  });

  it("refuses points outside the crop and incomplete board points", () => {
    expect(() => toYoloLabels(crop, board, [{ x: 400, y: 1500 }])).toThrow();
    expect(() => toYoloLabels(crop, board.slice(0, 3), [])).toThrow();
    expect(isInsideCrop({ x: 3500, y: 3000 }, crop)).toBe(true);
    expect(isInsideCrop({ x: 3501, y: 10 }, crop)).toBe(false);
  });
});

describe("parseYoloLabels", () => {
  const crop = centreSquare(4032, 3024);

  it("reads saved labels back to the same photo points, and rebuilds the same board", () => {
    // A fit over slightly noisy taps plus the bull, as the page makes it.
    const truth = createImageMapper([
      { x: 2010, y: 420 },
      { x: 2990, y: 1530 },
      { x: 2000, y: 2620 },
      { x: 1040, y: 1500 },
    ]);
    const fit = fitBoard([
      ...REFERENCE_POINTS.map((b, i) => ({ board: b, image: { x: truth(b).x + (i % 2 ? 3 : -2), y: truth(b).y + 1 } })),
      { board: BULL_CENTRE, image: truth(BULL_CENTRE) },
    ]);
    const boardPoints = REFERENCE_POINTS.map(fit.toImage);
    const tips = [{ x: 2100, y: 900 }, { x: 1700, y: 1450 }];

    const back = parseYoloLabels(toYoloLabels(crop, boardPoints, tips), crop);
    back.boardPoints!.forEach((p, i) => {
      expect(p.x).toBeCloseTo(boardPoints[i].x, 1);
      expect(p.y).toBeCloseTo(boardPoints[i].y, 1);
    });
    back.tips.forEach((p, i) => expect(Math.hypot(p.x - tips[i].x, p.y - tips[i].y)).toBeLessThan(0.1));
    // The bull from four saved points is the fit's bull: nothing lost by not storing it.
    const bull = createImageMapper(back.boardPoints!)(BULL_CENTRE);
    const fitBull = fit.toImage(BULL_CENTRE);
    expect(Math.hypot(bull.x - fitBull.x, bull.y - fitBull.y)).toBeLessThan(0.1);
  });

  it("returns no board points when a board class is missing or doubled", () => {
    expect(parseYoloLabels("1 0.5 0.1 0.04 0.04\n2 0.9 0.5 0.04 0.04\n", crop).boardPoints).toBeNull();
    expect(parseYoloLabels("1 0.5 0.1 0 0\n1 0.5 0.1 0 0\n2 0 0 0 0\n3 0 0 0 0\n4 0 0 0 0\n", crop).boardPoints).toBeNull();
    expect(parseYoloLabels("0 0.5 0.5 0.04 0.04\n\ngarbage\n", crop).tips).toHaveLength(1);
  });
});

describe("sampleStem", () => {
  it("keeps the photo's name and drops the extension", () => {
    expect(sampleStem("PXL_20261226_193012345.jpg")).toBe("PXL_20261226_193012345");
    expect(sampleStem("my photo (2).JPEG")).toBe("my_photo_2_");
    expect(sampleStem(".jpg")).toBe("photo");
  });
});
