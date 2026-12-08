#!/usr/bin/env node
/**
 * Sculta live preview bridge — zero-dependency static server + Server-Sent Events.
 *
 *   node viewer/live-server.mjs [--port 8123] [--host 127.0.0.1] [--live viewer/live]
 *
 * Routes
 *   GET  /                     -> redirect to /viewer/
 *   GET  /viewer/              -> the workbench (same files as `python -m http.server`)
 *   GET  /live/events          -> SSE stream; emits the current manifest on connect and
 *                                 again whenever `viewer/live/current.json` changes
 *   GET  /live/current.*       -> the latest GLB / PNG / SVG / manifest
 *   POST /live/render          -> { code, scene?, view?, size?, strict? } evaluate a
 *                                 script in Node WASM, publish it, and push to every tab
 *
 * Any producer can drive the page: the MCP server with SCULTA_LIVE_DIR, or an HTTP
 * POST to /live/render.
 */

import { createServer } from "node:http";
import { mkdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSculta } from "../lib/index.mjs";
import { publishLive } from "../lib/live.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../", import.meta.url)));

function argValue(argv, ...names) {
  for (let i = 0; i < argv.length; i++) {
    for (const name of names) {
      if (argv[i] === name && i + 1 < argv.length) return argv[i + 1];
      if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
    }
  }
  return null;
}

const argv = process.argv.slice(2);
const PORT = Number(argValue(argv, "--port", "-p") ?? process.env.PORT ?? 8123);
const HOST = argValue(argv, "--host") ?? process.env.HOST ?? "127.0.0.1";
const LIVE_DIR = resolve(
  REPO_ROOT,
  argValue(argv, "--live") ?? process.env.SCULTA_LIVE_DIR ?? "viewer/live",
);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".step": "application/step",
  ".stp": "application/step",
  ".stl": "model/stl",
  ".3mf": "model/3mf",
  ".obj": "text/plain; charset=utf-8",
  ".blend": "application/octet-stream",
  ".sculta": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
const isInside = (root, abs) => norm(abs) === norm(root) || norm(abs).startsWith(norm(root) + sep);

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  cors(res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-cache",
  });
  res.end(body);
}

function sendText(res, status, text) {
  cors(res);
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-cache",
  });
  res.end(text);
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`request body exceeds ${limit} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

/* ------------------------------------------------------------------ SSE hub */

const clients = new Set();
let lastStamp = "";
let polling = false;

function broadcast(manifest) {
  const payload = `data: ${JSON.stringify(manifest)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

async function pollLive() {
  if (polling) return;
  polling = true;
  try {
    const file = join(LIVE_DIR, "current.json");
    const info = await stat(file);
    const stamp = `${info.mtimeMs}:${info.size}`;
    if (stamp !== lastStamp) {
      lastStamp = stamp;
      const manifest = JSON.parse(await readFile(file, "utf-8"));
      broadcast(manifest);
      console.log(
        `[live] #${manifest.seq} · ${manifest.count ?? "?"} part(s) · ${manifest.source ?? "file"}`,
      );
    }
  } catch {
    // No bundle yet (or a partially written manifest) — try again next tick.
  } finally {
    polling = false;
  }
}

/* --------------------------------------------------------------- render API */

let enginePromise = null;
function getEngine() {
  if (!enginePromise) enginePromise = loadSculta();
  return enginePromise;
}

let renderChain = Promise.resolve();
function enqueue(fn) {
  const next = renderChain.then(fn, fn);
  renderChain = next.catch(() => {});
  return next;
}

async function renderCode(payload) {
  const engine = await getEngine();
  const session = engine.createSession();
  try {
    let obs;
    try {
      obs = session.eval(payload.code, { strict: payload.strict !== false });
    } catch (err) {
      throw Object.assign(new Error(err instanceof Error ? err.message : String(err)), {
        status: 422,
      });
    }
    if (!obs || obs.ok === false) {
      throw Object.assign(new Error(obs?.text || "eval failed"), { status: 422 });
    }

    let lint = null;
    try {
      const raw = session.lint();
      lint = { clean: raw.clean, text: raw.text, findings: raw.findings };
    } catch {
      // lint is advisory
    }

    const manifest = await publishLive(session, LIVE_DIR, {
      view: typeof payload.view === "string" ? payload.view : "iso",
      size: Number.isInteger(payload.size) ? payload.size : 900,
      scene: typeof payload.scene === "boolean" ? payload.scene : undefined,
      text: obs.text,
      elapsed_ms: obs.elapsed_ms,
      lint,
      source: "bridge",
    });
    if (!manifest) throw Object.assign(new Error("script produced no parts"), { status: 422 });
    // Mark the manifest as already-seen so the stat poller does not re-broadcast it.
    try {
      const info = await stat(join(LIVE_DIR, "current.json"));
      lastStamp = `${info.mtimeMs}:${info.size}`;
    } catch {
      // non-fatal
    }
    broadcast(manifest);
    return manifest;
  } finally {
    try {
      session.free();
    } catch {
      // already gone
    }
    if (engine._trapped) enginePromise = null;
  }
}

/* ------------------------------------------------------------------ static */

async function serveStatic(req, res, pathname) {
  let rel = pathname;
  if (rel.endsWith("/")) rel += "index.html";
  const abs = resolve(REPO_ROOT, `.${rel}`);
  if (!isInside(REPO_ROOT, abs)) {
    sendText(res, 403, "forbidden");
    return;
  }

  let info;
  try {
    info = await stat(abs);
  } catch {
    sendText(res, 404, "not found");
    return;
  }

  if (info.isDirectory()) {
    if (!pathname.endsWith("/")) {
      res.writeHead(302, { Location: `${pathname}/` });
      res.end();
      return;
    }
    const index = join(abs, "index.html");
    try {
      info = await stat(index);
    } catch {
      sendText(res, 404, "not found");
      return;
    }
    return sendFile(req, res, index, info);
  }

  return sendFile(req, res, abs, info);
}

async function sendFile(req, res, abs, info) {
  let data;
  try {
    data = await readFile(abs);
  } catch {
    sendText(res, 404, "not found");
    return;
  }
  const type = MIME[extname(abs).toLowerCase()] || "application/octet-stream";
  cors(res);
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": data.length,
    // no-store (not just no-cache) so edits to the UI scripts/styles are picked
    // up immediately on refresh, without relying on the client revalidating.
    "Cache-Control": "no-store",
    "Last-Modified": info.mtime.toUTCString(),
  });
  if (req.method === "HEAD") res.end();
  else res.end(data);
}

/* ------------------------------------------------------------------ server */

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === "/live/events") {
      if (req.method === "OPTIONS") {
        cors(res);
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendText(res, 405, "method not allowed");
        return;
      }
      cors(res);
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      res.write("retry: 1000\n\n");
      clients.add(res);
      // Read from disk (not the in-memory cache) so a deleted bundle never
      // replays a stale model to a fresh tab.
      try {
        const manifest = JSON.parse(await readFile(join(LIVE_DIR, "current.json"), "utf-8"));
        res.write(`data: ${JSON.stringify(manifest)}\n\n`);
      } catch {
        // No bundle yet.
      }
      req.on("close", () => clients.delete(res));
      return;
    }

    if (pathname === "/live/render") {
      if (req.method === "OPTIONS") {
        cors(res);
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method !== "POST") {
        sendText(res, 405, "method not allowed; POST JSON {code, scene?, view?, size?}");
        return;
      }
      let payload;
      try {
        payload = JSON.parse((await readBody(req)) || "{}");
      } catch (err) {
        sendJson(res, 400, { ok: false, error: `invalid JSON: ${err.message}` });
        return;
      }
      if (typeof payload?.code !== "string" || !payload.code.trim()) {
        sendJson(res, 400, { ok: false, error: "missing 'code' string" });
        return;
      }
      try {
        const manifest = await enqueue(() => renderCode(payload));
        sendJson(res, 200, { ok: true, manifest });
      } catch (err) {
        sendJson(res, err?.status || 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (pathname.startsWith("/live/")) {
      const name = pathname.slice("/live/".length);
      if (!name || name.includes("/") || name.includes("\\") || name.startsWith(".")) {
        sendText(res, 404, "not found");
        return;
      }
      const abs = join(LIVE_DIR, name);
      try {
        const info = await stat(abs);
        if (!info.isFile()) {
          sendText(res, 404, "not found");
          return;
        }
        await sendFile(req, res, abs, info);
      } catch {
        sendText(res, 404, "not found");
      }
      return;
    }

    if (pathname === "/") {
      res.writeHead(302, { Location: "/viewer/" });
      res.end();
      return;
    }

    await serveStatic(req, res, pathname);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

await mkdir(LIVE_DIR, { recursive: true });
await pollLive();
setInterval(pollLive, 250);

const heartbeat = setInterval(() => {
  for (const res of clients) {
    try {
      res.write(": ping\n\n");
    } catch {
      clients.delete(res);
    }
  }
}, 20000);
heartbeat.unref();

server.listen(PORT, HOST, () => {
  console.log("Sculta live preview");
  console.log(`  page   http://${HOST}:${PORT}/viewer/`);
  console.log(`  sse    http://${HOST}:${PORT}/live/events`);
  console.log(`  render POST http://${HOST}:${PORT}/live/render  {"code":"..."}`);
  console.log(`  live   ${LIVE_DIR}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const res of clients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  });
}
