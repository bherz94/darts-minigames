// Decides when the capture page takes a photo: when the picture has CHANGED
// since the last photo (a dart landed, darts were pulled) and has then been
// STILL for a moment (the dart stopped wobbling, the player stepped away).
// Works on small greyscale thumbnails; pure, so it is unit-tested.

export type Thumb = Uint8Array; // greyscale, THUMB_SIZE × THUMB_SIZE

export const THUMB_SIZE = 160;

export type TriggerOptions = {
  /** Grey levels (0–255) a pixel must change by to count. */
  pixelThreshold: number;
  /** Share of pixels changed between two frames that counts as movement. */
  motionFraction: number;
  /** Share of pixels changed against the last photo that counts as a new scene. */
  sceneFraction: number;
  /** How long the picture must stay still before a photo, in ms. */
  stillMs: number;
};

export const DEFAULT_TRIGGER: TriggerOptions = {
  pixelThreshold: 24,
  motionFraction: 0.004, // ~100 of 25,600 pixels: a hand, a dart in flight
  sceneFraction: 0.0015, // ~40 pixels: about what one dart adds at this size
  stillMs: 1000,
};

export function changedPixels(a: Thumb, b: Thumb, threshold: number): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > threshold) n++;
  return n;
}

export type TriggerState = {
  /** Last frame, for movement. */
  previous: Thumb | null;
  /** The scene at the last photo (or at the start). */
  reference: Thumb | null;
  lastMotionAt: number;
  /** For display: last measured shares. */
  motion: number;
  scene: number;
};

export function createTriggerState(): TriggerState {
  return { previous: null, reference: null, lastMotionAt: 0, motion: 0, scene: 0 };
}

/**
 * Feeds one frame. Returns true when a photo should be taken now; the caller
 * then calls `markCaptured` with the same frame.
 */
export function updateTrigger(s: TriggerState, frame: Thumb, now: number, o: TriggerOptions = DEFAULT_TRIGGER): boolean {
  const total = frame.length;
  if (!s.previous || !s.reference) {
    s.previous = frame;
    s.reference = frame;
    s.lastMotionAt = now;
    return false;
  }
  s.motion = changedPixels(frame, s.previous, o.pixelThreshold) / total;
  s.previous = frame;
  if (s.motion > o.motionFraction) {
    s.lastMotionAt = now;
    return false;
  }
  s.scene = changedPixels(frame, s.reference, o.pixelThreshold) / total;
  return now - s.lastMotionAt >= o.stillMs && s.scene > o.sceneFraction;
}

export function markCaptured(s: TriggerState, frame: Thumb) {
  s.reference = frame;
  s.scene = 0;
}
