// Lines up two photos from the same camera spot: how much the next photo is
// zoomed and shifted against the last one. The phone's autofocus changes the
// framing by up to ~2 % between shots (focusing on the flights or on the board),
// and a nudged phone shifts it — so board points carried over from the last
// photo are moved by this before they are shown. Pure maths over greyscale
// thumbnails; the DOM part (drawing a photo into a thumbnail) is `photoThumb`.
//
// Model, in thumbnail px with c the thumbnail centre: the point p of the NEW
// photo shows what the OLD photo had at  c + s·(p − c) + t.

import type { Point } from "./boardGeometry";

export type Grey = { data: Float32Array; width: number; height: number };
export type Alignment = { scale: number; tx: number; ty: number; error: number };

/** Two thumbnail sizes: the coarse search finds the rough answer, the fine one sharpens it. */
export const COARSE_WIDTH = 160;
export const FINE_WIDTH = 480;

/** Greyscale from RGBA, normalised to mean 0 / spread 1 so an exposure change does not count. */
export function toGrey(rgba: Uint8ClampedArray, width: number, height: number): Grey {
  const n = width * height;
  const data = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    data[i] = v;
    sum += v;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (data[i] - mean) ** 2;
  const sd = Math.sqrt(sq / n) || 1;
  for (let i = 0; i < n; i++) data[i] = (data[i] - mean) / sd;
  return { data, width, height };
}

function sample(g: Grey, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= g.width - 1 || y0 >= g.height - 1) return NaN;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * g.width + x0;
  const d = g.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + g.width] * (1 - fx) + d[i + g.width + 1] * fx) * fy;
}

/**
 * Mean absolute difference between `next` and `prev` under (s, tx, ty), over the
 * middle of the frame (the edges leave the picture as the zoom changes). A
 * thrown dart only covers a sliver of that, so it barely moves the minimum.
 */
function mismatch(prev: Grey, next: Grey, s: number, tx: number, ty: number, step: number): number {
  const cx = next.width / 2;
  const cy = next.height / 2;
  const margin = Math.round(next.width / 8);
  let sum = 0;
  let n = 0;
  for (let y = margin; y < next.height - margin; y += step) {
    for (let x = margin; x < next.width - margin; x += step) {
      const v = sample(prev, cx + s * (x - cx) + tx, cy + s * (y - cy) + ty);
      if (Number.isNaN(v)) continue;
      sum += Math.abs(v - next.data[y * next.width + x]);
      n++;
    }
  }
  return n > 0 ? sum / n : Infinity;
}

type Range = { s: [number, number, number]; t: [number, number, number] };

function search(prev: Grey, next: Grey, centre: Alignment, r: Range, step: number): Alignment {
  let best = { ...centre, error: Infinity };
  const [sSpan, sStep] = [r.s[1], r.s[2]];
  const [tSpan, tStep] = [r.t[1], r.t[2]];
  for (let s = centre.scale - sSpan; s <= centre.scale + sSpan + 1e-9; s += sStep) {
    for (let tx = centre.tx - tSpan; tx <= centre.tx + tSpan + 1e-9; tx += tStep) {
      for (let ty = centre.ty - tSpan; ty <= centre.ty + tSpan + 1e-9; ty += tStep) {
        const e = mismatch(prev, next, s, tx, ty, step);
        if (e < best.error) best = { scale: s, tx, ty, error: e };
      }
    }
  }
  return best;
}

/**
 * Zoom and shift of `next` against `prev`, in FINE-thumbnail px. Coarse search
 * at COARSE_WIDTH (±4 % zoom, ±12 px ≈ ±300 photo px), then refined at FINE_WIDTH.
 * Both pairs must be the same photo drawn at the two thumbnail sizes.
 */
export function alignPhotos(prev: { coarse: Grey; fine: Grey }, next: { coarse: Grey; fine: Grey }): Alignment {
  const start = { scale: 1, tx: 0, ty: 0, error: Infinity };
  const coarse = search(prev.coarse, next.coarse, start, { s: [0, 0.04, 0.005], t: [0, 12, 1] }, 2);
  const k = next.fine.width / next.coarse.width;
  const seed = { ...coarse, tx: coarse.tx * k, ty: coarse.ty * k };
  const mid = search(prev.fine, next.fine, seed, { s: [0, 0.005, 0.001], t: [0, k, 1] }, 3);
  return search(prev.fine, next.fine, mid, { s: [0, 0.001, 0.00025], t: [0, 0.75, 0.25] }, 2);
}

/**
 * Where a point of the OLD photo (photo px) lies in the NEW photo, given the
 * alignment measured on thumbnails `thumbWidth` wide of photos `photoWidth` wide.
 */
export function mapToNext(p: Point, a: Alignment, photoWidth: number, photoHeight: number, thumbWidth: number): Point {
  const k = photoWidth / thumbWidth;
  const cx = thumbWidth / 2;
  const cy = Math.round((photoHeight * thumbWidth) / photoWidth) / 2;
  const qx = p.x / k;
  const qy = p.y / k;
  return { x: (cx + (qx - cx - a.tx) / a.scale) * k, y: (cy + (qy - cy - a.ty) / a.scale) * k };
}

/** Draws `img` (EXIF orientation applied, like the page shows it) into both thumbnails. */
export function photoThumb(img: HTMLImageElement): { coarse: Grey; fine: Grey } | null {
  const draw = (w: number): Grey | null => {
    const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    return toGrey(ctx.getImageData(0, 0, w, h).data, w, h);
  };
  const coarse = draw(COARSE_WIDTH);
  const fine = draw(FINE_WIDTH);
  return coarse && fine ? { coarse, fine } : null;
}
