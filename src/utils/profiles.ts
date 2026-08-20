// Player profiles CRUD, persisted to localStorage under `darts-player-profiles`
// as a plain array of Profile records. Reads are defensive (bad/legacy blobs
// degrade to an empty list), mirroring the pattern in utils/matchHistory.ts.

export interface Profile {
  /** Stable hidden id — two players may share a name, never an id. */
  id: string;
  name: string;
  /** Compressed square avatar as a JPEG data URL, or undefined when none is set. */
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
 * Turn a user-selected image file into a compact square avatar data URL: reject
 * non-images, centre-crop to a square, downscale to 128×128 and JPEG-compress —
 * localStorage is the backing store, so the raw camera photo cannot go in.
 */
export function processAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Not an image file"));
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const SIZE = 128;
        const canvas = document.createElement("canvas");
        canvas.width = SIZE;
        canvas.height = SIZE;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas not supported"));
          return;
        }
        // Centre-crop the largest square that fits within the source image.
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, SIZE, SIZE);
        resolve(canvas.toDataURL("image/jpeg", 0.8));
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
