import { useState } from "react";
import { useTranslation } from "../hooks/useTranslation";

// #/autoscore/speed — how fast this device runs a detector of the size the
// auto-scorer will use. The model is untrained (exported by
// training/export_onnx.py into public/models/speedtest.onnx, which git ignores),
// but speed depends on the network's shape and input size, not on its weights,
// so the timings carry over to the trained model.

type Backend = "webgpu" | "wasm";

type Result = {
  backend: Backend;
  loadMs: number;
  firstMs: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  runs: number;
  outputShape: string;
};

const MODEL_URL = `${import.meta.env.BASE_URL}models/speedtest.onnx`;
const TIMED_RUNS = 10;
const WARMUP_RUNS = 2;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export default function AutoScoreSpeedPage() {
  const { t } = useTranslation();
  const [running, setRunning] = useState<Backend | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);

  const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;

  async function run(backend: Backend) {
    setRunning(backend);
    setError(null);
    try {
      // Loaded on demand so onnxruntime never weighs on the rest of the app.
      const ort = await import("onnxruntime-web/webgpu");
      const t0 = performance.now();
      const response = await fetch(MODEL_URL);
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || type.includes("text/html")) throw new Error(t("autoscore.speed.noModel"));
      const bytes = new Uint8Array(await response.arrayBuffer());
      const session = await ort.InferenceSession.create(bytes, { executionProviders: [backend] });
      const loadMs = performance.now() - t0;

      const [, , h, w] = (session.inputMetadata[0] as { shape?: (number | string)[] }).shape?.map(Number) ?? [];
      const size = Number.isFinite(h) && Number.isFinite(w) ? [h, w] : [800, 800];
      const data = new Float32Array(3 * size[0] * size[1]);
      for (let i = 0; i < data.length; i++) data[i] = Math.random();
      const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", data, [1, 3, size[0], size[1]]) };

      const once = async () => {
        const s = performance.now();
        const out = await session.run(feeds);
        const ms = performance.now() - s;
        return { ms, out };
      };

      const first = await once();
      const outputShape = first.out[session.outputNames[0]].dims.join("×");
      for (let i = 1; i < WARMUP_RUNS; i++) await once();
      const times: number[] = [];
      for (let i = 0; i < TIMED_RUNS; i++) times.push((await once()).ms);
      await session.release();

      setResults((r) => [
        ...r.filter((x) => x.backend !== backend),
        {
          backend,
          loadMs,
          firstMs: first.ms,
          medianMs: median(times),
          minMs: Math.min(...times),
          maxMs: Math.max(...times),
          runs: times.length,
          outputShape,
        },
      ]);
    } catch (e) {
      setError(`${backend}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(null);
    }
  }

  const facts: [string, string][] = [
    [t("autoscore.speed.secure"), window.isSecureContext ? "✓" : "✗"],
    [t("autoscore.speed.webgpu"), hasWebGpu ? "✓" : "✗"],
    [t("autoscore.speed.isolated"), window.crossOriginIsolated ? "✓" : "✗"],
    [t("autoscore.speed.cores"), String(navigator.hardwareConcurrency ?? "?")],
  ];

  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      <h1 className="text-xl font-bold text-white">{t("autoscore.speed.title")}</h1>
      <p className="mt-1 text-sm text-slate-400">{t("autoscore.speed.subtitle")}</p>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-400">{k}</dt>
            <dd className="text-right tabular-nums text-slate-100">{v}</dd>
          </div>
        ))}
      </dl>
      {!window.isSecureContext && (
        <p className="mt-2 text-xs text-amber-200">{t("autoscore.speed.insecureHint")}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {(["webgpu", "wasm"] as const).map((b) => (
          <button
            key={b}
            onClick={() => void run(b)}
            disabled={running !== null || (b === "webgpu" && !hasWebGpu)}
            className="rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-4 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-500/25 disabled:opacity-40"
          >
            {running === b ? t("autoscore.speed.running") : t("autoscore.speed.run", { backend: b === "webgpu" ? "WebGPU" : "WASM" })}
          </button>
        ))}
      </div>

      {error && <p className="mt-3 break-words text-sm text-red-300">{error}</p>}

      {results.length > 0 && (
        <table className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-900 text-sm">
          <thead>
            <tr className="text-slate-400">
              <th className="p-2 text-left font-normal"></th>
              {results.map((r) => (
                <th key={r.backend} className="p-2 text-right font-semibold text-slate-100">
                  {r.backend === "webgpu" ? "WebGPU" : "WASM"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {(
              [
                [t("autoscore.speed.median", { n: TIMED_RUNS }), (r: Result) => `${r.medianMs.toFixed(0)} ms`],
                [t("autoscore.speed.range"), (r: Result) => `${r.minMs.toFixed(0)}–${r.maxMs.toFixed(0)} ms`],
                [t("autoscore.speed.first"), (r: Result) => `${r.firstMs.toFixed(0)} ms`],
                [t("autoscore.speed.load"), (r: Result) => `${r.loadMs.toFixed(0)} ms`],
                [t("autoscore.speed.output"), (r: Result) => r.outputShape],
              ] as [string, (r: Result) => string][]
            ).map(([label, value]) => (
              <tr key={label} className="border-t border-slate-800">
                <td className="p-2 text-slate-400">{label}</td>
                {results.map((r) => (
                  <td key={r.backend} className="p-2 text-right text-slate-100">
                    {value(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-3 text-xs text-slate-500">{t("autoscore.speed.explain")}</p>
    </main>
  );
}
