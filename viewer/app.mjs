/**
 * Sculta Web UI — a local, zero-backend modeling workbench.
 *
 * Left: Sculta-Pipe source. Right: three.js viewport (interactive), the built-in
 * software renderer (offline PNG preview), and the SVG blueprint exporter.
 * The engine is the same `lib/edge.mjs` + `wasm/sculta.wasm` pair that ships in
 * the npm package, evaluated in-browser.
 */

import { loadSculta } from "../lib/edge.mjs";

const WASM_URL = new URL("../wasm/sculta.wasm", import.meta.url);
const STORAGE_KEY = "sculta.viewer.state";
const LIVE_KEY = "sculta.viewer.live";
const SPLIT_KEY = "sculta.viewer.split";
const SPLIT_V_KEY = "sculta.viewer.split-v";
const LANG_KEY = "sculta.viewer.lang";
const LANGS = ["en", "zh"];
const PREVIEW_SIZE = 900;

const $ = (id) => document.getElementById(id);

const EXAMPLES = [
  {
    name: "Bracket · mm",
    code: `units("mm")
bracket = box(60, 40, 6, z0=0)
  | cut(cyl(6, 12), at=[(-20,-10,0), (20,-10,0), (20,10,0), (-20,10,0)])
  | cut(box(20, 12, 12, z0=-1), at=[(0, 0, 0)])
  | bevel("vertical", 3, 2)
  | mat("alu", color=(0.72, 0.75, 0.78), metallic=0.85, roughness=0.30)
`,
  },
  {
    name: "Flange · m",
    code: `flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
`,
  },
  {
    name: "Enclosure · m",
    code: `enc = box(2.4, 1.6, 1.0, z0=0)
  | bevel("vertical", 0.15, 3)
  | shell(0.15, open_top=true)
  | mat("teal", color=(0.10, 0.45, 0.45), metallic=0.4, roughness=0.35)
`,
  },
  {
    name: "Mug · m",
    code: `mug = cyl(0.6, 1.4, z0=0)
  | shell(0.1, open_top=true)
  | add(arc_tube(center=(0.55, 0, 0.75), rx=0.3, rz=0.35, start=-90, end=90, r=0.12))
  | mat("clay", color=(0.72, 0.36, 0.22), metallic=0.05, roughness=0.85)
`,
  },
  {
    name: "Hex bolt · m",
    code: `bolt = cyl(0.75, 0.35, segs=6, z0=0)
  | bevel("top_rim", 0.06)
  | add(thread(0.38, 0.48, 0.22, 6) | move(0, 0, 0.30))
  | mat("titanium", color=(0.62, 0.64, 0.68), metallic=0.95, roughness=0.25)
`,
  },
  {
    name: "Gear train · mm (scene)",
    code: `units("mm")
base = box(120, 80, 6, z0=0)
  | mat("base", color=(0.35, 0.37, 0.40), metallic=0.6, roughness=0.5)
  | bevel("vertical", 4, 2)
g1 = gear(24, m=2, h=8, bore=6)
  | mat("steel", color=(0.62, 0.68, 0.76), metallic=0.95, roughness=0.22)
  | move(0, 0, 10)
g2 = gear(16, m=2, h=8, bore=5)
  | mat("brass", color=(0.86, 0.70, 0.34), metallic=0.85, roughness=0.30)
  | rot(0, 0, 180/16) | move(40, 0, 10)
sh1 = cyl(2.8, 20, z0=6)
  | mat("shaft", color=(0.75, 0.75, 0.78), metallic=1.0, roughness=0.15)
sh2 = cyl(2.3, 20, z0=6)
  | mat("shaft", color=(0.75, 0.75, 0.78), metallic=1.0, roughness=0.15)
  | move(40, 0, 0)
`,
  },
];

const state = {
  engine: null,
  enginePromise: null,
  session: null,
  busy: false,
  hasModel: false,
  three: null,
  threeError: null,
  pngUrl: null,
  svgUrl: null,
  skipPersistOnce: false,
  lang: "en",
  status: null,
  lastChips: undefined,
  lastThreeError: null,
  lastSvgError: null,
  live: {
    enabled: false,
    source: null,
    poll: null,
    seq: null,
    ts: null,
    errors: 0,
    generation: 0,
    pausedByBuild: false,
    warned3d: false,
    pngUrl: null,
    svgUrl: null,
  },
};

/** Serializes live updates so two SSE messages can never race on the viewport. */
let liveChain = Promise.resolve();

/* ---------------------------------------------------------------- i18n */

const I18N = {
  en: {
    "app.title": "Sculta Web UI",
    "brand.tag": "web ui",
    "lang.aria": "Language",
    "toggle.scene": "scene",
    "toggle.sceneTitle": "Export/render every named part instead of only the last one",
    "toggle.live": "live",
    "toggle.liveTitle": "Auto-render published models; exports follow the live bundle while it is shown",
    "build": "Build <kbd>Ctrl+Enter</kbd>",
    "buildTitle": "Build the editor script (pauses live)",
    "export": "Export",
    "editor.aria": "Sculta-Pipe source",
    "tab.preview": "Preview",
    "tab.blueprint": "Blueprint",
    "view.aria": "Preview camera view",
    "view.iso": "iso",
    "view.quad": "quad",
    "view.front": "front",
    "view.back": "back",
    "view.right": "right",
    "view.left": "left",
    "view.top": "top",
    "empty.title": "No model loaded yet",
    "empty.body":
      "Press <kbd>Build</kbd> (Ctrl+Enter) to run the editor script, or let an agent publish a live model.",
    "log.title": "Observation",
    "log.ok": "OK",
    "log.live": (p) => `live #${p.seq}`,
    "log.serveHint": (p) =>
      `${p.msg}\n\nServe this folder over HTTP (file:// blocks WASM), e.g.:\n` +
      `  python -m http.server 8080\n  -> http://localhost:8080/viewer/`,
    "splitter.title": "Drag to resize",
    "preview.alt": "Rendered preview",
    "blueprint.alt": "Engineering blueprint",
    "live.placeholderAlt": "Published live model",
    "live.previewTag": "live preview",
    "status.startupFailed": (p) => `startup failed: ${p.msg}`,
    "status.loading": "loading…",
    "status.waitingLive": "live · waiting for a published model",
    "status.noModel": "no model · press Build",
    "status.liveOffline": "live bridge offline — run: node viewer/live-server.mjs",
    "status.building": "building…",
    "status.loadingEngine": "loading engine…",
    "status.engineFailed": "engine failed to load",
    "status.buildFailed": "build failed",
    "status.buildFailedPaused": "build failed · live paused",
    "status.ready": (p) =>
      `ready · ${p.ms} ms · ${p.count} part${p.count === 1 ? "" : "s"}${p.paused ? " · live paused" : ""}`,
    "status.connectingLive": "connecting live…",
    "status.live": (p) =>
      `live #${p.seq}${p.ms ? ` · ${p.ms} ms` : ""} · ${p.count} part${p.count === 1 ? "" : "s"}`,
    "chips.parts": "parts",
    "chips.tris": "tris",
    "chips.vol": "vol",
    "chips.watertight": "watertight",
    "chips.notWatertight": "NOT watertight",
    "chips.nonManifold": "non-manifold",
    "chips.openEdges": "open edges",
    "download.failed": (p) => `Export .${p.fmt} failed: ${p.msg}`,
    "download.liveFailed": (p) => `Export live .${p.fmt} failed: ${p.msg}`,
    "three.unavailable": "Interactive viewport unavailable.",
    "three.hint": "The Preview tab uses Sculta's built-in software renderer and needs no CDN.",
    "svg.unavailable": "Blueprint unavailable.",
  },
  zh: {
    "app.title": "Sculta 网页工作台",
    "brand.tag": "网页版",
    "lang.aria": "语言",
    "toggle.scene": "场景",
    "toggle.sceneTitle": "导出/渲染所有命名部件，而不是只处理最后一个",
    "toggle.live": "实时",
    "toggle.liveTitle": "自动显示已发布的模型；显示实时模型时导出跟随该实时模型",
    "build": "构建 <kbd>Ctrl+Enter</kbd>",
    "buildTitle": "运行编辑器脚本（会暂停实时）",
    "export": "导出",
    "editor.aria": "Sculta-Pipe 源码",
    "tab.preview": "预览",
    "tab.blueprint": "图纸",
    "view.aria": "预览视角",
    "view.iso": "等轴测",
    "view.quad": "四视图",
    "view.front": "正视图",
    "view.back": "后视图",
    "view.right": "右视图",
    "view.left": "左视图",
    "view.top": "俯视图",
    "empty.title": "还没有加载模型",
    "empty.body":
      "按 <kbd>构建</kbd>（Ctrl+Enter）运行编辑器脚本，或让 agent 发布实时模型。",
    "log.title": "观测",
    "log.ok": "完成",
    "log.live": (p) => `实时 #${p.seq}`,
    "log.serveHint": (p) =>
      `${p.msg}\n\n请通过 HTTP 打开此目录（file:// 会阻止 WASM），例如：\n` +
      `  python -m http.server 8080\n  -> http://localhost:8080/viewer/`,
    "splitter.title": "拖动调整大小",
    "preview.alt": "渲染预览",
    "blueprint.alt": "工程图纸",
    "live.placeholderAlt": "已发布的实时模型",
    "live.previewTag": "实时预览",
    "status.startupFailed": (p) => `启动失败：${p.msg}`,
    "status.loading": "加载中…",
    "status.waitingLive": "实时 · 等待发布模型",
    "status.noModel": "暂无模型 · 按构建",
    "status.liveOffline": "实时桥接离线 — 请运行：node viewer/live-server.mjs",
    "status.building": "构建中…",
    "status.loadingEngine": "加载引擎…",
    "status.engineFailed": "引擎加载失败",
    "status.buildFailed": "构建失败",
    "status.buildFailedPaused": "构建失败 · 实时已暂停",
    "status.ready": (p) => `完成 · ${p.ms} ms · ${p.count} 个部件${p.paused ? " · 实时已暂停" : ""}`,
    "status.connectingLive": "连接实时…",
    "status.live": (p) =>
      `实时 #${p.seq}${p.ms ? ` · ${p.ms} ms` : ""} · ${p.count} 个部件`,
    "chips.parts": "部件",
    "chips.tris": "三角面",
    "chips.vol": "体积",
    "chips.watertight": "水密",
    "chips.notWatertight": "非水密",
    "chips.nonManifold": "非流形",
    "chips.openEdges": "开放边",
    "download.failed": (p) => `导出 .${p.fmt} 失败：${p.msg}`,
    "download.liveFailed": (p) => `导出实时 .${p.fmt} 失败：${p.msg}`,
    "three.unavailable": "交互式 3D 视口不可用。",
    "three.hint": "“预览”标签页使用 Sculta 内置的软件渲染器，无需 CDN。",
    "svg.unavailable": "图纸不可用。",
  },
};

/** Look up a localized string; entries may be functions for interpolation. */
function t(key, params) {
  const table = I18N[state.lang] || I18N.en;
  const entry = table[key] ?? I18N.en[key];
  return typeof entry === "function" ? entry(params || {}) : String(entry ?? key);
}

function initLanguage() {
  let saved = null;
  try {
    saved = localStorage.getItem(LANG_KEY);
  } catch {
    /* private mode */
  }
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("lang");
  const browser = (navigator.language || "").toLowerCase();
  const initial = LANGS.includes(fromUrl)
    ? fromUrl
    : LANGS.includes(saved)
      ? saved
      : browser.startsWith("zh")
        ? "zh"
        : "en";
  setLanguage(initial, { persist: false });
}

/**
 * Switch every localized surface — static labels, tooltips, status line, chips,
 * and any pane message — without reloading or rebuilding the model.
 */
function setLanguage(lang, { persist = true } = {}) {
  state.lang = LANGS.includes(lang) ? lang : "en";
  document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
  document.title = t("app.title");

  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-html]")) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of document.querySelectorAll("[data-i18n-title]")) {
    el.title = t(el.dataset.i18nTitle);
  }
  for (const el of document.querySelectorAll("[data-i18n-aria-label]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  }
  for (const el of document.querySelectorAll("[data-i18n-alt]")) {
    el.alt = t(el.dataset.i18nAlt);
  }

  for (const btn of document.querySelectorAll("[data-lang]")) {
    const on = btn.dataset.lang === state.lang;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  if (persist) {
    try {
      localStorage.setItem(LANG_KEY, state.lang);
    } catch {
      /* private mode */
    }
  }

  // Dynamic regions keep their own copy of the current text; repaint them so the
  // whole workbench switches language, not just the static labels.
  if (state.status) renderStatus();
  if (state.lastChips !== undefined) renderChips(state.lastChips);
  if (state.lastThreeError) show3dMessage(state.lastThreeError);
  if (state.lastSvgError) showSvgMessage(state.lastSvgError);

  const tag = document.querySelector(".live-placeholder-tag");
  if (tag) tag.textContent = t("live.previewTag");
  const placeholder = document.querySelector(".live-placeholder img");
  if (placeholder) placeholder.alt = t("live.placeholderAlt");
}

/* ---------------------------------------------------------------- bootstrap */

start().catch((err) => {
  setStatus("status.startupFailed", "err", { msg: msg(err) });
  writeLog(msg(err), true);
});

async function start() {
  initLanguage();
  bindEvents();
  restoreState();
  initSplitter();
  setExportsEnabled(false);
  setStatus("status.loading", "busy");

  const params = new URLSearchParams(window.location.search);
  const tab = params.get("tab");
  if (tab && ["3d", "png", "svg"].includes(tab)) selectTab(tab);

  // Probe the bridge before doing anything expensive. When a live bundle
  // exists it owns the viewport, so the editor script is never evaluated on
  // load — a refresh shows the published model, not a flash of the editor's.
  const live = await initLive();
  // Warm the engine in the background so the first manual Build is instant.
  ensureEngine().catch(() => {});

  if (live.model) return;

  // A shared deep link is an explicit request to render that script; plain
  // startup stays empty until Build (or a live publish) so no default scene
  // ever appears on its own.
  if (params.has("code") || params.has("example")) {
    await build();
    return;
  }

  showEmptyState();
  if (live.on) setStatus("status.waitingLive", "busy");
  else setStatus("status.noModel", "idle");
}

function restoreState() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
  } catch {
    saved = null;
  }
  const params = new URLSearchParams(window.location.search);
  const paramExample = params.has("example") ? Number(params.get("example")) : null;
  const hasSaved = saved && typeof saved.code === "string" && saved.code.trim();

  $("code").value = hasSaved ? saved.code : EXAMPLES[0].code;
  if (saved && typeof saved.scene === "boolean") $("scene").checked = saved.scene;
  if (saved && typeof saved.view === "string") {
    const view = $("view");
    if ([...view.options].some((o) => o.value === saved.view)) view.value = saved.view;
  }

  // Deep link: ?example=5 loads that preset (and sets units/scene expectations).
  if (Number.isInteger(paramExample) && EXAMPLES[paramExample]) {
    $("code").value = EXAMPLES[paramExample].code;
  }
  if (params.get("scene") === "0") $("scene").checked = false;

  // ?code=<url-encoded script> shares an exact snippet; it wins over presets.
  const paramCode = params.get("code");
  if (paramCode && paramCode.trim()) $("code").value = paramCode;

  const paramView = params.get("view");
  if (paramView && [...$("view").options].some((o) => o.value === paramView)) {
    $("view").value = paramView;
  }

  // A shared deep link should not overwrite the script this browser already saved.
  if (paramCode || Number.isInteger(paramExample)) state.skipPersistOnce = true;
}

/* ---------------------------------------------------------------- wiring */

function initSplitter() {
  const splitter = $("splitter");
  const workspace = document.querySelector(".workspace");
  const splitterH = $("splitterH");
  const viewerPanel = document.querySelector(".viewer-panel");
  const narrow = window.matchMedia("(max-width: 860px)");

  // --- Splitter between editor and viewer. In wide layout it drags left/right
  //     (--split, editor width); in narrow stacked layout it drags up/down
  //     (--split-narrow, editor height). ---
  if (splitter && workspace) {
    const clampW = (px) => Math.max(240, Math.min(px, window.innerWidth - 360));
    const clampH = (px) => Math.max(140, Math.min(px, window.innerHeight - 280));

    // Restore whichever saved value matches the current orientation.
    let saved = null;
    try {
      saved = Number(localStorage.getItem(SPLIT_KEY));
    } catch {
      /* private mode */
    }
    if (Number.isFinite(saved) && saved > 0) {
      if (narrow.matches) workspace.style.setProperty("--split-narrow", `${clampH(saved)}px`);
      else workspace.style.setProperty("--split", `${clampW(saved)}px`);
    }

    splitter.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      splitter.setPointerCapture?.(ev.pointerId);
      const isNarrow = narrow.matches;
      document.body.classList.add(isNarrow ? "resizing-v" : "resizing");
      splitter.classList.add("dragging");

      const onMove = (e) => {
        if (narrow.matches) {
          // Vertical: editor height = pointer distance from the top of the grid.
          const rect = workspace.getBoundingClientRect();
          const h = clampH(e.clientY - rect.top);
          workspace.style.setProperty("--split-narrow", `${h}px`);
        } else {
          const rect = workspace.getBoundingClientRect();
          const x = clampW(e.clientX - rect.left);
          workspace.style.setProperty("--split", `${x}px`);
        }
      };
      const onUp = () => {
        document.body.classList.remove("resizing", "resizing-v");
        splitter.classList.remove("dragging");
        splitter.removeEventListener("pointermove", onMove);
        splitter.removeEventListener("pointerup", onUp);
        splitter.removeEventListener("pointercancel", onUp);
        try {
          if (narrow.matches) {
            const px = Number.parseFloat(getComputedStyle(workspace).getPropertyValue("--split-narrow"));
            if (Number.isFinite(px)) localStorage.setItem(SPLIT_KEY, String(Math.round(px)));
          } else {
            const px = Number.parseFloat(getComputedStyle(workspace).getPropertyValue("--split"));
            if (Number.isFinite(px)) localStorage.setItem(SPLIT_KEY, String(Math.round(px)));
          }
        } catch {
          /* private mode */
        }
      };

      splitter.addEventListener("pointermove", onMove);
      splitter.addEventListener("pointerup", onUp);
      splitter.addEventListener("pointercancel", onUp);
    });
  }

  // --- Vertical (up/down) split: viewport vs Observation log ---
  if (splitterH && viewerPanel) {
    const clampV = (px) => Math.max(60, Math.min(px, viewerPanel.clientHeight - 120));
    let savedV = null;
    try {
      savedV = Number(localStorage.getItem(SPLIT_V_KEY));
    } catch {
      /* private mode */
    }
    if (Number.isFinite(savedV) && savedV > 0) {
      viewerPanel.style.setProperty("--split-v", `${clampV(savedV)}px`);
    }

    splitterH.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      splitterH.setPointerCapture?.(ev.pointerId);
      document.body.classList.add("resizing-v");
      splitterH.classList.add("dragging");

      const onMove = (e) => {
        const rect = viewerPanel.getBoundingClientRect();
        // Dragging up (smaller clientY) grows the log; height = bottom of panel − pointer.
        const h = clampV(rect.bottom - e.clientY);
        viewerPanel.style.setProperty("--split-v", `${h}px`);
      };
      const onUp = () => {
        document.body.classList.remove("resizing-v");
        splitterH.classList.remove("dragging");
        splitterH.removeEventListener("pointermove", onMove);
        splitterH.removeEventListener("pointerup", onUp);
        splitterH.removeEventListener("pointercancel", onUp);
        try {
          const px = Number.parseFloat(getComputedStyle(viewerPanel).getPropertyValue("--split-v"));
          if (Number.isFinite(px)) localStorage.setItem(SPLIT_V_KEY, String(Math.round(px)));
        } catch {
          /* private mode */
        }
      };

      splitterH.addEventListener("pointermove", onMove);
      splitterH.addEventListener("pointerup", onUp);
      splitterH.addEventListener("pointercancel", onUp);
    });
  }
}

function bindEvents() {
  for (const btn of document.querySelectorAll("[data-lang]")) {
    btn.addEventListener("click", () => setLanguage(btn.dataset.lang));
  }
  $("build").addEventListener("click", () => buildEditor());
  $("scene").addEventListener("change", () => {
    persist();
    buildEditor();
  });
  $("view").addEventListener("change", () => {
    persist();
    // A live bundle keeps its published PNG/SVG; the select only re-aims the 3D
    // camera, so the published model stays on screen instead of the editor
    // taking over (which is what pressing Build does).
    if (state.live.enabled) {
      aimLiveCamera($("view").value);
      return;
    }
    if (state.session) {
      try {
        refreshPng();
      } catch (err) {
        writeLog(msg(err), true);
      }
    }
  });

  $("live")?.addEventListener("change", async () => {
    const wanted = $("live").checked;
    try {
      localStorage.setItem(LIVE_KEY, wanted ? "1" : "0");
    } catch {
      /* private mode */
    }
    if (!wanted) {
      stopLive();
      return;
    }
    const ok = await probeLive();
    if (!ok) {
      $("live").checked = false;
      setLiveDot("off");
      setStatus("status.liveOffline", "err");
      return;
    }
    setLiveEnabled(true);
  });

  for (const btn of document.querySelectorAll("[data-fmt]")) {
    btn.addEventListener("click", () => download(btn.dataset.fmt));
  }
  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => selectTab(tab.dataset.tab));
  }
  for (const id of ["pngPreview", "svgPreview"]) {
    $(id).addEventListener("click", () => {
      const src = $(id).src;
      if (src && src.startsWith("blob:")) window.open(src, "_blank", "noopener");
    });
  }

  const code = $("code");
  code.addEventListener("input", persist);
  code.addEventListener("keydown", (ev) => {
    if (ev.key === "Tab") {
      ev.preventDefault();
      const { selectionStart: start, selectionEnd: end, value } = code;
      code.setRangeText("  ", start, end, "end");
      persist();
    }
  });

  window.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      buildEditor();
    }
  });

  code.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    code.classList.add("drag");
  });
  code.addEventListener("dragleave", () => code.classList.remove("drag"));
  code.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    code.classList.remove("drag");
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    code.value = await file.text();
    persist();
    buildEditor();
  });
}

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        code: $("code").value,
        scene: $("scene").checked,
        view: $("view").value,
      }),
    );
  } catch {
    /* private mode — persistence is optional */
  }
}

/* ---------------------------------------------------------------- build */

/**
 * A manual build takes the viewport back from the live monitor. Once live is
 * paused, the editor and the export bar are authoritative again.
 */
function buildEditor() {
  if (state.busy) return;
  const wasLive = state.live.enabled;
  if (wasLive) stopLive();
  state.live.pausedByBuild = wasLive;
  return build();
}

/** Load the WASM engine once, on demand (live-first boot skips it entirely). */
function ensureEngine() {
  if (state.engine) return Promise.resolve(state.engine);
  if (!state.enginePromise) {
    state.enginePromise = loadSculta(fetch(WASM_URL))
      .then((engine) => {
        state.engine = engine;
        return engine;
      })
      .catch((err) => {
        state.enginePromise = null;
        throw err;
      });
  }
  return state.enginePromise;
}

async function build() {
  if (state.busy) return;
  state.busy = true;
  $("build").disabled = true;
  hideEmptyState();
  setStatus(state.engine ? "status.building" : "status.loadingEngine", "busy");
  if (!state.skipPersistOnce) persist();
  state.skipPersistOnce = false;

  try {
    await ensureEngine();
  } catch (err) {
    state.live.pausedByBuild = false;
    state.busy = false;
    $("build").disabled = false;
    setStatus("status.engineFailed", "err");
    if (!state.hasModel) showEmptyState();
    writeLog(t("log.serveHint", { msg: msg(err) }), true);
    return;
  }
  setStatus("status.building", "busy");

  const code = $("code").value;
  const useScene = $("scene").checked;

  dropSession();
  state.session = state.engine.createSession();

  const started = performance.now();
  let obs = null;
  let failure = null;
  try {
    obs = state.session.eval(code, { strict: true });
  } catch (err) {
    failure = err;
  }

  if (!failure && obs && obs.ok === false) {
    failure = new Error(obs.text || "strict invariants failed");
  }

  if (failure) {
    const paused = state.live.pausedByBuild;
    state.live.pausedByBuild = false;
    state.busy = false;
    $("build").disabled = false;
    setStatus(paused ? "status.buildFailedPaused" : "status.buildFailed", "err");
    writeLog(msg(failure), true);
    renderChips(null);
    setExportsEnabled(false);
    if (!state.hasModel) showEmptyState();
    return;
  }

  writeLog(obs.text || t("log.ok"));
  renderChips(obs);
  setExportsEnabled(true);
  state.hasModel = true;

  try {
    await refresh3d(useScene);
  } catch (err) {
    show3dMessage(err);
  }
  try {
    refreshPng();
  } catch (err) {
    writeLog(`${msg(err)}`, true);
  }
  try {
    refreshSvg();
  } catch (err) {
    showSvgMessage(err);
  }

  const count = Object.keys(obs.parts || {}).length;
  const evalMs = Number(obs.elapsed_ms) || performance.now() - started;
  const paused = state.live.pausedByBuild;
  state.live.pausedByBuild = false;
  setStatus("status.ready", "ok", {
    ms: evalMs.toFixed(1),
    count,
    paused,
  });
  state.busy = false;
  $("build").disabled = false;
}

function dropSession() {
  if (state.session) {
    try {
      state.session.free();
    } catch {
      /* already gone */
    }
    state.session = null;
  }
}

function setExportsEnabled(enabled) {
  for (const btn of document.querySelectorAll("[data-fmt]")) {
    btn.disabled = !enabled;
  }
}

/* ---------------------------------------------------------------- chips + log */

function renderChips(obs) {
  state.lastChips = obs;
  const wrap = $("chips");
  wrap.textContent = "";
  if (!obs) return;

  const parts = Object.entries(obs.parts || {});
  let vol = 0;
  let tris = 0;
  let nm = 0;
  let boundary = 0;
  let watertight = true;
  for (const [, part] of parts) {
    vol += Number(part.volume) || 0;
    tris += Number(part.tris) || 0;
    nm += Number(part.non_manifold_edges) || 0;
    boundary += Number(part.boundary_edges) || 0;
    watertight = watertight && part.watertight === true;
  }

  const chips = [
    [t("chips.parts"), String(parts.length)],
    [t("chips.tris"), tris.toLocaleString()],
    [t("chips.vol"), formatNumber(vol)],
    [watertight ? t("chips.watertight") : t("chips.notWatertight"), "", watertight ? "ok" : "bad"],
    ...(nm ? [[`${t("chips.nonManifold")} ${nm}`, "", "bad"]] : []),
    ...(boundary ? [[`${t("chips.openEdges")} ${boundary}`, "", "bad"]] : []),
  ];

  for (const [label, value, tone] of chips) {
    const chip = document.createElement("span");
    chip.className = "chip" + (tone ? ` ${tone}` : "");
    chip.textContent = value ? `${label} ${value}` : label;
    wrap.appendChild(chip);
  }
}

function formatNumber(n) {
  if (!Number.isFinite(n)) return "-";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e6 || abs < 1e-3) return n.toExponential(3);
  return String(Number(n.toFixed(3)));
}

function writeLog(text, isError = false) {
  const log = $("log");
  log.textContent = text || "";
  log.classList.toggle("err", isError);
}

/* ---------------------------------------------------------------- tabs */

function selectTab(name) {
  for (const tab of document.querySelectorAll(".tab")) {
    tab.classList.toggle("on", tab.dataset.tab === name);
  }
  const map = { "3d": "pane3d", png: "panePng", svg: "paneSvg" };
  for (const [key, id] of Object.entries(map)) {
    $(id).classList.toggle("on", key === name);
  }
  if (name === "3d" && state.three) renderOnce(state.three);
}

/* ---------------------------------------------------------------- empty state */

/** Cover the stage until a build or a live publish supplies a model. */
function showEmptyState() {
  const el = $("emptyState");
  if (el) el.hidden = false;
}

function hideEmptyState() {
  const el = $("emptyState");
  if (el) el.hidden = true;
}

/* ---------------------------------------------------------------- preview (PNG) */

function refreshPng() {
  const bytes = state.session.exportViewPngBytes({
    size: PREVIEW_SIZE,
    view: $("view").value,
    scene: $("scene").checked,
  });
  if (!bytes || bytes.length < 8) throw new Error("empty PNG preview");
  if (state.pngUrl) URL.revokeObjectURL(state.pngUrl);
  state.pngUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  $("pngPreview").src = state.pngUrl;
}

/* ---------------------------------------------------------------- blueprint (SVG) */

function refreshSvg() {
  let svg;
  try {
    svg = state.session.exportSceneSvg();
  } catch {
    const bytes = state.session.exportBytes("svg", { part: "", scene: false });
    svg = new TextDecoder().decode(bytes);
  }
  if (!svg || !svg.includes("<svg")) throw new Error("empty SVG blueprint");
  state.lastSvgError = null;
  if (state.svgUrl) URL.revokeObjectURL(state.svgUrl);
  state.svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  $("svgPreview").src = state.svgUrl;
}

/* ---------------------------------------------------------------- live bridge */

async function initLive() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("live") === "0") {
    setLiveEnabled(false);
    return { on: false, model: null };
  }
  let pref = null;
  try {
    pref = localStorage.getItem(LIVE_KEY);
  } catch {
    pref = null;
  }
  if (pref === "0") {
    setLiveEnabled(false);
    return { on: false, model: null };
  }
  if (!(await probeLive())) {
    setLiveEnabled(false);
    return { on: false, model: null };
  }

  // Read the manifest before connecting: when a bundle already exists the
  // caller skips the initial editor build, so refreshing shows the published
  // model immediately instead of the editor's default scene.
  setStatus("status.connectingLive", "busy");
  const model = await fetchLiveManifest();
  setLiveEnabled(true);
  if (model) queueLive(model);
  return { on: true, model };
}

async function fetchLiveManifest() {
  try {
    const res = await fetch("/live/current.json", { cache: "no-store" });
    if (!res.ok) return null;
    const manifest = await res.json();
    if (!manifest || typeof manifest !== "object") return null;
    if (!Number.isFinite(Number(manifest.seq))) return null;
    return manifest;
  } catch {
    return null;
  }
}

async function probeLive() {
  try {
    const res = await fetch("/live/events", { method: "HEAD", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

function setLiveEnabled(on) {
  const box = $("live");
  if (box) box.checked = on;
  if (on) {
    state.live.seq = null;
    state.live.ts = null;
    state.live.pausedByBuild = false;
    setLiveDot("wait");
    connectLive();
  } else {
    stopLive();
  }
}

function connectLive() {
  if (state.live.source || state.live.poll) return;
  state.live.enabled = true;
  state.live.errors = 0;

  if (typeof EventSource !== "function") {
    startLivePolling();
    return;
  }

  const source = new EventSource("/live/events");
  state.live.source = source;

  source.onopen = () => {
    state.live.errors = 0;
    setLiveDot("on");
  };
  source.onmessage = (ev) => {
    let manifest;
    try {
      manifest = JSON.parse(ev.data);
    } catch {
      return;
    }
    setLiveDot("on");
    queueLive(manifest);
  };
  source.onerror = () => {
    state.live.errors += 1;
    setLiveDot("wait");
    // Neither SSE nor the bridge is available — fall back to polling, or stop.
    if (state.live.errors >= 3) {
      try {
        source.close();
      } catch {
        /* already closed */
      }
      state.live.source = null;
      startLivePolling();
    }
  };
}

function stopLive() {
  // Bump the generation so any SSE/poll update already in flight is discarded
  // instead of racing a manual build for the viewport.
  state.live.generation += 1;
  state.live.enabled = false;
  const box = $("live");
  if (box) box.checked = false;
  if (state.live.source) {
    try {
      state.live.source.close();
    } catch {
      /* already closed */
    }
    state.live.source = null;
  }
  stopLivePolling();
  clearLivePlaceholder();
  setLiveDot("off");
}

function startLivePolling() {
  if (state.live.poll || typeof setInterval !== "function") return;
  state.live.enabled = true;
  const tick = async () => {
    try {
      const res = await fetch(`/live/current.json?_=${Date.now()}`, { cache: "no-store" });
      if (res.ok) queueLive(await res.json());
    } catch {
      // The bridge may come back; keep the interval alive.
    }
  };
  state.live.poll = setInterval(tick, 1000);
  tick();
}

function stopLivePolling() {
  if (state.live.poll) {
    clearInterval(state.live.poll);
    state.live.poll = null;
  }
}

function queueLive(manifest) {
  const gen = state.live.generation;
  liveChain = liveChain.then(() => applyLive(manifest, gen)).catch(() => {});
}

async function applyLive(manifest, gen) {
  if (!state.live.enabled || !manifest || gen !== state.live.generation) return;

  const seq = Number(manifest.seq) || 0;
  const ts = Number(manifest.ts) || 0;
  if (state.live.seq === seq && state.live.ts === ts) return;
  state.live.seq = seq;
  state.live.ts = ts;

  const cacheKey = `${seq}-${ts}`;
  const parts = manifest.parts && typeof manifest.parts === "object" ? manifest.parts : {};
  const count = Number(manifest.count) || Object.keys(parts).length;

  // Update everything that does not need three.js first. On a cold start the
  // CDN import can take seconds; chips, log, status, and the flat preview must
  // not wait for it.
  renderChips({ parts });
  writeLog(manifest.text || t("log.live", { seq }));
  // The live bundle can be exported even when the editor script itself is broken.
  setExportsEnabled(true);
  const ms = Number(manifest.elapsed_ms) || 0;
  setStatus("status.live", "live", {
    seq,
    ms: ms ? ms.toFixed(1) : "",
    count,
  });
  state.hasModel = true;
  hideEmptyState();
  const images = [
    loadLiveImage("pngPreview", `/live/current.png?rev=${cacheKey}`, "pngUrl", gen),
    loadLiveImage("svgPreview", `/live/current.svg?rev=${cacheKey}`, "svgUrl", gen),
  ];
  // Live-first boot has no editor model in the viewport yet; show the
  // published PNG until the GLB is parsed instead of an empty/blank pane.
  if (!state.three) showLivePlaceholder(cacheKey);

  let object = null;
  try {
    const t = await ensureThree();
    const res = await fetch(`/live/current.glb?rev=${cacheKey}`, { cache: "no-store" });
    if (res.ok) object = await parseGLB(t, await res.arrayBuffer());
  } catch (err) {
    if (!state.three && !state.live.warned3d) {
      state.live.warned3d = true;
      show3dMessage(err);
      selectTab("png");
    }
  }

  // A manual build may have taken over while the GLB was downloading.
  if (!state.live.enabled || gen !== state.live.generation) {
    await Promise.allSettled(images);
    return;
  }

  if (object && state.three) {
    applyObject(state.three, object);
    // Keep the angle the user picked while live; a new publish must not snap
    // the camera back to the default iso framing.
    applyViewToThree(state.three, $("view").value);
    clearLivePlaceholder();
  }

  await Promise.allSettled(images);
}

/** Published PNG shown in the 3D pane until three.js has the GLB ready. */
function showLivePlaceholder(cacheKey) {
  const pane = $("pane3d");
  let img = pane.querySelector(".live-placeholder img");
  if (!img) {
    const wrap = document.createElement("div");
    wrap.className = "live-placeholder";
    img = document.createElement("img");
    img.alt = t("live.placeholderAlt");
    const tag = document.createElement("span");
    tag.className = "live-placeholder-tag";
    tag.textContent = t("live.previewTag");
    wrap.append(img, tag);
    pane.appendChild(wrap);
  }
  img.src = `/live/current.png?rev=${cacheKey}`;
}

function clearLivePlaceholder() {
  const wrap = $("pane3d")?.querySelector(".live-placeholder");
  if (wrap) wrap.remove();
}

async function loadLiveImage(id, url, key, gen) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const blob = await res.blob();
    if (!state.live.enabled || gen !== state.live.generation) return;
    if (state.live[key]) URL.revokeObjectURL(state.live[key]);
    state.live[key] = URL.createObjectURL(blob);
    $(id).src = state.live[key];
  } catch {
    // The GLB may still have rendered; PNG/SVG are optional.
  }
}

function setLiveDot(mode) {
  const dot = $("liveDot");
  if (dot) dot.dataset.state = mode;
}

/* ---------------------------------------------------------------- 3D viewport */

async function ensureThree() {
  if (state.three) return state.three;
  if (state.threeError) throw state.threeError;

  try {
    const THREE = await import("three");
    const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const { RoomEnvironment } = await import("three/addons/environments/RoomEnvironment.js");

    const host = $("pane3d");
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d1420);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    if ("environmentIntensity" in scene) scene.environmentIntensity = 0.7;

    scene.add(new THREE.HemisphereLight(0xbcd6ff, 0x1a2233, 0.45));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(3, 5, 2.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0008;
    scene.add(key);
    scene.add(key.target);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ opacity: 0.32 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    const grid = new THREE.GridHelper(10, 20, 0x2a3b55, 0x1a2434);
    grid.material.transparent = true;
    grid.material.opacity = 0.6;
    scene.add(grid);

    const root = new THREE.Group();
    scene.add(root);

    const t = {
      THREE,
      renderer,
      scene,
      camera,
      controls,
      grid,
      key,
      ground,
      root,
      loader: new GLTFLoader(),
    };

    const resize = () => {
      const width = host.clientWidth || 1;
      const height = host.clientHeight || 1;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderOnce(t);
    };
    new ResizeObserver(resize).observe(host);
    resize();

    renderer.domElement.addEventListener("dblclick", () => {
      if (!t.lastObject) return;
      frameObject(t, t.lastObject);
      renderOnce(t);
    });

    renderer.setAnimationLoop(() => {
      if (!host.classList.contains("on")) return;
      controls.update();
      renderer.render(scene, camera);
    });

    state.three = t;
    return t;
  } catch (err) {
    state.threeError = err;
    throw err;
  }
}

function renderOnce(t) {
  if (!t) return;
  t.controls.update();
  t.renderer.render(t.scene, t.camera);
}

/**
 * Camera directions for the named views, in glTF Y-up space (Sculta maps
 * `(x,y,z) -> (x,z,-y)`, so the native −Y front faces +Z here).
 */
const VIEW_DIRS = {
  iso: [1, 0.68, 1.25],
  quad: [1, 0.68, 1.25],
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 1, 0],
};

/**
 * Re-aim the 3D camera at a named view without touching the model. Returns
 * false when there is nothing framed yet.
 */
function applyViewToThree(t, name) {
  if (!t || !t.lastObject) return false;
  const box = new t.THREE.Box3().setFromObject(t.lastObject);
  if (box.isEmpty()) return false;

  const size = box.getSize(new t.THREE.Vector3());
  const center = box.getCenter(new t.THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1e-4);
  const dir = new t.THREE.Vector3(...(VIEW_DIRS[name] || VIEW_DIRS.iso)).normalize();

  // A top-down view is degenerate with the default up vector.
  t.camera.up.set(0, name === "top" ? 0 : 1, name === "top" ? -1 : 0);
  t.camera.position.copy(center).addScaledVector(dir, radius * 2.62);
  t.camera.near = radius / 60;
  t.camera.far = radius * 60;
  t.camera.updateProjectionMatrix();

  t.controls.target.copy(center);
  t.controls.update();
  renderOnce(t);
  return true;
}

/** While live, the view select only moves the 3D camera; it never builds. */
function aimLiveCamera(name) {
  if (applyViewToThree(state.three, name)) return;
  if (!state.hasModel) return;
  ensureThree()
    .then((t) => applyViewToThree(t, name))
    .catch(() => {
      /* the Preview tab still shows the published PNG */
    });
}

async function refresh3d(useScene) {
  let t;
  try {
    t = await ensureThree();
  } catch (err) {
    show3dMessage(err);
    selectTab("png");
    return;
  }

  const bytes = useScene ? state.session.exportSceneBytes("glb") : state.session.exportBytes("glb");
  if (!bytes || bytes.length < 12) throw new Error("empty GLB export");

  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const object = await parseGLB(t, buffer);
  if (!object) throw new Error("glTF scene is empty");
  applyObject(t, object);
}

/** Swap the viewport to a freshly parsed glTF scene and re-frame the camera. */
function applyObject(t, object) {
  state.lastThreeError = null;
  clearGroup(t);
  object.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
  });
  t.root.add(object);
  t.lastObject = object;
  frameObject(t, object);
  renderOnce(t);
}

function parseGLB(t, arrayBuffer) {
  return new Promise((resolve, reject) => {
    t.loader.parse(arrayBuffer, "", (gltf) => resolve(gltf.scene || gltf.scenes?.[0] || null), reject);
  });
}

function clearGroup(t) {
  for (const child of [...t.root.children]) {
    t.root.remove(child);
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      const material = node.material;
      if (Array.isArray(material)) material.forEach(disposeMaterial);
      else if (material) disposeMaterial(material);
    });
  }
}

function disposeMaterial(material) {
  for (const value of Object.values(material)) {
    if (value && value.isTexture) value.dispose();
  }
  material.dispose();
}

function frameObject(t, object) {
  const { THREE, camera, controls, grid } = t;
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error("model has no bounds");

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 1e-4);

  const dir = new THREE.Vector3(1, 0.68, 1.25).normalize();
  camera.up.set(0, 1, 0);
  camera.position.copy(center).addScaledVector(dir, radius * 2.62);
  camera.near = radius / 60;
  camera.far = radius * 60;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.minDistance = radius * 0.25;
  controls.maxDistance = radius * 12;
  controls.update();

  const span = Math.max(size.x, size.z, radius) * 2.6;
  grid.scale.setScalar(span / 10);
  grid.position.set(center.x, box.min.y, center.z);

  const { key, ground } = t;
  key.position.copy(center).addScaledVector(new THREE.Vector3(1, 1.6, 0.85).normalize(), radius * 3.2);
  key.target.position.copy(center);
  key.target.updateMatrixWorld();
  key.shadow.camera.left = -radius * 2.4;
  key.shadow.camera.right = radius * 2.4;
  key.shadow.camera.top = radius * 2.4;
  key.shadow.camera.bottom = -radius * 2.4;
  key.shadow.camera.near = radius * 0.05;
  key.shadow.camera.far = radius * 8;
  key.shadow.camera.updateProjectionMatrix();

  ground.scale.setScalar(span * 2);
  ground.position.set(center.x, box.min.y - radius * 0.002, center.z);
}

function show3dMessage(err) {
  state.lastThreeError = err;
  const pane = $("pane3d");
  pane.textContent = "";
  const box = document.createElement("div");
  box.className = "pane-msg";
  box.innerHTML =
    `<strong>${t("three.unavailable")}</strong><br />` +
    escapeHtml(msg(err)) +
    `<br /><br />${t("three.hint")}`;
  pane.appendChild(box);
}

function showSvgMessage(err) {
  state.lastSvgError = err;
  const pane = $("paneSvg");
  pane.textContent = "";
  const box = document.createElement("div");
  box.className = "pane-msg";
  box.innerHTML = `<strong>${t("svg.unavailable")}</strong><br />${escapeHtml(msg(err))}`;
  pane.appendChild(box);
}

/* ---------------------------------------------------------------- exports */

/** True while the viewport/preview panes are showing a published live bundle. */
function liveShown() {
  return state.live.enabled && state.live.seq != null;
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function download(fmt) {
  // In live mode the viewport, preview, and blueprint all show the published
  // bundle, so every export downloads that same model — not the editor script.
  if (liveShown()) {
    const seq = state.live.seq;
    const ts = state.live.ts;
    try {
      const res = await fetch(`/live/current.${fmt}?rev=${seq}-${ts}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`live bundle has no .${fmt} (HTTP ${res.status})`);
      saveBlob(await res.blob(), `sculta-live-${seq}.${fmt}`);
    } catch (err) {
      writeLog(t("download.liveFailed", { fmt, msg: msg(err) }), true);
    }
    return;
  }

  if (!state.session) return;
  const useScene = $("scene").checked;
  let blob;
  let ext = fmt;

  try {
    if (fmt === "svg") {
      let svg;
      try {
        svg = state.session.exportSceneSvg();
      } catch {
        svg = new TextDecoder().decode(state.session.exportBytes("svg"));
      }
      blob = new Blob([svg], { type: "image/svg+xml" });
    } else if (fmt === "png") {
      const bytes = useScene
        ? state.session.exportScenePngBytes(PREVIEW_SIZE, $("view").value)
        : state.session.exportViewPngBytes({ size: PREVIEW_SIZE, view: $("view").value });
      blob = new Blob([bytes], { type: "image/png" });
    } else {
      const bytes = useScene ? state.session.exportSceneBytes(fmt) : state.session.exportBytes(fmt);
      blob = new Blob([bytes], { type: "application/octet-stream" });
    }
  } catch (err) {
    writeLog(t("download.failed", { fmt, msg: msg(err) }), true);
    return;
  }

  saveBlob(blob, `sculta${useScene ? "-scene" : ""}.${ext}`);
}

/* ---------------------------------------------------------------- helpers */

function setStatus(key, tone = "busy", params = null) {
  state.status = { key, tone, params };
  renderStatus();
}

function renderStatus() {
  const el = $("status");
  if (!el || !state.status) return;
  el.textContent = t(state.status.key, state.status.params);
  el.dataset.state = state.status.tone;
}

function msg(err) {
  if (err instanceof Error) return err.message;
  return String(err ?? "unknown error");
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
