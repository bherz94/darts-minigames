/**
 * Darts caller playback — copy this into the app (e.g. src/lib/caller.ts).
 *
 * Plays the static MP3s produced by caller-generation. No network calls to
 * any TTS service at runtime; the whole pack ships with the app.
 *
 *   import { caller } from "./lib/caller";
 *
 *   caller.unlock();                 // once, from a real user gesture
 *   caller.preloadCommon();          // optional warm-up
 *   caller.score(140);               // "one hundred and forty!"
 *   caller.call("bust");
 *   caller.sequence(["180", "great-darts"]);
 */

type Manifest = {
  basePath: string;
  scores: number[];
  specials: string[];
};

/**
 * Vite's base path, so this keeps working when the app is served from a
 * subdirectory (darts-minigames builds with base "/darts-minigames/").
 * Read defensively so the module also works outside a Vite bundle.
 */
const VITE_BASE =
  (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";

const DEFAULT_BASE_PATH = `${VITE_BASE.replace(/\/$/, "")}/audio/caller`;

/** Warmed on unlock: the calls a leg hits most often. */
const COMMON_CLIPS = [
  "026", "041", "045", "060", "081", "100", "140", "180",
  "bust", "no-score", "game-shot", "you-require",
];

let basePath = DEFAULT_BASE_PATH;
let volume = 1;
let muted = false;
let unlocked = false;

let manifest: Manifest | null = null;
let manifestLoad: Promise<Manifest | null> | null = null;

const elements = new Map<string, HTMLAudioElement>();

/** Serialises playback so two calls never talk over each other. */
let queue: Promise<void> = Promise.resolve();
let playing: HTMLAudioElement | null = null;

function url(clip: string): string {
  return `${basePath}/${clip}.mp3`;
}

function element(clip: string): HTMLAudioElement {
  let audio = elements.get(clip);

  if (!audio) {
    audio = new Audio(url(clip));
    audio.preload = "auto";
    elements.set(clip, audio);
  }

  audio.volume = muted ? 0 : volume;
  return audio;
}

/** 7 -> "007", matching the generated filenames. */
export function scoreClip(score: number): string {
  return String(score).padStart(3, "0");
}

async function loadManifest(): Promise<Manifest | null> {
  if (manifest) return manifest;

  manifestLoad ??= fetch(`${basePath}/manifest.json`)
    .then((response) => (response.ok ? response.json() : null))
    .then((data: Manifest | null) => {
      manifest = data;
      return data;
    })
    .catch(() => null);

  return manifestLoad;
}

/**
 * True when the clip exists. Without a manifest we optimistically say yes and
 * let a failed load resolve as a silent no-op.
 */
function exists(clip: string): boolean {
  if (!manifest) return true;

  return /^\d{3}$/.test(clip)
    ? manifest.scores.includes(Number(clip))
    : manifest.specials.includes(clip);
}

function playOnce(clip: string): Promise<void> {
  if (muted || !exists(clip)) return Promise.resolve();

  const audio = element(clip);

  return new Promise<void>((resolve) => {
    const finish = () => {
      audio.removeEventListener("ended", finish);
      audio.removeEventListener("error", finish);
      if (playing === audio) playing = null;
      resolve();
    };

    audio.addEventListener("ended", finish);
    audio.addEventListener("error", finish);

    // Rewind so rapid repeats of the same clip still play.
    audio.currentTime = 0;
    playing = audio;

    // A rejected play() means autoplay is still blocked — never throw at the
    // caller, a missed voice line must not break the scoring flow.
    audio.play().catch(finish);
  });
}

function enqueue(clips: string[]): Promise<void> {
  queue = queue.then(async () => {
    for (const clip of clips) {
      await playOnce(clip);
    }
  });

  return queue;
}

export const caller = {
  /** Point at a different folder if the assets are not at /audio/caller. */
  configure(options: { basePath?: string; volume?: number }): void {
    if (options.basePath !== undefined) {
      basePath = options.basePath.replace(/\/$/, "");
      manifest = null;
      manifestLoad = null;
      elements.clear();
    }

    if (options.volume !== undefined) {
      volume = Math.min(1, Math.max(0, options.volume));
      for (const audio of elements.values()) {
        audio.volume = muted ? 0 : volume;
      }
    }
  },

  /**
   * Call from the first real user gesture (tap on "Start game"). iOS and
   * Chrome refuse audio until then; playing a muted clip here buys the
   * permission so the first real call is not swallowed.
   */
  unlock(): void {
    if (unlocked) return;
    unlocked = true;

    void loadManifest();

    const probe = element(COMMON_CLIPS[0]);
    const restore = probe.volume;
    probe.volume = 0;

    probe
      .play()
      .then(() => {
        probe.pause();
        probe.currentTime = 0;
        probe.volume = restore;
      })
      .catch(() => {
        probe.volume = restore;
      });
  },

  /** Fetch the frequently used clips so the first call is instant. */
  preloadCommon(): void {
    for (const clip of COMMON_CLIPS) element(clip).load();
  },

  preload(clips: string[]): void {
    for (const clip of clips) element(clip).load();
  },

  /** Announce a three-dart score (0-180). */
  score(value: number): Promise<void> {
    return enqueue([scoreClip(value)]);
  },

  /** Play a named special call, e.g. "bust", "game-shot", "game-on". */
  call(name: string): Promise<void> {
    return enqueue([name]);
  },

  /**
   * Checkout announcement: "You require ..." then the remaining score.
   *
   * The number comes from the flat `require-N` recording rather than the score
   * clip of the same value. Score clips are a reaction to a visit and are
   * performed as one ("[excited] One hundred and forty!"), which after "You
   * require" sounds like the caller is celebrating; a requirement is
   * information and is read level. The single digits also differ in wording —
   * the score files say "Five scored."
   *
   * Resolved inside the queue rather than up front: the manifest may still be
   * in flight, and packs generated before the flat readings existed only have
   * `require-1` to `require-9`, so anything missing falls back to the score
   * clip instead of going silent.
   */
  require(remaining: number): Promise<void> {
    queue = queue.then(async () => {
      await loadManifest();

      const flat = `require-${remaining}`;
      await playOnce("you-require");
      await playOnce(exists(flat) ? flat : scoreClip(remaining));
    });

    return queue;
  },

  /** Play several clips back to back, e.g. ["180", "great-darts"]. */
  sequence(clips: string[]): Promise<void> {
    return enqueue(clips);
  },

  setMuted(value: boolean): void {
    muted = value;

    for (const audio of elements.values()) {
      audio.volume = muted ? 0 : volume;
    }

    if (muted) caller.stop();
  },

  isMuted(): boolean {
    return muted;
  },

  /** Cut playback and drop anything still queued. */
  stop(): void {
    if (playing) {
      playing.pause();
      playing.currentTime = 0;
      playing = null;
    }

    queue = Promise.resolve();
  },
};
