// Holds the phone camera's focus and zoom still while collecting photos.
//
// With continuous autofocus the camera refocuses between shots — on the flights
// that stick out towards it, then back on the board — and every refocus changes
// the framing by up to ~2 %. Measured on real photos, that made board points
// carried from one photo to the next miss by ~20 px at the board's edge. So the
// camera focuses once, on the board, and is then held there.
//
// Uses the Image Capture constraints Chrome on Android exposes on the video track
// (focusMode, focusDistance, zoom). Not every camera offers them; the result says
// what could be done.

export type FocusLock =
  | { kind: "locked"; distance: number | null }
  | { kind: "unsupported" };

/** The Image Capture extensions of a track's capabilities and settings; not in lib.dom. */
type Range = { min: number; max: number; step?: number };
type Caps = { focusMode?: string[]; focusDistance?: Range; zoom?: Range };
type Settings = { focusMode?: string; focusDistance?: number; zoom?: number };

const SETTLE_MS = 1800;

async function apply(track: MediaStreamTrack, c: Record<string, unknown>): Promise<boolean> {
  try {
    await track.applyConstraints({ advanced: [c as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/**
 * Focuses on what the camera sees now, then holds that focus (and the zoom).
 * Point the camera at the board first; it takes about two seconds.
 */
export async function lockFocus(track: MediaStreamTrack): Promise<FocusLock> {
  const caps = (track.getCapabilities?.() ?? {}) as Caps;
  const modes = caps.focusMode ?? [];
  const settings = () => track.getSettings() as Settings;

  // Zoom: pin it where it is, so nothing in the camera pipeline changes it.
  if (caps.zoom) await apply(track, { zoom: settings().zoom ?? caps.zoom.min });

  if (modes.includes("manual") && caps.focusDistance) {
    // Let continuous autofocus settle on the board, then freeze it at that distance.
    if (modes.includes("continuous")) await apply(track, { focusMode: "continuous" });
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    const distance = settings().focusDistance;
    if (typeof distance === "number" && (await apply(track, { focusMode: "manual", focusDistance: distance }))) {
      return { kind: "locked", distance };
    }
  }
  if (modes.includes("single-shot")) {
    // Focuses once and then holds.
    if (await apply(track, { focusMode: "single-shot" })) {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      return { kind: "locked", distance: null };
    }
  }
  return { kind: "unsupported" };
}
