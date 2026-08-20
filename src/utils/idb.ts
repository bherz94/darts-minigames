/**
 * Minimal IndexedDB wrapper — no dependencies, promise-based, and never throws.
 *
 * localStorage is a synchronous 5 MB bucket shared by everything this app
 * stores, and base64 costs a further 33% on top of every image byte. Avatars
 * and the match archive are the two things that grow without bound, so they
 * live here instead: blobs go in raw, and the quota is disk-based rather than
 * a fixed 5 MB.
 *
 * Every call resolves to a fallback (null / an empty array) rather than
 * rejecting. If storage is unavailable — a browser with IndexedDB disabled —
 * the app runs without an archive rather than breaking.
 */

const DB_NAME = "darts-minigames";
const DB_VERSION = 1;

/** Avatar blobs, keyed by profile id (out-of-line keys). */
export const AVATAR_STORE = "avatars";
/** `StoredMatch` records, keyed by their own `id` field. */
export const MATCH_STORE = "matches";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(AVATAR_STORE)) {
          db.createObjectStore(AVATAR_STORE);
        }
        if (!db.objectStoreNames.contains(MATCH_STORE)) {
          db.createObjectStore(MATCH_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function run<T>(
  store: string,
  mode: IDBTransactionMode,
  request: (s: IDBObjectStore) => IDBRequest,
  fallback: T,
): Promise<T> {
  const db = await openDb();
  if (!db) return fallback;

  return new Promise<T>((resolve) => {
    try {
      const tx = db.transaction(store, mode);
      const req = request(tx.objectStore(store));
      req.onsuccess = () => resolve((req.result as T) ?? fallback);
      req.onerror = () => resolve(fallback);
      tx.onabort = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

export function idbGet<T>(store: string, key: IDBValidKey): Promise<T | null> {
  return run<T | null>(store, "readonly", (s) => s.get(key), null);
}

export function idbGetAll<T>(store: string): Promise<T[]> {
  return run<T[]>(store, "readonly", (s) => s.getAll(), []);
}

/** Pass `key` only for stores with out-of-line keys (avatars). */
export function idbPut(store: string, value: unknown, key?: IDBValidKey): Promise<void> {
  return run<void>(
    store,
    "readwrite",
    // A store with a key path rejects an explicit key, even an undefined one.
    (s) => (key === undefined ? s.put(value) : s.put(value, key)),
    undefined,
  ).then(() => undefined);
}

export function idbDelete(store: string, key: IDBValidKey): Promise<void> {
  return run<void>(store, "readwrite", (s) => s.delete(key), undefined).then(() => undefined);
}

export function idbClear(store: string): Promise<void> {
  return run<void>(store, "readwrite", (s) => s.clear(), undefined).then(() => undefined);
}
