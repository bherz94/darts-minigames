// Player profiles CRUD, persisted to localStorage under `darts-player-profiles`
// as a plain array of Profile records. Reads are defensive (bad/legacy blobs
// degrade to an empty list), mirroring the pattern in utils/matchHistory.ts.
//
// Avatars are two-tier: the thumbnail on the Profile is what every avatar in
// the app renders, so that path stays synchronous; the full-resolution photo is
// a Blob in IndexedDB, fetched only when someone opens it.

import { AVATAR_STORE, idbDelete, idbGet, idbPut } from "./idb";

export interface Profile {
  /** Stable hidden id — two players may share a name, never an id. */
  id: string;
  name: string;
  /**
   * Square avatar *thumbnail* as a JPEG data URL, or undefined when none is
   * set. The full-size photo lives in IndexedDB under the same id.
   */
  avatar?: string;
  createdAt: number;
}

/** A name/avatar-carrying slot that is linked to a profile by id. */
export interface PlayerRef {
  id: string;
  name: string;
  avatar?: string;
}

const PROFILES_KEY = "darts-player-profiles";
const PROFILES_CHANGED_EVENT = "darts-profiles-changed";

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function loadProfiles(): Profile[] {
  try {
    const raw = window.localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is Record<string, unknown> =>
          isObj(p) && typeof p.id === "string" && typeof p.name === "string",
      )
      .map((p) => ({
        id: p.id as string,
        name: p.name as string,
        avatar: typeof p.avatar === "string" ? p.avatar : undefined,
        createdAt: typeof p.createdAt === "number" ? p.createdAt : 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function writeProfiles(list: Profile[]) {
  try {
    window.localStorage.setItem(PROFILES_KEY, JSON.stringify(list));
  } catch {
    // ignore storage write failures (quota, private mode)
  }
}

export function getProfile(id: string): Profile | undefined {
  return loadProfiles().find((p) => p.id === id);
}

/** Insert a new profile or replace the existing one with the same id. */
export function upsertProfile(p: Profile) {
  const list = loadProfiles();
  const idx = list.findIndex((x) => x.id === p.id);
  if (idx >= 0) list[idx] = p;
  else list.push(p);
  writeProfiles(list);
  emitProfilesChanged();
}

export function removeProfile(id: string) {
  void deleteAvatarBlob(id);
  const list = loadProfiles();
  const next = list.filter((p) => p.id !== id);
  if (next.length !== list.length) {
    writeProfiles(next);
    emitProfilesChanged();
  }
}

/**
 * Renaming a profile has to reach the setup slots, the live game and the
 * archive views without a reload — so the store broadcasts, and holders re-sync
 * their profile-linked slots to the profile's current name and avatar.
 */
export function emitProfilesChanged() {
  try {
    window.dispatchEvent(new Event(PROFILES_CHANGED_EVENT));
  } catch {
    // ignore — nothing to do if the event cannot be dispatched
  }
}

export function onProfilesChanged(handler: () => void): () => void {
  window.addEventListener(PROFILES_CHANGED_EVENT, handler);
  return () => window.removeEventListener(PROFILES_CHANGED_EVENT, handler);
}

/**
 * Re-sync one slot to its profile's current name/avatar. A slot whose profile
 * was deleted keeps its last-known values. Returns the same reference when
 * nothing changed, so callers can skip needless re-renders and storage writes.
 */
export function syncToProfile<T extends PlayerRef>(slot: T): T {
  const p = getProfile(slot.id);
  if (!p) return slot;
  if (slot.name === p.name && slot.avatar === p.avatar) return slot;
  return { ...slot, name: p.name, avatar: p.avatar };
}

/**
 * The live profile behind a remembered id, as a slot ref — or null when that
 * profile is gone. A remembered setup must not re-seat a deleted player.
 */
export function profileSlot(id: string | null | undefined): PlayerRef | null {
  const p = id ? getProfile(id) : undefined;
  return p ? { id: p.id, name: p.name, avatar: p.avatar } : null;
}

export function syncAllToProfiles<T extends PlayerRef>(slots: T[]): T[] {
  let changed = false;
  const next = slots.map((s) => {
    const synced = syncToProfile(s);
    if (synced !== s) changed = true;
    return synced;
  });
  return changed ? next : slots;
}

export function makeProfileId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The thumbnail is the one that lands in localStorage, base64 and all, so it
 * stays small: 192px keeps the biggest avatar the app renders (h-20, so 80 CSS
 * px) sharp on a 2-3x screen for ~15 KB. The full size is a Blob in IndexedDB,
 * where there is room for it, and is only ever loaded by the lightbox.
 */
const THUMB_SIZE = 192;
const THUMB_QUALITY = 0.8;
const FULL_SIZE = 1024;
const FULL_QUALITY = 0.85;

/** A processed photo: the thumbnail to store on the profile, plus the original. */
export interface ProcessedAvatar {
  thumb: string;
  full: Blob;
}

/** Centre-crop the largest square that fits, scaled to at most `size`. */
function drawSquare(img: HTMLImageElement, size: number): HTMLCanvasElement | null {
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  // Never upscale a small source: that only inflates the stored bytes.
  const target = Math.round(Math.min(size, side));

  const canvas = document.createElement("canvas");
  canvas.width = target;
  canvas.height = target;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Set after sizing the canvas — a resize resets the context state. Browsers
  // otherwise pick a cheap sampler, which shows badly when a 12MP photo
  // collapses to a few hundred pixels.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);
  return canvas;
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** The full-size photo behind a profile, or null when there is none stored. */
export function loadAvatarBlob(id: string): Promise<Blob | null> {
  return idbGet<Blob>(AVATAR_STORE, id);
}

export function saveAvatarBlob(id: string, blob: Blob): Promise<void> {
  return idbPut(AVATAR_STORE, blob, id);
}

export function deleteAvatarBlob(id: string): Promise<void> {
  return idbDelete(AVATAR_STORE, id);
}

/**
 * Turn a user-selected image file into a thumbnail data URL plus a full-size
 * JPEG blob: reject non-images, centre-crop to a square, downscale both and
 * compress. The raw camera photo is never stored as-is.
 */
export function processAvatarFile(file: File): Promise<ProcessedAvatar> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Not an image file"));
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = async () => {
      try {
        const thumbCanvas = drawSquare(img, THUMB_SIZE);
        const fullCanvas = drawSquare(img, FULL_SIZE);
        if (!thumbCanvas || !fullCanvas) {
          reject(new Error("Canvas not supported"));
          return;
        }
        const full = await canvasBlob(fullCanvas, FULL_QUALITY);
        if (!full) {
          reject(new Error("Failed to encode image"));
          return;
        }
        resolve({ thumb: thumbCanvas.toDataURL("image/jpeg", THUMB_QUALITY), full });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Failed to process image"));
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image"));
    };

    img.src = url;
  });
}
