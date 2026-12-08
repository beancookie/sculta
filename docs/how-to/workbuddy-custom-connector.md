# 在 WorkBuddy 中配置 Sculta 自定义连接器

> WorkBuddy 的「自定义连接器」本质上就是一个 **MCP stdio 服务器**。把 Sculta 的 `sculta-mcp` 接进去后，可以直接在对话里建模（`eval` / `inspect` / `tx` / `export`），并让结果实时同步到本地 viewer 页面。

本文以 Windows 上从源码运行的场景为例（仓库路径 `C:/Users/<you>/Documents/github/sculta`）。 macOS / Linux 只需把路径换成对应的绝对路径。

## 前置条件

- WorkBuddy 桌面端（用于加载自定义连接器）
- Node.js **18+**：MCP 入口 `bin/sculta-mcp.mjs` 与可视化前端服务 `viewer/live-server.mjs` 都是零依赖 Node 脚本
- 本地已有 sculta 仓库；源码运行无需安装 Rust/Cargo（WASM 已经随仓库提供在 `wasm/sculta.wasm`）

## 1. 确认 MCP 入口可用

在终端直接向 stdio 服务器发两个 JSON-RPC 请求，确认它返回 4 个工具（`<repo>` 换成你的仓库绝对路径）：

```bash
printf '%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | node <repo>/bin/sculta-mcp.mjs
```

`id: 2` 的响应里应列出 `eval`、`inspect`、`tx`、`export`。

## 2. 写入 WorkBuddy 配置

配置文件位置：

| 系统 | 路径 |
|---|---|
| Windows | `C:\Users\<用户名>\.workbuddy\mcp.json` |
| macOS / Linux | `~/.workbuddy/mcp.json` |

结构与其他 MCP 客户端一致（`mcpServers.sculta`）。**如果文件已存在，请把下面的 `sculta` 条目合并进 `mcpServers`，不要覆盖其他连接器。**

### 推荐：本地源码 + 实时预览桥接

`--live <dir>` 与环境变量 `SCULTA_LIVE_DIR` 二选一即可；两者都写更保险。每次成功的 `eval` / `export` 都会把场景镜像到该目录，viewer 页面通过 SSE 自动刷新。

```json
{
  "mcpServers": {
    "sculta": {
      "command": "node",
      "args": [
        "C:/Users/<you>/Documents/github/sculta/bin/sculta-mcp.mjs",
        "--live",
        "viewer/live"
      ],
      "env": {
        "SCULTA_LIVE_DIR": "C:/Users/<you>/Documents/github/sculta/viewer/live"
      }
    }
  }
}
```

要点：

- 用**绝对路径**，且 JSON 里 Windows 路径推荐用正斜杠 `/`（或用 `\\` 转义反斜杠），避免 WorkBuddy 以其他目录作为工作目录时找不到脚本。
- `--live` 的相对路径按**仓库根目录**解析，不是按调用方 cwd；`SCULTA_LIVE_DIR` 同样支持绝对路径。
- 工具输出会追加 `live #N -> <dir>`，`N` 是递增的 manifest 序号，可据此判断是否推送成功。

### 备选：零安装 npm 版本

不依赖本地仓库，但默认没有 live 桥接（如需桥接，仍可额外加 `SCULTA_LIVE_DIR` 指向一个可写目录，并另行启动 viewer）：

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

## 3. 在 WorkBuddy 中启用连接器（必须手动做一次）

新写入的配置**不会自动激活**：

1. 打开 WorkBuddy 的连接器管理页；
2. 进入右上角的**自定义连接器**入口；
3. 找到 **sculta**，点击**信任 / Trust**；
4. 如列表未出现，检查 JSON 是否有注释或尾逗号（必须是严格 JSON），然后重启 WorkBuddy。

启用后即可用自然语言驱动，例如：“用 sculta 建一个带 4 个安装孔的法兰盘，并预览”。

## 4. 打开可视化前端（推荐）

连接器负责建模与推送，前端负责展示。另开一个终端运行：

```bash
cd <repo>
node viewer/live-server.mjs --port 8123 --host 127.0.0.1
```

然后打开 <http://127.0.0.1:8123/viewer/>。页面顶栏的绿色圆点表示 live 桥接已连通；发布的模型会即时渲染，编辑器里的脚本不会被覆盖。

服务侧还提供：

| 路由 | 用途 |
|---|---|
| `GET /live/events` | SSE 事件流，推送最新 manifest |
| `GET /live/current.{glb,png,svg,...}` | 最近一次发布的产物 |
| `POST /live/render` | `{ code, scene?, view?, size?, strict? }` → 求值、发布并推送 |

> 安全提示：`POST /live/render` 会执行任意 Sculta-Pipe 脚本；`--host 0.0.0.0` 只应在可信网络内使用。

## 5. 端到端验证

1. 在 WorkBuddy 对话里让它调用 `eval` 建一个简单零件，例如 `part = box(40, 30, 4)`（`strict: true`）；
2. 工具输出末尾应出现 `live #N -> viewer/live`；
3. 检查 `<repo>/viewer/live/current.json` 的 `seq` 是否递增；
4. viewer 页面应自动显示新模型（无需手动刷新）。

## 可用工具

| 工具 | 用途 |
|---|---|
| `eval` | 事务式求值 Sculta-Pipe 脚本；严格校验失败会自动回滚 |
| `inspect` | 检查不变量、CAD 事实与几何 lint（可按 `topic` 按需加载算子） |
| `tx` | 会话检查点 / 撤销 / 回滚 |
| `export` | 导出 GLB / STEP / STL / 3MF / OBJ / PNG / SVG（`.blend` 需本机安装 Blender） |

## 常见问题

| 现象 | 处理 |
|---|---|
| 连接器列表里没有 sculta | 确认为严格 JSON；重启 WorkBuddy；确认已完成「信任」 |
| 工具调用报错找不到脚本 | 配置里改用绝对路径；确认 Node 18+；确认 `bin/sculta-mcp.mjs` 存在 |
| 模型没有出现在 viewer | 确认 `--live` / `SCULTA_LIVE_DIR` 与 live-server 使用的目录一致；确认前端服务在运行（探活 `curl http://127.0.0.1:8123/viewer/`） |
| 页面还是旧内容 | 强制刷新（Ctrl+F5）；本仓库的 `live-server.mjs` 对静态资源使用 `no-store` |
| 端口 8123 被占用 | 换端口，例如 `node viewer/live-server.mjs --port 8080`，并访问 `http://127.0.0.1:8080/viewer/` |
| 前端服务被关闭 | 重新执行第 4 步的启动命令即可；模型产物会保留在 `viewer/live/` |

## 移除连接器

从 `~/.workbuddy/mcp.json` 的 `mcpServers` 中删除 `sculta` 条目并重启 WorkBuddy；`viewer/live/` 下的产物可单独清理。

## 相关文档

- [如何接入 AI 智能体（MCP、CLI、GBNF 与沙箱）](connect-ai-agents.md)
- [Web UI 与 live bridge](../../viewer/README.md)
- [MCP / JS / HTTP API 参考](../reference/apis.md)
- [Agent 安装手册（英文）](../agent-setup.md)
