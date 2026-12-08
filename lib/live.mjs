/**
 * Node-only live-preview publisher shared by `sculta-mcp` and `viewer/live-server.mjs`.
 *
 * Writes a self-contained bundle into a "live" directory:
 *
 *   current.glb   scene (or last part) as glTF 2.0
 *   current.png   built-in software-renderer preview
 *   current.svg   dimensioned blueprint
 *   current.step/stl/3mf/obj  download formats for the same model
 *   current.json  manifest written **last**, so a watcher never sees a half bundle
 *
 * The browser viewer polls / subscribes to `current.json` and reloads the assets
 * whenever `rev` changes. `rev` is the engine's sync revision, so stale renders
 * are naturally deduplicated.
 */

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const DEFAULT_VIEW = "iso";
const DEFAULT_SIZE = 900;

/** Write a file via a sibling temp file + rename so readers only see complete data. */
export async function writeFileAtomic(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now().toString(36)}`;
  await writeFile(tmp, data);
  try {
    await rename(tmp, path);
  } catch {
    // Some Windows filesystems refuse to replace an existing target via rename.
    await writeFile(path, data);
  }
}

function compactParts(parts) {
  const out = {};
  for (const [name, part] of Object.entries(parts || {})) {
    out[name] = {
      volume: part.volume,
      tris: part.tris,
      watertight: part.watertight,
      non_manifold_edges: part.non_manifold_edges,
      boundary_edges: part.boundary_edges,
      components: part.components,
    };
  }
  return out;
}

/**
 * Publish the current session to `liveDir`.
 *
 * @param {object} session  an open ScultaSession
 * @param {string} liveDir  destination directory (created if missing)
 * @param {object} [opts]
 * @param {"iso"|"quad"|"front"|"back"|"left"|"right"|"top"} [opts.view]
 * @param {number} [opts.size]           preview size in px (default 900)
 * @param {boolean} [opts.scene]         force scene export; default: on for >1 part
 * @param {string} [opts.text]           observation text for the log panel
 * @param {number} [opts.elapsed_ms]     eval time for the status line
 * @param {object} [opts.lint]           lint summary `{clean,text,findings}`
 * @param {string} [opts.source]         "mcp" | "bridge" | ...
 * @returns {Promise<object|null>} manifest, or null when the scene has no parts
 */
export async function publishLive(session, liveDir, opts = {}) {
  if (!liveDir) return null;

  const view = typeof opts.view === "string" && opts.view.trim() ? opts.view.trim() : DEFAULT_VIEW;
  const size = Number.isInteger(opts.size) && opts.size > 0 ? opts.size : DEFAULT_SIZE;

  const inspect = session.inspect();
  const parts = inspect.parts || {};
  const count = Object.keys(parts).length;
  if (count === 0) return null;

  const scene = typeof opts.scene === "boolean" ? opts.scene : count > 1;

  const glb = scene ? session.exportSceneBytes("glb") : session.exportBytes("glb");
  const png = session.exportViewPngBytes({ size, view, scene });

  let svg;
  try {
    svg = session.exportSceneSvg();
  } catch {
    svg = new TextDecoder().decode(session.exportBytes("svg"));
  }

  await writeFileAtomic(join(liveDir, "current.glb"), glb);
  await writeFileAtomic(join(liveDir, "current.png"), png);
  await writeFileAtomic(join(liveDir, "current.svg"), svg);

  // The viewer exports whatever is on screen, so the live bundle carries every
  // download format too. Formats that cannot represent this scene are removed
  // so a previous model's file can never be downloaded by mistake.
  const formats = { glb: glb.length, png: png.length, svg: svg.length };
  for (const fmt of ["step", "stl", "3mf", "obj"]) {
    const file = join(liveDir, `current.${fmt}`);
    try {
      const bytes = scene ? session.exportSceneBytes(fmt) : session.exportBytes(fmt);
      await writeFileAtomic(file, bytes);
      formats[fmt] = bytes.length;
    } catch {
      await rm(file, { force: true }).catch(() => {});
    }
  }

  let rev = 0;
  try {
    rev = Number(session.syncStatus().rev) || 0;
  } catch {
    // Non-fatal: the manifest still refreshes via `ts`.
  }

  // `rev` is per-session (a fresh build restarts at r1), so keep a monotonic
  // sequence in the manifest for cross-build deduplication and display.
  let seq = 0;
  try {
    const prev = JSON.parse(await readFile(join(liveDir, "current.json"), "utf-8"));
    seq = Number(prev.seq) || 0;
  } catch {
    // First publish into this directory.
  }
  seq += 1;

  const manifest = {
    seq,
    rev,
    ts: Date.now(),
    ok: true,
    scene,
    view,
    size,
    count,
    elapsed_ms: Number(opts.elapsed_ms) || 0,
    parts: compactParts(parts),
    formats,
    text: typeof opts.text === "string" ? opts.text : inspect.text || "",
    warnings: Array.isArray(inspect.warnings) ? inspect.warnings : [],
    lint: opts.lint ?? null,
    source: opts.source || "sculta",
  };

  // Manifest last: its appearance is the "bundle is ready" signal.
  await writeFileAtomic(join(liveDir, "current.json"), JSON.stringify(manifest));
  return manifest;
}
