import { useEffect, useRef, useState } from "react";
import { useTranslation } from "../hooks/useTranslation";
import {
  DEFAULT_TRIGGER,
  THUMB_SIZE,
  createTriggerState,
  markCaptured,
  updateTrigger,
  type Thumb,
} from "../autoscore/stillTrigger";
import { lockFocus, type FocusLock } from "../autoscore/cameraFocus";

// #/autoscore/capture — collects training photos hands-free. The phone films the
// board; whenever the picture changes and then settles (a dart landed, the darts
// were pulled) it takes a photo and sends it to the PC serving the app, which
// saves it into train_photos/ (vite.autoscoreUpload.js). Without that server
// (e.g. on GitHub Pages) each photo is downloaded instead.

/** Chrome's ImageCapture: full-resolution stills from a live camera. Not in lib.dom. */
type ImageCaptureLike = { takePhoto(): Promise<Blob> };
declare global {
  interface Window {
    ImageCapture?: new (track: MediaStreamTrack) => ImageCaptureLike;
  }
}

type Server = { ok: true; count: number } | { ok: false };
type Sensitivity = "low" | "normal" | "high";

const TICK_MS = 150;
const SCENE_FRACTION: Record<Sensitivity, number> = { low: 0.003, normal: DEFAULT_TRIGGER.sceneFraction, high: 0.0008 };
const UPLOAD_URL = `${import.meta.env.BASE_URL}__autoscore/upload`;
const PING_URL = `${import.meta.env.BASE_URL}__autoscore/ping`;

function stamp(d = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

export default function AutoScoreCapturePage() {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<string | null>(null);
  const [aspect, setAspect] = useState(4 / 3);
  const [server, setServer] = useState<Server | null>(null);
  const [taken, setTaken] = useState(0);
  const [lastUrl, setLastUrl] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [fullRes, setFullRes] = useState(true);
  const [sensitivity, setSensitivity] = useState<Sensitivity>("normal");
  const [metrics, setMetrics] = useState({ motion: 0, scene: 0 });
  const [focus, setFocus] = useState<FocusLock | "focusing" | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureRef = useRef<ImageCaptureLike | null>(null);
  const thumbCanvas = useRef<HTMLCanvasElement | null>(null);
  const trigger = useRef(createTriggerState());
  const busy = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  // Settings the capture loop reads without restarting.
  const live = useRef({ paused, fullRes, sensitivity, server });
  useEffect(() => {
    live.current = { paused, fullRes, sensitivity, server };
  }, [paused, fullRes, sensitivity, server]);
  const [hasStills, setHasStills] = useState(false);

  const supported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  function stop() {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    captureRef.current = null;
    setFocus(null);
    void wakeRef.current?.release().catch(() => {});
    wakeRef.current = null;
    setRunning(false);
  }

  // Camera off and screen lock released when leaving the page.
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      void wakeRef.current?.release().catch(() => {});
    },
    [],
  );
  useEffect(() => () => {
    if (lastUrl) URL.revokeObjectURL(lastUrl);
  }, [lastUrl]);

  // Keep the screen on; Android drops the lock whenever the page is hidden.
  useEffect(() => {
    if (!running) return;
    const request = () => {
      if (document.visibilityState === "visible")
        navigator.wakeLock?.request("screen").then((w) => (wakeRef.current = w)).catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => document.removeEventListener("visibilitychange", request);
  }, [running]);

  async function start() {
    setError(null);
    // The click is the user gesture that lets the beep play later.
    audioRef.current ??= new AudioContext();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 3072 } },
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const s = track.getSettings();
      if (s.width && s.height) {
        setResolution(`${s.width}×${s.height}`);
        setAspect(s.width / s.height);
      }
      captureRef.current = window.ImageCapture ? new window.ImageCapture(track) : null;
      setHasStills(!!captureRef.current);
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      trigger.current = createTriggerState();
      setRunning(true);
      setPaused(false);
      void focusNow(track);
      try {
        const r = await fetch(PING_URL);
        const body = r.ok && (r.headers.get("content-type") ?? "").includes("json") ? await r.json() : null;
        setServer(body?.ok ? { ok: true, count: body.count } : { ok: false });
      } catch {
        setServer({ ok: false });
      }
    } catch (e) {
      setError(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
      stop();
    }
  }

  /**
   * Focuses on the board and holds it there, so autofocus cannot change the
   * framing between photos. No photos are taken meanwhile, and the trigger starts
   * fresh afterwards — the refocus itself must not count as a change.
   */
  async function focusNow(track = streamRef.current?.getVideoTracks()[0]) {
    if (!track || busy.current) return;
    busy.current = true;
    setFocus("focusing");
    try {
      setFocus(await lockFocus(track));
    } finally {
      trigger.current = createTriggerState();
      busy.current = false;
    }
  }

  /** The centre square of the current frame as a small greyscale thumbnail. */
  function grabThumb(): Thumb | null {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const canvas = (thumbCanvas.current ??= Object.assign(document.createElement("canvas"), {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
    }));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const size = Math.min(video.videoWidth, video.videoHeight);
    ctx.drawImage(video, (video.videoWidth - size) / 2, (video.videoHeight - size) / 2, size, size, 0, 0, THUMB_SIZE, THUMB_SIZE);
    const { data } = ctx.getImageData(0, 0, THUMB_SIZE, THUMB_SIZE);
    const grey = new Uint8Array(THUMB_SIZE * THUMB_SIZE);
    for (let i = 0; i < grey.length; i++) grey[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
    return grey;
  }

  async function frameBlob(): Promise<Blob> {
    if (live.current.fullRes && captureRef.current) {
      try {
        return await captureRef.current.takePhoto();
      } catch {
        // Some phones refuse stills while streaming; fall back to a video frame.
      }
    }
    const video = videoRef.current!;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.92),
    );
  }

  function beep() {
    const ctx = audioRef.current;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 1320;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }

  async function capture(thumb: Thumb | null) {
    if (busy.current) return;
    busy.current = true;
    try {
      const blob = await frameBlob();
      const name = `capture_${stamp()}`;
      const srv = live.current.server;
      if (srv?.ok) {
        const r = await fetch(`${UPLOAD_URL}?name=${name}`, {
          method: "POST",
          headers: { "Content-Type": "image/jpeg" },
          body: blob,
        });
        const body = await r.json().catch(() => null);
        if (!r.ok || !body?.ok) throw new Error(body?.error ?? `HTTP ${r.status}`);
        setServer({ ok: true, count: body.count });
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${name}.jpg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }
      setTaken((n) => n + 1);
      setLastUrl(URL.createObjectURL(blob));
      beep();
      setFlash(true);
      setTimeout(() => setFlash(false), 150);
      setError(null);
    } catch (e) {
      setError(t("autoscore.capture.saveFailed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      // The scene at this photo is the new reference, even if saving failed:
      // otherwise it would fire again on every tick.
      const now = thumb ?? grabThumb();
      if (now) markCaptured(trigger.current, now);
      busy.current = false;
    }
  }

  // The capture loop.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (live.current.paused || busy.current) return;
      const thumb = grabThumb();
      if (!thumb) return;
      const fire = updateTrigger(trigger.current, thumb, performance.now(), {
        ...DEFAULT_TRIGGER,
        sceneFraction: SCENE_FRACTION[live.current.sensitivity],
      });
      setMetrics({ motion: trigger.current.motion, scene: trigger.current.scene });
      if (fire) void capture(thumb);
    }, TICK_MS);
    return () => window.clearInterval(id);
    // capture/grabThumb read refs only; restarting the loop on every render would reset nothing useful.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  const pct = (x: number) => `${(x * 100).toFixed(2)} %`;

  return (
    <main className="mx-auto max-w-3xl px-4 py-4">
      <h1 className="text-xl font-bold text-white">{t("autoscore.capture.title")}</h1>
      <p className="mt-1 text-sm text-slate-400">{t("autoscore.capture.subtitle")}</p>

      {!supported && <p className="mt-3 text-sm text-amber-200">{t("autoscore.capture.insecure")}</p>}

      <div
        className="relative mt-3 w-full overflow-hidden rounded-xl border border-slate-700 bg-black"
        style={{ aspectRatio: String(aspect), display: running ? undefined : "none" }}
      >
        <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-contain" />
        {/* The centre square: what training uses. Keep the board inside it. */}
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 aspect-square -translate-x-1/2 -translate-y-1/2 border-2 border-dashed border-cyan-300/70"
          style={aspect >= 1 ? { height: "100%" } : { width: "100%" }}
        />
        {paused && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-lg font-semibold text-white">
            {t("autoscore.capture.paused")}
          </div>
        )}
        {flash && <div className="absolute inset-0 bg-white/60" />}
        <div className="absolute top-2 left-2 rounded-lg bg-black/60 px-2 py-1 text-sm font-semibold tabular-nums text-white">
          📸 {taken}
          {server?.ok && <span className="text-slate-300"> · {t("autoscore.capture.onPc", { n: server.count })}</span>}
        </div>
        {lastUrl && (
          <img src={lastUrl} alt="" className="absolute right-2 bottom-2 h-20 w-20 rounded-lg border border-white/60 object-cover" />
        )}
      </div>

      {!running ? (
        <button
          onClick={() => void start()}
          disabled={!supported}
          className="mt-4 h-14 w-full rounded-xl bg-cyan-400 text-lg font-bold text-slate-950 transition hover:opacity-90 disabled:bg-slate-800 disabled:text-slate-500"
        >
          {t("autoscore.capture.start")}
        </button>
      ) : (
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button
            onClick={() => setPaused((p) => !p)}
            className="h-14 rounded-xl border border-slate-600 bg-slate-800 font-semibold text-slate-100 transition hover:bg-slate-700"
          >
            {paused ? t("autoscore.capture.resume") : t("autoscore.capture.pause")}
          </button>
          <button
            onClick={() => void capture(null)}
            className="h-14 rounded-xl bg-cyan-400 text-lg font-bold text-slate-950 transition hover:opacity-90"
          >
            📷 {t("autoscore.capture.now")}
          </button>
          <button
            onClick={stop}
            className="h-14 rounded-xl border border-rose-500/40 bg-rose-500/10 font-semibold text-rose-200 transition hover:bg-rose-500/20"
          >
            {t("autoscore.capture.stop")}
          </button>
        </div>
      )}

      {error && <p className="mt-3 break-words text-sm text-red-300">{error}</p>}

      {running && (
        <div className="mt-4 space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm">
          <p className={server?.ok ? "text-emerald-300" : "text-amber-200"}>
            {server === null
              ? "…"
              : server.ok
                ? t("autoscore.capture.toPc")
                : t("autoscore.capture.toDownloads")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">{t("autoscore.capture.sensitivity")}</span>
            {(["low", "normal", "high"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSensitivity(s)}
                className={`rounded-lg px-3 py-1 ${
                  sensitivity === s ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/60" : "bg-slate-800 text-slate-300"
                }`}
              >
                {t(`autoscore.capture.sens.${s}`)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                focus === "focusing" || focus === null
                  ? "text-slate-300"
                  : focus.kind === "locked"
                    ? "text-emerald-300"
                    : "text-amber-200"
              }
            >
              {focus === "focusing" || focus === null
                ? t("autoscore.capture.focusing")
                : focus.kind === "unsupported"
                  ? t("autoscore.capture.focusUnsupported")
                  : focus.distance !== null
                    ? t("autoscore.capture.focusLockedAt", { m: focus.distance.toFixed(2) })
                    : t("autoscore.capture.focusLocked")}
            </span>
            <button
              onClick={() => void focusNow()}
              disabled={focus === "focusing"}
              className="rounded-lg bg-slate-800 px-3 py-1 text-slate-200 disabled:opacity-40"
            >
              🎯 {t("autoscore.capture.refocus")}
            </button>
          </div>
          {hasStills && (
            <label className="flex items-center gap-2 text-slate-300">
              <input type="checkbox" checked={fullRes} onChange={(e) => setFullRes(e.target.checked)} />
              {t("autoscore.capture.fullRes")}
            </label>
          )}
          <p className="text-xs tabular-nums text-slate-500">
            {resolution && `${t("autoscore.capture.video")}: ${resolution} · `}
            {t("autoscore.capture.metrics", { motion: pct(metrics.motion), scene: pct(metrics.scene) })}
          </p>
        </div>
      )}

      <p className="mt-4 text-xs text-slate-500">{t("autoscore.capture.explain")}</p>
    </main>
  );
}
