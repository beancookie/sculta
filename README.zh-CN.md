# Sculta

[English](README.md) · **简体中文**

**一个约 1.7 MB 原生 / 约 0.8 MB WASM 的纯 Rust 无头 3D 多面体建模引擎，为 AI 智能体而建 —— CLI、WASM 与 MCP 服务器。**

> 本文是 [README.md](README.md) 的中文翻译；如有出入，以英文原版为准。

<p align="center">
  <img src="assets/readme_hero.png" alt="Sculta —— 面向 AI 智能体的纯 Rust 无头 Blender 重写" width="100%" />
</p>

Sculta 用一个纯 Rust 二进制取代了无头 Blender 面向 AI 智能体的 3D 网格建模、布尔运算与影棚预览工作流——省去 953 MB 的桌面栈和脆弱的 `bpy` 脚本，换来紧凑的声明式管道语言（`Sculta-Pipe`）、语义化边/面选择器、默认严格的多流形 CSG 布尔、事务式快照，以及内建的零 GPU 影棚渲染器。

| 指标 | 原版无头 Blender 5.3（`bpy`） | **Sculta** | 提升 |
|---|---:|---:|---:|
| **冷启动求值 + GLB 导出** | 1,306.8 ms | **15.3 ms** 8 模型套件（批量法兰 `3.9 ms`） | **约 77×–89× 更快** |
| **补全 Token（12 模型均值）** | 294,661 总计 | **84,551 总计** | **少 3.49×**（最高 **15.5×**） |
| **通过率（12 模型 / 9 家实验室）** | 79.1%（`bpy`） | **95.5% – 100%** | **+16.4 个百分点** |
| **二进制 / 安装体积** | 953 MB | **约 1.7–1.8 MB** 原生（**约 0.8–0.99 MB** WASM） | **约 530× 更小** |
| **峰值内存 RSS** | 223 MB | **约 6–14 MB**（macOS `6.1 MB` / Linux `13.5 MB`） | **内存少用约 16×–36×** |
| **MCP 工具 schema 预算** | — | **900 `o200k` token**（4 个工具，Native = WASM） | 融合式单轮 `eval+out[]` |

---

## 特性

- **声明式 `Sculta-Pipe` 语言：** 干净地串联图元与算子（`box | bevel | shell | cut`），配合语义选择器（`vertical`、`top_rim`、`bottom_rim`、`outer_rim`、`top`、`sides`）——完全不依赖脆弱的整数顶点索引。
- **快速、水密的纯 Rust 内核：** 双精度多面体网格内核（水密流形多边形/三角形），BVH 局部化布尔运算，多孔阵列自动分批与回退，Link-Condition 共面网格简化，保环倒角，shell/solidify，保折痕的 Catmull-Clark 细分曲面，`pipe`、`loft`（`segs` 8..128）、螺旋 `thread`、`sweep`、`text3d`，以及 `pattern_linear`/`pattern_radial`。
- **空间约束、特征查询与确定性工艺 Lint：** 关系式放置（`| on(base)`、`| align(axis, min|center|max, val)`）、BVH 加速的 3D `clearance(a, b)`、2D `section(part, z)` 环/面积查询、确定性 `features(part)` 几何事实提取（平面、孔/凸台、对称性、`min`/`p01`/`med` 壁厚——按部件惰性缓存，可通过 `sculta inspect <mesh>` 或 MCP `inspect(part=...)` 取得）、欧拉亏格（`g`）诊断，以及 `sculta lint` / `--critique` / MCP `inspect({ lint: true })`（零 ML 权重的工艺检查 + 两两装配接触图：`INTERSECTING`、`CONTACT`、`NEAR_GAP`、`DISJOINT`；干净构建时额外输出 0 token）。
- **零 GPU 渲染与工程图：** 内建四视图（`quad`）或单视图（`front|back|right|left|top|iso`）影棚 PNG 渲染器，含无分支 SSAO-lite + 深度剪影 + L1 流式纯 Rust Deflate 压缩（约 2.8 ms 生成 `~20–75 KB` PNG），外加带尺寸标注的 1200×900 矢量 SVG 技术工程图（`sculta draw`）。
- **几何导入、简化与导出：** 纯 Rust 的 `.glb`（glTF 2.0 Y-up 几何、节点变换与 PBR 因子——见[`.glb` 往返后保留哪些内容](docs/reference/language-and-formats.md#what-survives-a-glb-import--export-round-trip)）、`.obj` 与 `.stl` 导入器（`load("item.glb")`），保拓扑的 QEM 网格简化（`| decimate(0.5)`），原生 `.glb`（PBR 因子 + 经 `unwrap()` 生成的 LSCM UV）、解析式 B-Rep ISO 10303-21 `.step` AP214（提升 `PLANE`、`CYLINDRICAL_SURFACE`、`CONICAL_SURFACE`、`SPHERICAL_SURFACE` 与 `TOROIDAL_SURFACE`，带精确的 `LINE`/`CIRCLE`/`ELLIPSE`/C¹ `B_SPLINE_CURVE` 边，已对照 OpenCASCADE 8.0 验证，对变形/导入网格自动回退为水密平面小面）、`.3mf`、`.stl`、`.obj`、`.svg`、`.png`，以及仅导出的 `.blend`（经可选的本地 Blender 桥；见[格式矩阵](docs/reference/language-and-formats.md#export-and-import-formats)）。用 `units("mm")`（或 `sculta eval --unit mm`；默认米）声明模型单位，`.3mf`/`.step` 会携带该单位，`.glb` 会缩放到米。
- **可选无头服务器（`sculta-server`）：** 独立的按需 HTTP/1.1 worker crate（`cargo build --release -p sculta-server`，紧凑静态二进制，`< 5 MB` 的 `FROM scratch` `Dockerfile`），对核心 `sculta` CLI、`sculta-mcp` 或 `sculta` npm/WASM 包零影响。

---

## 快速开始

### 方案 1 —— 通过 npm 零安装（跨平台 WASM）

```bash
npx -y sculta-3d eval --strict --out flange.glb --render flange.png --draw flange.svg <<'EOF'
flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
section(flange, 0.0)
EOF
```

### 方案 2 —— 构建原生 Rust 二进制（约 1.7–1.8 MB）

```bash
git clone https://github.com/wrong-nebula/sculta.git
cd sculta
cargo build --release
./target/release/sculta eval --strict --out flange.glb --render flange.png --draw flange.svg <<'EOF'
flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
section(flange, 0.0)
EOF
```

### 方案 3 —— 本地 Web UI（浏览器工作台）

```bash
node viewer/live-server.mjs     # http://127.0.0.1:8123/viewer/
# 或使用普通静态服务器：python -m http.server 8080
```

<p align="center">
  <img src="assets/readme_quad_views.png" alt="内建纯 Rust 四视图影棚渲染" width="100%" />
</p>

---

## 面向 AI 智能体

Sculta 通过 **MCP**、**CLI**、**Agent Skills** 或 **GBNF 约束解码**为智能体设计，可即插即用：

- **让编码智能体自动配置 Sculta：** 粘贴到 Claude Code、Codex、Cursor 或 Antigravity：
  ```text
  Run `curl -fsSL https://raw.githubusercontent.com/wrong-nebula/sculta/main/docs/agent-setup.md`, read all of it, and set up Sculta for me.
  ```
- **智能体安装手册：** [`docs/agent-setup.md`](docs/agent-setup.md)
- **LLM Agent Skill：** [`SKILL.md`](SKILL.md)
- **机器可读索引：** [`llms.txt`](llms.txt)
- **完整智能体集成指南：** [`AGENTS.md`](AGENTS.md)
- **WorkBuddy 自定义连接器：** [配置 `sculta-mcp` 并实时同步 viewer](docs/how-to/workbuddy-custom-connector.md)
- **导出装配体：** [用 CLI 或 MCP 在同一个 GLB 中保留两个命名部件](AGENTS.md#export-two-named-parts-in-one-glb)。
- **约束解码语法：** [`grammar/sculta_pipe.gbnf`](grammar/sculta_pipe.gbnf)（`sculta spec --gbnf`）

### 跨引擎目标规划器

用单一的 Sculta 生产者完成 CAD 导出，或把它的网格直接交给渲染器；当目标需要时，也可以进行网格调理与动画。目标规划器从所需输出倒推，选择生产者并复用共享的前置步骤，刚性装配只是其中一种可用配方。[目标规划器指南](https://github.com/wrong-nebula/sculta/blob/main/examples/goal-planner/README.md)

可用引擎包括：用于几何与 CAD 导出的 Sculta、用于网格调理与碰撞壳的 [Hullyeah](https://github.com/wrong-nebula/hullyeah)、用于骨骼与动画的 [BoneDry](https://github.com/wrong-nebula/bonedry)、用于光照与渲染的 [Jolteon](https://github.com/wrong-nebula/jolteon)，以及用于可选世界生成的 [RootCause](https://github.com/wrong-nebula/sculta/blob/main/examples/goal-planner/README.md#rootcause-environments)。

### MCP 服务器配置（`sculta-mcp` / `npx -p sculta-3d sculta-mcp`）

把 Sculta 的 MCP 服务器（4 个工具：`eval`、`inspect`、`tx`、`export`——合计 **900 个 `o200k` token**，包含融合式 `eval(out=[])`、批量 `export(paths=[])`、命名 `view`、`inspect(part/lint)`、delta-first `observe()`、陈旧度 `sync:`，以及在原生与 WASM 上均可用的 `--log` JSONL 会话日志）接入任意 MCP 客户端：

```json
{
  "mcpServers": {
    "sculta": {
      "command": "npx",
      "args": ["-y", "-p", "sculta-3d", "sculta-mcp"]
    }
  }
}
```

#### WorkBuddy 自定义连接器

WorkBuddy 的自定义连接器就是写在 `~/.workbuddy/mcp.json`（Windows 为 `C:\Users\<用户名>\.workbuddy\mcp.json`）里的 MCP stdio 服务器。要启用实时预览同步，让 `node` 指向本地仓库的 `bin/sculta-mcp.mjs` 并加 `--live viewer/live`，同时设置 `SCULTA_LIVE_DIR`；之后在「自定义连接器 → 信任」中启用一次即可。完整配置、前端启动与验证步骤见 [docs/how-to/workbuddy-custom-connector.md](docs/how-to/workbuddy-custom-connector.md)。

或在任何具备 shell 的智能体中直接调用：

```bash
sculta spec                                                # 约 485 token 的语言参考
sculta eval --strict --critique --out out.glb script.sculta # 事务式求值 + 0 token 的干净构建检查
sculta inspect part.stl                                    # 不变量 + 编译后的 CAD 事实（平面、孔、壁厚）
sculta lint --json script.sculta                            # Layer A 几何 lint + 接触图
sculta render --out preview.png script.sculta               # 四视图影棚 PNG（约 2.8 ms，零 GPU）
sculta draw --out blueprint.svg script.sculta               # 带尺寸标注的矢量工程图
```

---

## npm 包（`sculta-3d`）

[![npm version](https://img.shields.io/npm/v/sculta-3d?color=7ae08c&label=npm%20sculta-3d)](https://www.npmjs.com/package/sculta-3d)

在 macOS、Linux、Windows 或 JavaScript/TypeScript 中，直接从 npm 安装或运行 Sculta 的零依赖 WebAssembly 引擎（[**npmjs.com/package/sculta-3d**](https://www.npmjs.com/package/sculta-3d)）：

```bash
npm install sculta-3d          # JS/TS ESM + WASM 库 + CLI + MCP 服务器
npx -y sculta-3d eval --strict --out part.glb script.sculta
npx -y -p sculta-3d sculta-mcp  # stdio MCP 服务器
```

```js
import { evalPipe, exportMesh, renderPng } from "sculta-3d";

const obs = await evalPipe(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, { strict: true });
const glb = await exportMesh(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, "glb");
const png = await renderPng(`flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))`, 512);
```

---

## Sculta 能跑在哪里（边缘、云、智能体虚拟机与离线沙箱）

由于 `wasm/sculta.wasm` 是一个**约 0.8 MB 的零导入 WebAssembly 模块**（零 WASI、零顶层 `node:*` 导入），且静态 Linux 构建是**约 1.3 MB 的 LTO `musl` 二进制**（无 GPU，内存约 6–14 MB），Sculta 几乎可以在任何地方运行：

| 环境 | 提供商 / 运行时 | 运行方式 |
|---|---|---|
| **边缘与浏览器** | Cloudflare Workers、Vercel Edge、Netlify Edge、Deno Deploy、Supabase Edge Functions、Fastly Compute、Chrome/Safari/Firefox | Cloudflare Workers 上零样板（`workerd` 自动导入 `sculta.wasm`）；其他环境用 `sculta-3d/edge` + `sculta-3d/sculta.wasm`（或 `fetch()`） |
| **Serverless 与容器** | AWS Lambda（`x86_64` 与 Graviton `aarch64`）、ECS/Fargate、App Runner、Cloudflare Containers、Google Cloud Run、Fly.io、Azure、Railway、Render | Node 运行时上 `npm install sculta-3d`、静态 `musl` 二进制，或 `< 5 MB` 的 `FROM scratch` [`Dockerfile`](Dockerfile)（`sculta-server`） |
| **智能体虚拟机与 Notebook** | `boat.dev`、Modal、E2B、Daytona、Google Colab、Kaggle、Codespaces、Gitpod | `npx -y sculta-3d`、`cargo build --release` 或静态 Linux 二进制 |
| **无网络沙箱** | ChatGPT VM（Code Interpreter / 自定义 GPT）、气隙 AWS Lambda 与容器 | 从 GitHub Releases 上传 `sculta-sandbox-linux-x86_64.zip`（静态 `sculta` + 零依赖 [`sandbox/sculta.py`](sandbox/sculta.py) + `SKILL.md`） |

### Cloudflare Workers / Edge / 浏览器

`sculta` 没有任何顶层 `node:*` 导入。在 Cloudflare Workers 上，`workerd` 导出条件会自动选择 [`lib/workerd.mjs`](lib/workerd.mjs)（它静态导入 `../wasm/sculta.wasm`，以适配 Wrangler 内建的 `CompiledWasm` 规则，并在 isolate 陷阱时自动恢复缓存的 WASM 实例）：

```js
// Cloudflare Worker（零样板，无需 nodejs_compat）
import { exportMesh } from "sculta-3d";

export default {
  async fetch(req) {
    const glb = await exportMesh(await req.text(), "glb", { strict: true });
    return new Response(glb, { headers: { "content-type": "model/gltf-binary" } });
  },
};
```

```js
// Vercel Edge / Netlify Edge / Fastly（导入以 .wasm 结尾以匹配打包规则）
import scultaWasm from "sculta-3d/sculta.wasm";
import { exportMesh } from "sculta-3d";
const glb = await exportMesh("a = box(1, 1, 1)", "glb", { wasm: scultaWasm });

// 浏览器 / Web Worker
import { loadSculta } from "sculta-3d/edge";
const engine = await loadSculta(fetch("/sculta.wasm"));
```

### 无网络沙箱（ChatGPT VM 与 AWS Lambda Python）

GitHub Releases 提供静态 `x86_64-unknown-linux-musl` 与 `aarch64-unknown-linux-musl` 二进制（`sculta` CLI 与 `sculta-server`），以及单文件离线工具包（`sculta-sandbox-linux-x86_64.zip`，含 `sculta`、[`sandbox/sculta.py`](sandbox/sculta.py) 与 `SKILL.md`）。当挂载在 `noexec` 卷上时（例如 ChatGPT VM 的 `/mnt/data`），`sandbox/sculta.py` 会自动把二进制复制到 `/tmp/sculta` 并 `chmod +x`：

```python
import sys, zipfile
zipfile.ZipFile("/mnt/data/sculta-sandbox-linux-x86_64.zip").extractall("/tmp/sculta_kit")
sys.path.insert(0, "/tmp/sculta_kit")
import sculta

print(sculta.eval_pipe(
    "flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))",
    out="/mnt/data/flange.glb",
    render="/mnt/data/flange.png",
))
```

---

## 文档

从 [**文档中心（`docs/README.md`）**](docs/README.md) 开始，或直接跳到某篇指南：

| 目标 | 指南 |
|---|---|
| 一步步构建你的第一个水密 3D 零件 | [教程：构建第一个水密 3D 零件](docs/tutorials/first-part.md) |
| 接入 Claude Code、Cursor、Codex、ChatGPT VM 或本地 LLM | [如何接入 AI 智能体（MCP、CLI、GBNF 与沙箱）](docs/how-to/connect-ai-agents.md) |
| 将 Sculta 作为 WorkBuddy 自定义连接器并实时预览 | [WorkBuddy 自定义连接器](docs/how-to/workbuddy-custom-connector.md) |
| 在 Node.js、Cloudflare Workers、Edge 或浏览器中嵌入 `sculta` | [如何在 JS、Edge 与浏览器中嵌入 sculta](docs/how-to/embed-wasm-js.md) |
| 部署 `sculta-server`、Docker、AWS Lambda 或离线沙箱 | [如何部署 Sculta（HTTP、Docker、云与沙箱）](docs/how-to/deploy-http-server.md) |
| 以 `mm`/`in` 建模，或修复与简化既有网格 | [如何处理单位与既有网格](docs/how-to/units-and-mesh-processing.md) |
| CLI 参数、退出码与原生/WASM 一致性 | [参考：CLI（`sculta` 与 `sculta`）](docs/reference/cli.md) |
| `Sculta-Pipe`、`Sculta-DSL`、单位与格式矩阵 | [参考：语言、单位与格式](docs/reference/language-and-formats.md) |
| MCP schema、JS/TS/Edge API 以及 HTTP 端点与限制 | [参考：MCP、JS/TS/Edge 与 HTTP API](docs/reference/apis.md) |
| 设计取舍、6 crate 工作区与事务式内核 | [Sculta 为何存在](docs/explanation/why-sculta.md) · [架构](docs/explanation/architecture.md) |

---

## 基准测试

所有模型都在原版无头 **Blender 5.3.0（`bpy`）** 与 **Sculta（`Sculta-Pipe`）** 之间做正面对比，覆盖 6 个跨类别的精确尺寸任务（`flange_plate`、`pipe_tee`、`beveled_enclosure`、`hex_nut`、`subdiv_mug`、`pedestal_bowl`），并用 `trimesh` + `scipy` 独立验证（倒角距离、Hausdorff-99、广义缠绕数体积 IoU、水密/0 非流形检查，以及 16 层平面切片可行性）。

<p align="center">
  <img src="assets/readme_benchmarks.png" alt="12 模型基准结果：Sculta vs 原版 Blender 5.3" width="100%" />
</p>

### 1. 跨实验室结果 —— 12 个模型、9 家实验室（`low` 推理档）

| 模型 | `bpy` 通过（P@1 / P@3） | **Sculta 通过（P@1 / P@3）** | `bpy` Token（API / 补全） | **Sculta Token（API / 补全）** | `bpy` 平均 IoU | **Sculta 平均 IoU** | 补全 Token 缩减 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `anthropic/claude-opus-5.5` | 4/6 · 6/6 | **6/6 · 6/6** | 15,139 / 9,333 | **6,140 / 731** | 0.973 | **0.980** | **12.77×** |
| `anthropic/claude-haiku-5.5` | 4/6 · 5/6 | **3/6 · 6/6**\* | 36,296 / 25,815 | **18,159 / 8,474** | 0.807 | **0.978** | **3.05×** |
| `google/gemini-4-neon` | 4/6 · 6/6 | **5/6 · 6/6** | 28,447 / 20,867 | **12,938 / 7,388** | 0.970 | **0.974** | **2.82×** |
| `google/gemini-4-hydrogen` | 3/6 · 5/6 | **5/6 · 6/6** | 27,794 / 18,297 | **10,157 / 5,020** | 0.818 | **0.989** | **3.64×** |
| `openai/gpt-6.2-astra` | 4/6 · 6/6 | **4/6 · 6/6** | 9,914 / 5,787 | **6,798 / 950** | 0.970 | **0.978** | **6.09×** |
| `openai/gpt-6.2-sol` | 4/6 · 6/6 | **4/6 · 6/6** | 10,333 / 6,239 | **7,126 / 1,243** | 0.968 | **0.972** | **5.02×** |
| `qwen/qwen4-max` | 2/6 · 4/6 | **4/6 · 6/6** | 43,265 / 36,827 | **19,161 / 12,133** | 0.651 | **0.965** | **3.04×** |
| `z-ai/glm-5.4` | 5/6 · 6/6 | **3/6 · 6/6** | 9,380 / 6,151 | **11,632 / 2,696** | 0.960 | **0.985** | **2.28×** |
| `x-ai/grok-4.7` | 5/6 · 6/6 | **4/6 · 6/6** | 88,001 / 76,397 | **30,024 / 14,558** | 0.966 | **0.972** | **5.25×** |
| `deepseek/deepseek-v4.1-flash` | 1/6 · 1/6 | **3/6 · 4/6** | 61,812 / 56,599 | **37,825 / 29,120** | 0.167 | **0.661** | **1.94×** |
| `tencent/hy4-flash`（`none`） | 1/6 · 1/6 | **3/6 · 5/6** | 52,799 / 22,079 | **10,497 / 1,574** | 0.159 | **0.924** | **14.03×** |
| `mistralai/mistral-large-4-0`† | 0/1 · 1/1 | **1/1 · 1/1** | 12,666 / 10,270 | **1,331 / 664** | 1.000 | **1.000** | **15.47×** |
| **合计（67 组配对试验）** | **55.2% · 79.1%** | **67.2% · 95.5%** | **395,846 / 294,661** | **171,788 / 84,551** | **0.768** | **0.944** | **3.49×** |

*\*在后续 v0.2+ 保环倒角修复后，`claude-haiku-5.5` 提升至 **6/6（100%）Pass@1**（10,920 API token），且 4 个复测模型全部达到 **24/24（100%）Pass@2**（平均 IoU `0.980`）。*  
*†在上级提供商返回 HTTP 400 之前完成了 1 个配对任务（`flange_plate`：Sculta 1-shot vs `bpy` 3 轮）。*

### 2. 推理强度扩展（`claude-haiku-5.5`、`gpt-6.2-sol`、`gemini-4-hydrogen`、`qwen4-max`）

| 推理档位 | 配对任务 | `bpy` Pass@3 | **Sculta Pass@3** | `bpy` API / 成本 | **Sculta API / 成本** | `bpy` IoU | **Sculta IoU** | 成本缩减 |
|---|---:|---:|---:|---:|---:|---|---:|---:|
| **`none`** | 12 | 83.3% | **91.7%** | 53,812 / \$0.100 | **22,453 / \$0.012** | 0.792 | **0.925** | **8.57×** |
| **`low`** | 24 | 83.3% | **100.0%** | 117,688 / \$0.402 | **54,603 / \$0.132** | 0.811 | **0.976** | **3.05×** |
| **`medium`** | 24 | 83.3% | **100.0%** | 178,275 / \$0.693 | **56,488 / \$0.202** | 0.834 | **0.975** | **3.44×** |
| **`high`** | 24 | 83.3% | **95.8%** | 269,423 / \$1.285 | **80,107 / \$0.326** | 0.864 | **0.941** | **3.95×** |

### 3. 完整 12 任务套件汇总（4 个模型家族，144 次试验）

| 指标 | 原版 Blender 5.3（`bpy`） | **Sculta（`Sculta-Pipe`）** | 增益 |
|---|---:|---:|---:|
| **Pass@1 / Pass@3** | 68.8% / 85.4% | **81.2% / 97.9%** | **+12.5 个百分点** |
| **代码 Token 中位数（`o200k`）** | 644 | **115** | **短 5.60×** |
| **平均体积 IoU** | 0.8421 | **0.9814** | **+0.1393** |
| **全部 12 个规范网格（构建 + `.glb`）** | ~15,600 ms | **合计 61.2 ms（`5.1 ms/网格`）** | **12/12 `WT=ok NM=0`** |
| **模糊测试与确定性** | — | **`2.46 s` 内 11,000 次操作（`0.22 ms/次`）** | **0 panic · 0 NaN · 逐字节一致的 `.glb`** |

### 4. 智能体工作流与 100 场景多样化压力矩阵（Native + WASM + `trimesh`）

已在 **100 个多样化 3D 模型与装配**上验证，覆盖 `um`/`mm`/`cm`/`in`/`m`/`ft` 尺度、1–30 个部件、7 种导出格式与 7 种渲染视图（[`bench/stress_matrix_100.py`](bench/stress_matrix_100.py)）：

| 指标 | 基线（`main`） | **优化后** | 增益 |
|---|---:|---:|---:|
| **通过率与跨 ISA 一致性（Native = WASM = `trimesh`）** | — | **100 / 100 通过** | `0` 失败，`WT=ok NM=0` |
| **MCP 工具轮次中位数（100 场景）** | 6.0 | **1.0** | **少 5.0×**（融合式 `eval(out=[])`） |
| **MCP 响应 Token 总量（100 场景）** | 172,711 | **82,510** | **−52.2%** |
| **大场景（`>=10` 个部件，Token 中位数）** | 5,531 | **1,922** | **−64.9%** |
| **增量编辑（delta-first `observe()`，中位数）** | 609 tok | **166 tok** | **−77.8%** |
| **单部件 `inspect(part=...)`（中位数）** | 637 tok | **110 tok** | **−82.4%** |
| **8 模型 CSG 内核套件（`perf_bench`，5 次取中位数）** | 24.11 ms | **15.25 ms** | **快 1.58×**（`subdiv_mug` **2.45×**） |
| **512×512 四视图影棚渲染（`render_512px`）** | 4.67 ms | **2.81 ms** | **快 1.66×**（`−39.8%`） |
| **Layer A `sculta lint`（28 模型 Track D 套件）** | — | **0% 误报 · 100% 召回** | 干净 `--critique` 额外 0 token |

完整日志与方法：[`docs/EXTENDED_BENCHMARK_REPORT.md`](docs/EXTENDED_BENCHMARK_REPORT.md) · [`docs/VERIFICATION_REPORT.md`](docs/VERIFICATION_REPORT.md) · [`bench/results/stress_matrix_100.json`](bench/results/stress_matrix_100.json)。

---

## 参与贡献与路线图

欢迎参与贡献！从这里开始：

- **贡献者指南：** [`CONTRIBUTING.md`](CONTRIBUTING.md) —— 构建/测试命令、crate 布局、不可妥协的二进制/Token/多流形预算，以及设计评审流程。
- **公开路线图：** [`ROADMAP.md`](ROADMAP.md) —— 当前可用能力、计划中的核心改进、按需零膨胀插件，以及配套应用的边界。
- **蓝图与 RFC：** [`contribute/`](contribute/README.md) —— [`sculta-print`](contribute/sculta-print.md)（3D 打印 DFM 与多色 `.3mf`）、[`sculta-ue`](contribute/sculta-ue.md)（UE5 / OpenUSD）、[`craftsmanship`](contribute/craftsmanship.md) 与 [`retopo`](contribute/retopo.md) 的详细规格。

---

## 许可证

GNU General Public License v3.0 or later（`GPL-3.0-or-later`）—— 见 [`LICENSE`](LICENSE)。
