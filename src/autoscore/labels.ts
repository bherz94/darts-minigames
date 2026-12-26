// Training-label maths for the auto-scoring model. Pure functions, no DOM.
//
// The model always sees the CENTRE SQUARE of a photo, resized. That crop is
// deliberately independent of the board points: once the model finds the board
// points itself, the app cannot know them before running it, so the crop it
// uses at inference has to be one it can make blind. Training must use the
// exact same crop, which is why it lives here, once.

import type { Point } from "./boardGeometry";

export type Crop = { x: number; y: number; size: number };

/** Side length (px) the cropped training images are saved at. */
export const CROP_OUTPUT_SIZE = 1024;

/** Label box size as a fraction of the crop: a small box centred on each point. */
export const LABEL_BOX_FRACTION = 0.04;

/** Label classes: 0 = dart tip, 1–4 = board points in tap order (5|20, 13|6, 17|3, 8|11). */
export const TIP_CLASS = 0;
export const BOARD_POINT_CLASSES = [1, 2, 3, 4] as const;

/** The largest square centred in a width × height image. */
export function centreSquare(width: number, height: number): Crop {
  const size = Math.min(width, height);
  return { x: (width - size) / 2, y: (height - size) / 2, size };
}

export function isInsideCrop(p: Point, crop: Crop): boolean {
  return p.x >= crop.x && p.x <= crop.x + crop.size && p.y >= crop.y && p.y <= crop.y + crop.size;
}

/**
 * YOLO detection labels (`class cx cy w h`, all fractions of the crop) for one
 * photo: the four board points as classes 1–4, then each dart tip as class 0.
 * Points are in the photo's own pixel coordinates. Throws if any point lies
 * outside the crop — such a label would teach the model a point it cannot see.
 */
export function toYoloLabels(crop: Crop, boardPoints: Point[], tips: Point[]): string {
  if (boardPoints.length !== BOARD_POINT_CLASSES.length) throw new Error("Four board points are required");
  const rows: [number, Point][] = [
    ...boardPoints.map((p, i): [number, Point] => [BOARD_POINT_CLASSES[i], p]),
    ...tips.map((p): [number, Point] => [TIP_CLASS, p]),
  ];
  const f = (v: number) => v.toFixed(6);
  return rows
    .map(([cls, p]) => {
      if (!isInsideCrop(p, crop)) throw new Error("A point lies outside the crop");
      const cx = (p.x - crop.x) / crop.size;
      const cy = (p.y - crop.y) / crop.size;
      return `${cls} ${f(cx)} ${f(cy)} ${f(LABEL_BOX_FRACTION)} ${f(LABEL_BOX_FRACTION)}`;
    })
    .join("\n")
    .concat("\n");
}

/** A file name stem safe for any file system: the photo's own name without its extension. */
export function sampleStem(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9._-]+/g, "_");
  return stem || "photo";
}
