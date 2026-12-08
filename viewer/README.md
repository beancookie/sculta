# Sculta Web UI

A local, zero-backend workbench for Sculta: edit `Sculta-Pipe` on the left, inspect the
model on the right. Everything runs in the browser — the same `lib/edge.mjs` +
`wasm/sculta.wasm` pair that ships with the npm package, plus the built-in software
renderer and SVG blueprint exporter.

```
┌───────────────────────────┬──────────────────────────────────────────────┐
│                           │ 3D │ Preview │ Blueprint        view: iso ▾ │
│                           │                                              │
│  units("mm")              │        (orbit, zoom, pan)                    │
│  bracket = box(60,40,6)   │                                              │
│    | cut(cyl(6,12), ...)  │                                              │
│    | bevel("vertical",3)  │                                              │
│                           │                                              │
│ Export: GLB STEP STL 3MF  │ parts 1 · tris 592 · vol 10199.8 · watertight│
│         OBJ PNG SVG       │ Observation: OK [7.9ms] ...                  │
└───────────────────────────┴──────────────────────────────────────────────┘
```

## Run it

### Option A — live bridge (recommended)

```bash
node viewer/live-server.mjs                 # http://127.0.0.1:8123/viewer/
node viewer/live-server.mjs --port 8080     # any port
node viewer/live-server.mjs --host 0.0.0.0  # expose on the LAN
```

The zero-dependency Node server serves the same static files **and** adds the live
preview API:

| Route | Purpose |
|---|---|
| `GET /live/events` | Server-Sent Events stream of the current manifest |
| `GET /live/current.{glb,png,svg,step,stl,3mf,obj,json}` | latest published bundle |
| `POST /live/render` | `{ code, scene?, view?, size?, strict? }` → eval, publish, push |

### Option B — plain static server

Any static file server works while the repository root is the document root:

```bash
python -m http.server 8080        # or: npx -y http-server -p 8080
```

Open <http://localhost:8080/viewer/>. Nothing renders on load: the stage shows
**No model loaded yet** until you press **Build** (or Ctrl+Enter); without an SSE
endpoint the live indicator stays off. `.wasm` must be served as
`application/wasm` (or any binary type) — `lib/edge.mjs` falls back to
`WebAssembly.instantiate(ArrayBuffer)` when streaming compilation is unavailable.
`file://` does not work because WebAssembly fetch is blocked.

## Features

- **Live build** — `Ctrl+Enter` (or the Build button) evaluates the script with
  `strict: true`; a failed watertightness/invariant check rolls back and is reported
  in the observation panel instead of silently producing broken geometry.
- **3D viewport** — three.js + `OrbitControls` on the exported `.glb` scene:
  drag to orbit, wheel to zoom, right-drag to pan, double-click to re-frame.
- **Preview** — Sculta's zero-GPU software renderer, any of
  `iso · quad · front · back · left · right · top`.
- **Blueprint** — the 1200×900 dimensioned SVG engineering drawing.
- **Chips** — part count, triangle count, volume, watertightness, and any non-manifold
  or open boundary warnings pulled from the observation JSON.
- **Export** — download `.glb`, `.step`, `.stl`, `.3mf`, `.obj`, `.png`, `.svg`; every
  named part is included (scene export). While a live bundle is shown, the same buttons
  download that bundle instead of the editor script.
- **Persistence** — the last script/view choice is kept in `localStorage`, and
  `?code=<url-encoded script>`, `?tab=png&view=quad` deep links share an exact setup.
  (The six starter presets remain reachable via `?example=N`.) An explicit
  `?code=` / `?example=` link renders on load; a plain startup stays empty until Build.
- **Language** — the top-bar **EN / 中文** switch localizes every label, tooltip, status
  line, chip, and view name without rebuilding the model. The choice is remembered;
  `?lang=zh` or `?lang=en` picks one for a single tab.
- **Drag & drop** — drop a `.sculta` file onto the editor to load it.
- **Live sync** — when served by `live-server.mjs`, published models auto-render: the
  page watches models published by `sculta-mcp`, `POST /live/render`, or any producer
  writing the live bundle, and a green dot in the top bar shows the bridge is connected.
  The editor text is never overwritten, and loading is live-first: a
  published bundle owns the viewport immediately (the 3D pane shows its PNG while
  three.js loads), while with no bundle the stage shows **No model loaded yet** until
  Build. A refresh never flashes an editor model.

## Live preview from agents (SSE)

`live-server.mjs` watches `viewer/live/current.json` and pushes every change to open
tabs. The manifest is written **after** every asset (GLB/PNG/SVG and the STEP/STL/3MF/OBJ
downloads), so the page never loads a half-written bundle. Updates are deduplicated by a
monotonic `seq`.

A refresh is live-first: the page fetches `current.json` before evaluating anything, and
when a bundle exists it renders that model instead of building the editor script. The
editor text is still restored, but only runs when you press **Build**. Until three.js has
parsed the GLB, the 3D pane shows the published PNG (`live preview`), so there is no blank
frame or flash of an editor model. With no bundle — or on a static server / `?live=0` —
the stage shows **No model loaded yet**; press **Build** to run the editor script.

While the live model is shown, the export bar downloads the files from the live bundle,
so what you see is what you export. Pressing **Build** takes the page back to the editor
script and pauses live; the **view** select only re-aims the 3D camera, so the published
model stays on screen. Reload the page to resume the published preview.

### MCP server

Point `sculta-mcp` at the live directory (absolute, or relative to the repository
root). Every successful `eval`/`export` then mirrors the scene and appends
`live #N -> <dir>` to the tool output:

```jsonc
// ~/.config/opencode/opencode.json (or any MCP client config)
{
  "mcp": {
    "servers": {
      "sculta": {
        "type": "local",
        "command": ["sculta-mcp"],
        "environment": { "SCULTA_LIVE_DIR": "viewer/live" }
      }
    }
  }
}
```

The same switch works on the CLI: `sculta-mcp --live viewer/live`.

**WorkBuddy:** custom connectors are MCP stdio servers declared in `~/.workbuddy/mcp.json`.
Run `node bin/sculta-mcp.mjs --live viewer/live` (with `SCULTA_LIVE_DIR` set) and trust the
connector once from **Custom connectors → Trust**; published models then appear here
automatically. See the [WorkBuddy custom connector guide](../docs/how-to/workbuddy-custom-connector.md).

### HTTP

```bash
curl -s http://127.0.0.1:8123/live/render \
  -H 'content-type: application/json' \
  -d '{"code":"units(\"mm\")\npart = box(40,30,4, z0=0)","scene":true,"view":"iso"}'
```

`POST /live/render` evaluates with `strict: true` by default, runs the craftsmanship
lint, writes the bundle, and returns the manifest. A syntax error returns `422`; the
previous model stays on screen.

> The bridge binds `127.0.0.1` by default and `POST /live/render` executes arbitrary
> `Sculta-Pipe` scripts. Only use `--host 0.0.0.0` on a network you trust.

## Offline / air-gapped use

The **3D** tab loads three.js from unpkg via the import map in `index.html`. The
**Preview** and **Blueprint** tabs never touch the network. To run fully offline,
vendor three.js and rewrite the import map:

```bash
npm pack three@0.170.0 && tar -xzf three-0.170.0.tgz package/build package/examples/jsm
```

```jsonc
// index.html
{"imports": {
  "three": "./vendor/three/build/three.module.js",
  "three/addons/": "./vendor/three/examples/jsm/"
}}
```

If the CDN is unreachable the viewer stays usable and shows a note in the 3D tab.

## Notes

- Scripts set their own unit with `units("mm")` / `units("in")`; the default is metres.
- Exports include every named part (`sculta.glb` with one node per part); a single-part
  scene simply produces one node.
- The WASM engine is cached per page load; each build creates a fresh transactional
  session, so stale state from an earlier edit can never leak into the next one.
- The live bundle (`viewer/live/current.*`) is generated and git-ignored. `?live=0`
  skips the bridge for one tab; there is no live toggle, so a reload reconnects
  automatically.
- If `EventSource` is unavailable the page falls back to 1 Hz polling of
  `current.json`. Both paths dedupe on the manifest's `seq`.
