// Vite plugin: lets the auto-score capture page (#/autoscore/capture) send photos
// straight to this PC. POST <base>__autoscore/upload?name=<file>.jpg with a JPEG
// body writes train_photos/<file>.jpg; GET <base>__autoscore/ping says whether
// saving works. Only the dev and preview servers have it — the GitHub Pages
// build is static, so there the capture page falls back to downloads.
//
// The servers run with --host for the phone, so anyone on the home network
// could reach this. It only ever writes .jpg files with a cleaned-up name into
// train_photos/, up to 25 MB each, and never overwrites a file.

import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 25 * 1024 * 1024;
const OUT_DIR = path.resolve("train_photos");

function middleware(req, res, next) {
  const url = new URL(req.url ?? "", "http://x");
  if (!url.pathname.endsWith("/__autoscore/ping") && !url.pathname.endsWith("/__autoscore/upload")) return next();

  const reply = (status, body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };

  if (url.pathname.endsWith("/ping")) {
    const count = fs.existsSync(OUT_DIR) ? fs.readdirSync(OUT_DIR).filter((f) => f.endsWith(".jpg")).length : 0;
    return reply(200, { ok: true, folder: "train_photos", count });
  }
  if (req.method !== "POST") return reply(405, { error: "POST only" });
  if (!(req.headers["content-type"] ?? "").startsWith("image/jpeg")) return reply(415, { error: "JPEG only" });

  const base = (url.searchParams.get("name") ?? "")
    .replace(/\.jpe?g$/i, "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 80);
  if (!base) return reply(400, { error: "missing name" });

  const chunks = [];
  let size = 0;
  let aborted = false;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BYTES) {
      aborted = true;
      reply(413, { error: "too large" });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (aborted) return;
    fs.mkdirSync(OUT_DIR, { recursive: true });
    let name = `${base}.jpg`;
    for (let i = 2; fs.existsSync(path.join(OUT_DIR, name)); i++) name = `${base}-${i}.jpg`;
    fs.writeFileSync(path.join(OUT_DIR, name), Buffer.concat(chunks));
    const count = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith(".jpg")).length;
    reply(200, { ok: true, name, count });
  });
}

export default function autoscoreUpload() {
  return {
    name: "autoscore-upload",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
