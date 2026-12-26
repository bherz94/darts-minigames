import { describe, expect, it } from "vitest";
import { centreSquare, isInsideCrop, sampleStem, toYoloLabels } from "./labels";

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

describe("sampleStem", () => {
  it("keeps the photo's name and drops the extension", () => {
    expect(sampleStem("PXL_20261226_193012345.jpg")).toBe("PXL_20261226_193012345");
    expect(sampleStem("my photo (2).JPEG")).toBe("my_photo_2_");
    expect(sampleStem(".jpg")).toBe("photo");
  });
});
