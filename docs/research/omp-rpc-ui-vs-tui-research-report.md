# `omp --mode rpc-ui` 与 `omp tui` 差异深度调研及桌面还原方案推荐

> [!IMPORTANT]
> **调研方法与严格外部召回声明**
> 本报告 **100% 基于本轮外部召回的一手源码与 GitHub 公开记录**（零参考任何本地工作区资料），由多路并行源码审计节点独立拉取上游与社区仓库后，再经独立对抗核验节点逐项复核 Commit SHA、物理代码行数（LOC）、协议枚举与源码行号而成。

---

## 0. 调研基线快照（纯外部一手源码）

| 仓库 | 定位 | 核验 Commit SHA | 版本 / 日期 | 历史规模 |
|---|---|---|---|---|
| [`can1357/oh-my-pi`](https://github.com/can1357/oh-my-pi) | 上游官方核心仓库（TUI 与 `rpc-ui` 真值源） | `5aef6af1a0f7756e1fbd98d9a6df8da257bdbc9a` | `v19.6.1` / `2026-12-14` | 浅克隆基线 |
| [`nornzach/oh-my-pi-gui`](https://github.com/nornzach/oh-my-pi-gui) | 社区桌面 GUI 案例 A（Electron + Fork Sidecar） | `8797580dcae1919b7404f7303c733b82e99df774` | `v1.5.0+1` / `2026-12-14` | 552 commits（435 人类），历时 132 天 |
| `nornzach/oh-my-pi` | 案例 A 配套锁定的 Core Fork（`sidecar-source.json`） | `ae2b0a8fe526e87a827e28f673e3241446740c01` | `v19.6.1` Fork / `2026-12-14` | 与上游同版本精确对比 |
| [`the-snowpear/omp-studio`](https://github.com/the-snowpear/omp-studio) | 社区桌面 GUI 案例 B（Electron + `studio-host` 软分叉） | `be472b3dc726ccc5f9dab3f2acdd1af7d24fb043` | `v0.2.18` / `2026-12-14`（钉上游 `v19.5.0` `@a5f826f1`） | 824 commits，历时 129 天，14 次上游迁移 |

---

## 1. 核心结论速览（Executive Summary）

### 议题一：`omp --mode rpc-ui` 跟 `omp tui` 相比，欠缺哪些功能？

1. **先纠偏两个常见认知误区**：
   - **`rpc-ui` 没有任何内置前端或渲染器**：它与 `--mode rpc` 共享同一套 stdio JSONL 协议实现 `runRpcMode()`（`packages/coding-agent/src/modes/rpc/rpc-mode.ts:1721`）。
   - **并非「`rpc` 无 UI、`rpc-ui` 才有 UI」**：源码中扩展 UI 与工具 UI 是 **2×2 独立开关**——默认不传 `--no-ui` 时，普通 `--mode rpc` 也会把 `rpcUiContext` 注入扩展层（工具审批 `select` 正常发出）；`mode === "rpc-ui"` 真正额外开启的是**工具层 `setToolUIContext` 与 `createAgentSession({ hasUI: true })`**，核心增量仅为让 `ask` 工具（发整张 HTML `<form>`）和 MCP 表单 elicitation 可用，同时引入了 6 项隐性副作用（延迟 MCP 发现、启动期 LSP 预热、后台任务自动调小模型生成 Widget/Caption 等）。
2. **体量与能力存在数量级鸿沟**：
   - 上游 `omp tui` 纯交互核心达 **792 文件 / 216,930 LOC**（含直接支撑层 **871 文件 / 236,299 LOC**）；
   - 上游 `modes/rpc/` 仅 **27 个手写 `.ts` 文件（12,412 LOC）+ 1 个生成文件 `rpc-wire.generated.ts`（2,190 LOC）= 14,602 LOC**，暴露 **78 条 `RpcCommand`**、**35 种 `RpcAgentEvent`** 与 **13 种 `RpcExtensionUIRequest`**，体量仅为 TUI 栈的 **~6%**。
3. **七大结构性能力欠缺**：
   - **工作模式与自治编排全面缺失**：无 Plan Mode（`/plan`、`/plan-review`、`set_mode`、状态查询，Open `#5380` / `#22892`）、Vibe、Precise、Guided Goal、Loop、全局暂停闸门 `/pause`（`#17371`）、定时提示 `/schedule`（`#22464`）、`/tan`、`/omfg`、`/cleanse`。
   - **桌面级配置与资产管理空白**：无通用 `get_settings`/`set_settings` RPC（且禁 Agent 写 `cfg://`）；无供应商/模型角色/模型预设/采样/Secrets 管理 RPC；无多 Provider 限流配额、重置积分与 Context 构成报告 RPC；`login` 硬拒绝 `secret: true` 及授权 URL 前交互输入。
   - **95 个内置 Slash Commands 严重残缺**：**44 个（46.3%）仅 `handleTui`**，直接发给 `prompt` 会原样透传给 LLM（其中仅 11 个有上游专用 RPC 替代，~30 个彻底无对等能力）；其余 **51 个含 `handle` 的命令也不等价于 TUI**（多处子命令显式拒执行、无参选择器退化为纯文本、`/trace`/`/stats`/`/mcp reauth` 在 Worker 内产生本地端口/浏览器旁路副作用、`/pin` 无结构化通知）。
   - **`ExtensionUIContext`（35 项）与扩展渲染生态断层**：`custom()`、`composer`、`setFooter`/`setHeader`、组件工厂型 `setWidget`、`setWorkingMessage`、`onTerminalInput`、`addAutocompleteProvider`、`setTheme`/`getAllThemes`、`getEditorText`、`searchSelect`、`openTerminal` 均不可用或 no-op；`approve` 降级为 `select` 且缺失 `toolCallId`（`#22135`/`#22870`）；`declinableFormDialog` 退化导致 MCP 无法区分 Decline 与 Cancel；`ExtensionAPI` 的 9 类 UI 注册点全面失效。
   - **输入器、前缀语法与多模态缺口**：`prompt` 不解析 `!`/`!!`（须改调 `bash` 且强制 `PI_NO_PTY=1`）、无 `$`/`$$` Python Eval、无 `?` 快捷 `/btw`、无 7 域 `@`/`^`/`#` Mention 引擎、无 Vim/原子 Chip/大粘贴折叠/粘贴密钥拦截/Magic Keywords、暂缺原生音视频输入（PR `#22571`）。
   - **可视化呈现与 8 个全屏 TUI 应用归零**：缺失全部 38 个内置工具专属 Presenter（Diff、ShellViz、Subagent 树等）、富媒体图表、29 段状态栏、12 个 Dock HUD，以及 Git 分屏暂存提交、Autoresearch、Live Visualizer、Shell Visualizer、Log Viewer、PS Top、Raw SSE、Protocol Probe 等 8 个全屏应用及 `/annotate`/`/review`/`/green`/`/collab`/`/record`。
   - **多会话与传输运行时短板**：无跨会话索引与全文搜索、无跨进程会话文件互斥锁、`switch_session` 无 `cwd` 变更事件、1:1 进程资源墙（每实例 ~200–345 MB RAM + Windows 数十秒冷启）、1 MiB 物理帧 / 128 MiB Spool 超限自杀风险（`#22690`）、`--wait-async` 在 RPC 下失效（`#22872`）。

### 议题二：用 `omp --mode rpc-ui` 还原与 `omp tui` 一样的功能，需要做什么？成本如何？

1. **两个头部社区项目的真实教训**：
   - **`nornzach/oh-my-pi-gui`** 立项仅 **48 小时** 就放弃了「零改 Core 的上游 `rpc-ui`」约束，转而长期维护 `nornzach/oh-my-pi` Fork，把 `modes/rpc/` 从 **78 条膨胀到 253 条命令（+175 条 / +16,843 生产 LOC）**，打包 ~120 MB 单文件 Sidecar，叠加核心 GUI 共 **~166K 生产 LOC**（全仓 308.9K LOC），仍需用内嵌 PTY/`xterm.js` 兜底 `/advisor`、`omp git`、`omp cleanse` 与复杂 `custom()`。
   - **`the-snowpear/omp-studio`** 则直接绕过 `rpc` / `rpc-ui`，在子模块内自建 **`--mode studio-host` 软分叉**（Overlay **110.4K LOC** / 133 个内置 Service + **4 组 Seam Patch 改动 253 个上游文件 / 20,576 diff 行**，暴露 **441 个唯一能力**），全仓高达 **628K LOC**，4 个月内硬扛 **14 次上游迁移**（约 9 天一次，单次重放验证 15–25 分钟），即便如此仍明确放弃 `ctx.ui.custom()`、`ctx.ui.composer`、非阻塞扩展 UI 与 `/collab`。
2. **还原开发成本分档测算**：
   - **L1（核心可用桌面工作台，~45%–55% TUI 覆盖，不改 Core）**：**35K–60K 生产 LOC**；传统团队 **6–10 人月**（AI 高密辅助 1–2 人约 **6–10 周**）。无法支持 Plan 审批、全量 Settings GUI、Vibe/Loop 与完整扩展管理。
   - **L2（主流 TUI 对等工作台，~80%–85% 覆盖，对标 `oh-my-pi-gui` 核心）**：**120K–170K 生产 LOC**；传统团队 **20–32 人月**（AI 高密辅助 1–2 人约 **3–4.5 个月**）。若强走 Fork `rpc-ui`，永久背负每月 **2–4 人天** 上游合并冲突 + 多平台原生插件重编维护税。
   - **L3（准全量语义等价 + IDE 级外设，~90%–95% 覆盖，对标 `omp-studio`）**：**250K–450K+ 生产 LOC**；传统团队 **50–90 人月**（AI 高密辅助 **4–6+ 个月**），维护税极高；且受限于终端组件模型，**100% 无损原生还原 `ctx.ui.custom()` / `composer` 在非终端 GUI 中在技术上不可行**。

### 解决方案推荐

- **首选架构（方案 E · v2 压测修订版）**：**零 Fork 导入官方 `@oh-my-pi/pi-coding-agent` SDK 的自有薄 Worker，经 `Bun.build --compile` 编译为受管单文件二进制（活跃会话严格 `1 会话 = 1 OS 进程`，冷态目录/配置用独立无状态进程或轻量只读层）**。
  - **为什么优于上游 `rpc-ui` 与 Core Fork**：摆脱 `rpc-ui` 78 条命令天花板与 128 MiB Spool 爆栈，直调官方导出 API 覆盖 85%+ 桌面能力，**零 Core Fork / 零 253 文件 Seam Patch / 零 Rust 编译**；编译为单文件（开启 `bytecode: true`、禁用 `autoloadDotenv/Bunfig/Tsconfig`、显式隔离 `PI_NATIVES_DIR`）同时免除用户装 Bun 与 `node_modules` 分发坑。
  - **重要安全边界（经源码压测纠偏）**：不可在单 Bun 进程内混跑不同 `cwd` 的活跃会话（上游存在 11 处进程级全局单例与 `process.chdir()` 突变，详见 §7.2）；如忽略纯 TUI 功能，甚至无需嵌入式 PTY 兜底，仅剩约 5 项 SDK 内部小缺口（如审批附 `toolCallId`）可通过轻量事件关联或推动极小上游 PR 解决。
- **次选架构（方案 B）**：若仅追求 **L1 级轻量客户端/IDE 插件** 且绝不希望打包或管理 Bun 运行时，可基于原生上游 `omp --mode rpc-ui` + 轻度只读旁路（会话索引 + 配置监听），并在产品层显式裁剪不支持的 TUI 专属模式。
- **不推荐**：基于未修改 `rpc-ui` 硬冲 L2/L3、长期 Fork 魔改 `rpc-mode.ts`（除非你同时掌控 Core 发版）、或试图消费 `packages/wire` 的 TSP/Tern 协议（它是强绑定 PTY APC 的终端表面镜像，不具备领域查询与冷态能力）。

---

## 2. 议题一深度拆解：`omp --mode rpc-ui` vs `omp tui` 全景能力差集

### 2.1 底层模式机制澄清：2×2 UI 通道解耦与隐性副作用

在上游 `can1357/oh-my-pi@5aef6af1` 中，`cli/args.ts:27` 定义了 5 种模式：`text | json | rpc | acp | rpc-ui`（无 `--print` 且无 `--mode` 时进入交互式 TUI `runInteractiveMode`）。`main.ts:317-318, 2246, 2700-2710` 揭示了一个极易被误判的 **2×2 解耦架构**：

| 维度 | `--mode rpc` | `--mode rpc --no-ui` | `--mode rpc-ui` | `--mode rpc-ui --no-ui` | `omp tui` (`interactive`) |
|---|---|---|---|---|---|
| 入口函数 | `runRpcMode` (`main.ts:2704`) | `runRpcMode` | `runRpcMode` | `runRpcMode` | `runInteractiveMode` (`main.ts:2731`) |
| `createAgentSession.hasUI` (`main.ts:2246`) | **`false`** | **`false`** | **`true`** | **`true`** | **`true`** |
| `setToolUIContext` 注入 (`main.ts:2705`, `rpc-mode.ts:2073`) | ❌ `undefined` | ❌ `undefined` | ✅ `rpcUiContext` | ✅ `rpcUiContext` | ✅ 完整 TUI Context |
| 扩展层 `ExtensionRunner` UI (`rpc-mode.ts:2155`) | ✅ **`rpcUiContext` (`hasUI=true`)** | ❌ `noOpUIContext` | ✅ **`rpcUiContext` (`hasUI=true`)** | ❌ `noOpUIContext` | ✅ 完整 TUI Context |
| `ask` 工具 (`tools/ask.ts:516, 585`) | ❌ 不注册 | ❌ 不注册 | ✅ 注册，发 `method: "form"` | ✅ 注册，发 `method: "form"` | ✅ TUI HTML 表单/Ask 对话框 |
| MCP 表单 Elicitation (`mcp/elicitation.ts:57-60`) | ❌ 不声明能力 | ❌ 不可用 | ⚠️ 走 `formDialog`（无 Decline） | ⚠️ 走 `formDialog` | ✅ `declinableFormDialog` |
| 工具审批 (`wrapper.ts:559, 629`) | ✅ 发 `select` (`approval: true`) | ❌ **Fail closed 报错** | ✅ 发 `select` (`approval: true`) | ❌ **Fail closed 报错** | ✅ `ui.approve` 专用面板 |
| `PI_NO_PTY` / `PI_NO_TITLE` (`main.ts:1961-1962`) | 未设（因 `hasUI=false`）/ `"1"` | 未设 / `"1"` | **`"1"` / `"1"`** | **`"1"` / `"1"`** | 允许 PTY / `autoTitle: true` |
| `allowSessionModelFallback` / `settingsApproval` | `false` / `false` | `false` / `false` | `false` / `false` | `false` / `false` | `true` / `true` |
| `tuiTranscript` (Mermaid/SVG/Embeds) | `false` | `false` | `false` | `false` | `true` |
| `backgroundLifecycle` (`main.ts:2250`) | `"externalHost"` | `"externalHost"` | `"externalHost"` | `"externalHost"` | `"interactive"` |
| `--wait-async` 后台作业等待 (`main.ts:2251`) | ❌ 被 `!isProtocolMode` 排除 | ❌ 排除 | ❌ 排除（Open `#22872`） | ❌ 排除 | ❌（交互态靠事件） |

> [!WARNING]
> **`--mode rpc-ui` 复用 `hasUI: true` 带来的 6 项隐性源码级副作用（`packages/coding-agent/src/sdk.ts`）**
> 1. **延迟 MCP 发现**（`sdk.ts:3311, 3337`）：`rpc-ui` 将 MCP 发现推迟到后台启动、首轮对话前等待；普通 `rpc` 在启动期同步完成。
> 2. **启动期 LSP 发现与预热**（`sdk.ts:6795-6810`）：`rpc-ui` 启动即扫描并在 `lsp.lazy: false` 时后台预热 LSP 服务器；普通 `rpc` 跳过。
> 3. **后台任务 LLM Widget/Caption 自动生成**（`sdk.ts:2862-2877`）：未显式配置 `async.widgets` 时默认跟随 `hasUI === true`，`rpc-ui` 会挂载 `createModelJobWidgetAuthor`/`CaptionWriter` 触发额外小模型调用。
> 4. **Runtime Model Discovery 延后**（`sdk.ts:3628-3630`）：无 deferred pattern 时延后到后台刷新。
> 5. **Usage Reserve 回退策略变化**（`sdk.ts:3897`）：普通 `rpc` 直接回退，`rpc-ui` 受 `usageReservePolicy` 约束。
> 6. **系统提示词 `tui.reactions` 注入**（`sdk.ts:5070`）：开启配置时主 Agent 提示词会注入 reactions 指引（尽管 `tuiTranscript` 为 `false`）。
>
> 此外，所有 RPC 模式还会调用 `applyProtocolDefaults("rpc", settingsInstance)`（`main.ts:1953`），软锁定 **38 项** 协议中性默认配置（Advisor 8 项、Memory 2 项、Session `tier.advisor` 1 项、Task/Subagent/Isolation 26 项、`async.maxJobs` 1 项；用户显式配置优先）。

### 2.2 代码规模与架构定位鸿沟（一手 LOC 基线）

在上游 `can1357/oh-my-pi@5aef6af1` 中，`omp tui` 并非薄命令行封装，而是一套 **自研响应式 JSX 双后端富工作台**：

| 源码模块（`can1357/oh-my-pi@5aef6af1`） | TS/TSX 文件数 | 物理 LOC | 角色说明 |
|---|---:|---:|---|
| `packages/tui/src` | 171 | 37,299 | 响应式 JSX 框架 + 双后端（Term 41 Painters / 8 Widgets；Native TSP Reconciler）+ 流式 Markdown/LaTeX/Mermaid/Kitty/Sixel |
| `packages/wire/src` | 9 | 3,746 | TSP v1（52 种语义节点 `TSP_KINDS`）+ Collab 协作契约 |
| `packages/coding-agent/src/ui` | 471 | 119,848 | 90 个浮层/弹窗/选择器（39.3k）、174 样式（25.9k）、38 工具 Presenter（14.1k）、Transcript/Figures（10.3k）、8 个全屏应用（8.2k）、Composer/Vim（8.0k）、HTML Form/Booldeck（3.7k）、12 Dock HUD（2.8k）、29 段状态栏（2.2k） |
| `packages/coding-agent/src/modes`（仅交互 TUI 部分） | 141 | 56,037 | `interactive-mode.ts`（单文件 **8,472 LOC**）+ 25 个控制器（23,274 LOC）+ 71 个 ViewModel（7,563 LOC） |
| **纯交互 TUI 核心小计** | **792** | **216,930** | **交互工作台本体** |
| 直接配套支撑层（`slash-commands` 8.2k + `autocomplete` 6.9k + `job-widgets` 2.8k + `keybindings` 1.4k） | 79 | 19,369 | 95 内置命令、7 域 `@` Mention 引擎、103 项快捷键、异步任务 Widget |
| **交互 TUI 全栈合计** | **871** | **236,299** | 占 `coding-agent/src`（834.6k）之 **23.4%**（不含 `tui`/`wire`） |
| **对照：`packages/coding-agent/src/modes/rpc/`** | **28 `.ts`**（27 手写 + 1 生成） | **14,602**（12,412 手写 + 2,190 生成） | 78 条 `RpcCommand`、35 种 `RpcAgentEvent`、13 种 `ExtensionUIRequest`、Protocol v2 分块；**仅为 TUI 栈的 ~6.2%** |

> [!NOTE]
> **事实澄清（关于 Canvas 与 QML）**：在当前 HEAD (`5aef6af1`) 中，上游仓库**不存在 Qt/QML 窗口或 QML 渲染器**。`packages/tui` 中的 `<canvas>` 是用于承载旧式按行输出 ANSI 字符的逃生舱原语（`ExtensionRows`）；富可视化实际由 TSP/Tern 原生表面、HTML `<form>` / `<booldeck>`、Transcript Figures（SVG/表转图/Embed/QR）与 8 个全屏 TUI 应用承担。

---

### 2.3 七大维度逐项欠缺矩阵

#### 维度 1：工作模式、自治流控与高级编排

| 功能 | `omp tui` 能力 | `omp --mode rpc-ui` 现状 | 源码 / 上游 Issue 证据 |
|---|---|---|---|
| **Plan Mode（只读规划 + 审阅审批）** | `/plan`、`Alt+Shift+P`、`/plan-review`；结构化章节审阅、行级批注、批准并压缩/直接执行/带反馈打回/切换执行模型 | ❌ **完全缺失**：无 `set_mode` 命令、无 Plan 审阅/批准协议、`get_state` 无 mode 字段（即使配置启动即 Plan，宿主也无法审批退出） | `builtin-modes.ts:331,350`；Open `#5380`、Open PR `#22892` |
| **Vibe Mode** | `/vibe` 切换直连持久 fast/good Worker 导演模式 | ❌ **完全缺失**：`handleTui`-only，无 RPC 命令 | `builtin-modes.ts:358`、`interactive-mode.ts:5735` |
| **Precise Mode** | `/precise` 偷工减料自动续跑修正 | ❌ **完全缺失**：`handleTui`-only，无 RPC 命令 | `builtin-modes.ts:373`、`interactive-mode.ts:5879` |
| **Goal / Guided Goal** | `/goal`、`--goal` 与 `/guided-goal` 需求采访建目标 | ⚠️ **部分支持**：有 `goal` RPC（`get/create/resume/pause/drop`，自动续跑须配置 `goal.continuationModes` 含 `"rpc"`）；但拒绝 `--goal` CLI 参数，**缺失 `/guided-goal` 采访流** | `main.ts:1907`、`rpc-mode.ts`、`builtin-modes.ts:412` |
| **Loop 模式** | `/loop` 支持次数/时长/`--while`/`--until` 门控循环 | ❌ **完全缺失**：计数与定时自动提交完全耦合在 `InteractiveMode` | `builtin-modes.ts:420`、`interactive-mode.ts:3224-3320` |
| **全局暂停闸门 `/pause`** | 冻结主/子 Agent 与 Advisor，展示全屏暂停态与未 settled 计数 | ❌ **完全缺失** | `builtin-control.ts:163`、Open `#17371` |
| **定时提示 `/schedule`** | 按时长/时刻/限流重置时刻定时发送 Prompt | ❌ **完全缺失**（`PromptScheduler` 未经 RPC 暴露） | `builtin-session.ts:422`、Open `#22464` |
| **高阶工作流命令** | `/tan`（支线后台分身）、`/omfg`（锻造 TTSR 规则）、`/cleanse`（并行诊断修复看板）、`/annotate`、`/review`、`/green` | ❌ **全面缺失**：均为 `handleTui`-only 或捆绑自定义 TUI 应用 | `builtin-lifecycle.ts:663-679`、`custom-commands/bundled/` |

#### 维度 2：设置、供应商/模型管理、用量配额与凭据

| 功能 | `omp tui` 能力 | `omp --mode rpc-ui` 现状 | 证据 |
|---|---|---|---|
| **全量 Settings 读写与 Schema** | `/settings` 10 页全屏设置（697 项设置注册表）、实时预览、`settingsApproval: true` 允许审阅后改 `cfg://` | ❌ **零通用读写 API**：无 `get_settings`/`set_settings`/`get_settings_schema`；`settingsApproval: false` 禁止写 `cfg://`；仅监听磁盘 `config.yml` 热更新（`main.ts:2696`）和少量会话级临时覆盖 | `main.ts:2248, 2696`、`docs/rpc.md` |
| **供应商、模型角色与预设管理** | `/setup` 向导、Model Hub 角色指派（default/smol/slow/plan/commit 等）、`/modelpreset` 交互管理、API Key 配置、自定义 `models.yml` 编辑 | ⚠️ **仅会话级切换**：提供 `get_available_models`/`get_model_picker`/`set_model`（不持久化）/`cycle_model`/`set_thinking_level`/`set_fast_mode`/`set_slow_mode`；**缺失** `get_providers`、`set_api_key`、`get/set_model_roles`、结构化 preset CRUD | `rpc-mode.ts`、`wire/commands.ts` |
| **OAuth 登录 / 登出与账号绑定** | `/login`、`/logout`、`/session pin` 单会话固定账号 | ⚠️ **受限支持**：提供 `get_login_providers`/`login`/`get_logout_accounts`/`logout`，但 **`login` 硬性拒绝 `secret: true` 输入及授权 URL 前的交互输入**（`riskAcknowledgement` 除外）；缺失结构化账号固定 API | `rpc-mode.ts:3219-3260` |
| **用量配额、重置积分与 Context 构成** | `/usage` 多 Provider 5h/1d/7d/mo 进度条与重置核销、`/context` 逐条 Token 拆解浏览器、`/stats` 仪表盘 | ❌ **无结构化 RPC**：仅有单会话 `get_session_stats`；`/usage` 与 `/context` 仅能走文本 `command_output`；`/stats` 是在 Worker 内起本地 HTTP 服务吐 URL | `builtin-session.ts:581, 607, 727` |
| **Secrets 与密钥保护** | `/secrets`（隐码管理）、粘贴疑似密钥自动拦截为 ephemeral chip 或 `@s:<name>` | ❌ **完全缺失**：无 Secrets CRUD RPC，无粘贴拦截 | `builtin-session.ts:409`、`input-controller.ts:212` |
| **Skills / Hooks / MCP / Plugins / Marketplace 管理** | Extension Control Center、交互式 Plugin/Skills 市场、MCP 添加向导、热启用/禁用 | ❌ **无结构化管理 RPC**：仅可通过文本 slash command 执行部分子命令；编辑外部 MCP 配置后须重启 RPC 进程；MCP OAuth 自动弹窗处理器在 `rpc`/`rpc-ui` 下**未安装** | `docs/rpc.md:1367`、`helpers/mcp.ts:402-410` |

#### 维度 3：95 个内置 Slash Commands 的真实可用性断层

经双路独立解析 `packages/coding-agent/src/slash-commands/builtin-*.ts`（8 个文件，95 个内置命令，另加 3 个捆绑自定义命令 `/annotate`/`/review`/`/green`），并与 `rpc-mode.ts:2261-2377` 交叉核验：

```mermaid
flowchart LR
    A["95 个内置 Slash Commands"] --> B["44 个仅 handleTui (46.3%)"]
    A --> C["39 个双实现 handle+handleTui (41.1%)"]
    A --> D["12 个纯 handle (12.6%)"]
    B --> B1["直接发 prompt 会原样透传给 LLM"]
    B1 --> B2["11 个有上游专用 RPC 替代<br/>(/goal /new /clear /resume /btw /branch /fork /tree /login /logout /live)"]
    B1 --> B3["约 30 个彻底无对等 RPC<br/>(/plan /vibe /precise /loop /settings /setup /secrets /schedule /git /skills /collab /pause 等)"]
    C --> C1["走 executeAcpBuiltinSlashCommand<br/>退化为纯文本 command_output"]
    C1 --> C2["部分子命令显式拒执行<br/>(/advisor configure, /todo edit, /mcp unauth|reconnect 等)"]
    C1 --> C3["无参选择器退化 + 本地 OS 旁路副作用<br/>(/trace /stats 启本地 HTTP, /mcp reauth 弹本机浏览器)"]
    D --> D1["文本可执行，但 RPC SlashCommandRuntime<br/>缺失 warn/report/notifySessionPinChanged 回调"]
```

- **陷阱 1（静默污染对话）**：44 个仅 `handleTui` 命令在 `executeAcpBuiltinSlashCommand` 中返回 `false`（`acp-builtins.ts:46`），若 GUI 不在前端拦截并映射，直接送进 `prompt` 会被当作普通文本发给大模型！
- **陷阱 2（"含 `handle` ≠ 等价可用"）**：`rpc-mode.ts:2302-2338` 构造的 `SlashCommandRuntime` 省略了 `warn`、`report`、`keepTurnOpenUntilIdle`、`notifySessionPinChanged` 四个回调；`/advisor configure`、`/todo edit|expand|collapse`、`/mcp notifications|unauth|reconnect`、无参 `/marketplace` 显式报错拒绝；`/trace` 和 `/stats` 直接在 Worker 进程内拉起本地 HTTP 端口仅返回 URL 字符串，对远程/容器宿主不可直达。

#### 维度 4：`ExtensionUIContext`（35 项成员）与扩展 UI 生态断层

逐项核对 `extensibility/extensions/types.ts:424-601`（精确 35 项成员）与 `modes/rpc/rpc-mode.ts:1865-2067`：

| 支持等级 | 数量 | 具体成员 | `rpc-ui` 真实行为与隐患 |
|---|---:|---|---|
| **✅ 完整 / 准完整支持** | 7 | `supportsEditor`, `select`, `confirm`, `input`, `formDialog`, `notify`, `setStatus`, `setEditorText` *(共 8 项中 `editor` 缺 timeout)* | `select`/`confirm`/`input` 走请求-响应；`formDialog` 默认开启发整张 HTML `<form>`（超协商帧长拒发，非法数据直接失败无重试轮次）；`input` 透传 `secret?: boolean` 但未与宿主协商掩码能力 |
| **⚠️ 条件开启 / 行为降级** | 6 | `editor`（无 wire timeout）、`askDialog`（需先发 `set_ask_dialog` 才非 `undefined`）、`setWidget`（仅 `string[]` 发帧，**组件工厂函数静默丢弃**）、`setTitle`（默认 no-op，须设 `PI_RPC_EMIT_TITLE=1`）、`pasteToEditor`（退化为 `setEditorText` 无原子芯片）、`theme`（启动静态只读，`watch: false`） | 任何使用 JSX/TUI 工厂函数注册底部/上方 Widget 的扩展在 `rpc-ui` 下静默消失 |
| **❌ 缺失并触发回退降级** | 3 | `approve?`、`declinableFormDialog?`、`searchSelect?` | ① 工具审批回退到 `select(approval: true)`，**线缆缺 `toolCallId`**（`#22135`/`#22870`），宿主难以绑定工具卡片；② MCP Elicitation 回退 `formDialog`，**无法区分用户主动 Decline 与关闭窗口 Cancel**；③ `searchSelect` 退化为 `select`+`input` |
| **❌ 彻底不可用 / No-op / 报错** | 18 | `custom()`, `composer`, `setFooter`, `setHeader`, `setWorkingMessage`, `onTerminalInput`, `addAutocompleteProvider`, `getEditorText`（恒返 `""`）, `getAllThemes`（恒返 `[]`）, `getTheme`（恒返 `undefined`）, `setTheme`（**报错不支持**）, `rerenderMessage`, `refreshTranscript`, `getLinkClicksAvailable`（恒 `false`）, `getToolsExpanded`/`setToolsExpanded`, `openTerminal?`, `timeoutStartsOnPresentation?` | 服务端超时从**发帧瞬间**即开始倒计时而非弹窗展示时刻；扩展的自定义浮层、Composer 键位拦截、Footer/Header 与主题切换全面失效 |

此外，`ExtensionAPI` 的 9 类 UI 注册点（`registerMessageRenderer`、`registerAssistantThinkingRenderer`、`registerAssistantTextRenderer`、`registerTranscriptPresenter`、`registerLinkScheme`、`registerComposerShape`、`registerShortcut`、`registerTool` 自定义 TUI 渲染钩子、`HookUIContext.custom`）在 `rpc-ui` 下均无法跨进程透传到前端渲染。

#### 维度 5：交互编辑器、快捷前缀与多模态输入

- **前缀语法缺失**：TUI 的 `!`/`!!`（Bash）、`$`/`$$`（Python Eval）、`?`（快捷 `/btw`）全在 `input-controller.ts` 解析；RPC `prompt` 不解析任何前缀，宿主须自行识别并改调 `{ type: "bash", excludeFromContext }`（且无法开 PTY），而本地 Python Eval（`$`/`$$`）在上游 RPC 中**完全没有对应命令**。
- **高级编辑与引用引擎归零**：TUI 的 8,035 LOC 原子 Composer（5 模式 Vim 状态机 2,017 LOC、103 项可配置快捷键、7 域 `@`/`^`/`#` Mention 引擎 + 12 个数据源、5 个 Magic Keywords、大粘贴自动折叠/落盘 `local://paste-N.md`、剪贴板结构化富文本、`$EDITOR` 外部编辑）在 `rpc-ui` 中均需客户端重写或放弃（上游 RPC 仅提供了词预测 `predict_word*` 和完整的 Steer/Follow-up/队列控制命令）。
- **多模态缺口**：`prompt`/`steer`/`follow_up` 支持 base64 `images`，但**暂不支持 `audios`/`videos` 入参**（Open PR `#22571`）；语音仅支持独立的 `live_*` / `dictation_*` 子协议。

#### 维度 6：视觉渲染层、38 工具 Presenter 与 8 个全屏 TUI 应用

`rpc-ui` 仅输出结构化事件与原始工具 `{content, details}`，以下 TUI 视觉体验完全需要客户端从零构建：
- **38 个内置工具专属 Presenter**（14,130 LOC）：`read`/`write`/`edit`/`apply_patch` 彩色行内 Diff 与连续 Read 分组、`bash` 的 **ShellViz 管道轨迹可视化**、`task`/`wait`/`vibe` 嵌套子代理进度树、`ast_grep`/`lsp`/`todo`/`ask`/`web_search`/`github`/`gitlab`/`memory`/`debug`/`autoresearch` 卡片等；
- **富媒体与流式质感**：Thinking 计时折叠与 `tok/s`、流式 Markdown 暂留未闭合表格、LaTeX、Mermaid、SVG、数值表转图表、29 段状态栏与 12 个 Dock HUD；
- **8 个内置全屏 TUI 应用**（8,178 LOC）：Git 分屏 Diff 暂存提交、Autoresearch Dashboard、Live Voice Visualizer、Shell Visualizer Inspector、Log Viewer、PS Top、Raw SSE Inspector、Protocol Probe，以及 `/collab` 实时协作与 `/record` 录屏回放。

#### 维度 7：多会话管理、并发安全与传输层运行时陷阱

- **历史与跨会话索引缺口**：`get_messages`/`get_messages_page` 返回的是压缩后视图，上游无未压缩全量历史 API（`get_transcript`）且无跨项目会话目录索引与全文搜索；`navigate_tree` 遇可重答 `ask` 直接报 `ask_reanswer_unsupported`。
- **并发与资源墙**：单个 RPC 进程仅服务一个活跃会话，无跨进程会话 `.jsonl` 写者互斥锁（多 Tab 打开同一会话会静默分叉）；`switch_session` 跨目录切换不发 `cwd` 变更事件；每进程 ~200–345 MB 内存且 Windows 冷启慢。
- **传输协议边界**：仅支持 stdio（无原生 HTTP/UDS，Open `#9846`）；1 MiB 物理帧 / 64 MiB 逻辑帧 / 128 MiB 磁盘 Spool 上限，单个 ~21 MB 大工具输出在实测中仍可能触发 Spool 超限导致进程 `exit(1)`（Open `#22690` / PR `#22692`）；`set_event_filter` 的 `messageUpdates: "delta"` 不作用于 `subagent_event`。

---

## 3. 行业实证剖析：两大社区 GUI 项目的真实代价与踩坑记录

本轮对两个最活跃的外部开源桌面客户端源码做了全量解剖，其结果高度一致地验证了第 2 节的源码诊断：

| 对比维度 | [`nornzach/oh-my-pi-gui`](https://github.com/nornzach/oh-my-pi-gui) (`v1.5.0`) | [`the-snowpear/omp-studio`](https://github.com/the-snowpear/omp-studio) (`v0.2.18`) |
|---|---|---|
| **与上游 `rpc-ui` 的真实关系** | **立项 48 小时即放弃「不改 Core」**：虽仍传 `--mode rpc-ui`，但运行的是深度 Fork 的 `nornzach/oh-my-pi` 单文件 Sidecar（绝不回退系统 `omp`） | **彻底弃用 `rpc` / `rpc-ui`**：子模块软分叉，新增第六模式 `--mode studio-host`（`main.ts` 归为 `isInteractive: true`） |
| **Core 层改造体量** | `modes/rpc/` 从 27 文件 / 12,412 LOC / **78 命令** 膨胀至 65 手写文件 / 29,255 LOC / **253 唯一命令**（**+175 命令 / +16,843 LOC**，18 种 UI 请求；GUI 消费 234 唯一命令） | `omp-patch/overlay/` **486 文件 / 110,382 LOC**（生产 72,204 LOC / 133 Services）+ **4 组 Seam Patch 改 253 个上游文件（20,576 diff 行，横跨 TS / Python / Rust）**，暴露 **441 个唯一能力** |
| **通信传输与一致性** | stdio NDJSON v2 分块 + 32ms `EventBatcher` + `F-OWN` 锁 + `F-UI-ORIGIN` 回源 + 偷窥 `get_state` 修正 `cwd` | Named Pipe（Windows SID/icacls 独占 ACL）/ UDS + 4B 长度前缀二进制帧 + 一次性 Token + HMAC Hello + `runtimeEpoch` + `CommandLedger`（`outcome_unknown` 围栏） |
| **进程模型与资源代价** | **1 Tab = 1 进程**（~120 MB 二进制 / ~200 MB RAM），被迫自建 `deferStart` + `WarmSpare` 热备池抗 Windows 数十秒冷启 | **1 常驻会话 = 1 进程**（~345 MB `omp.exe` + ~160 MB `.node`），探针超时拉至 30–40s；进程内建 3m 睡眠 / 5m 回收 `AgentSession` |
| **即便改了 Core 仍被迫做的 Host 旁路自研** | `SessionIndex`（直扫 JSONL）+ SQLite FTS5 `ConversationIndex`；AST 直写 `models.yml`；独立拉 `omp stats --no-open` 正则抓端口；stderr 正则兜底 `--model @default`；`node:fs` 工作区 + 手写 `.gitignore`；Electron `WebContentsView` + 1px 离屏保活 BrowserHost | `session-catalog` + `session-archive-reader`（3.9k LOC）；`models.yml` AST + 6,503 条离线目录（2.9k）；**12 来源 `omp-discovery` 磁盘复刻（4.9k）**；直读 `stats.db` + 内嵌 `omp stats`；Desktop 直调 Git/GitHub/GitLab（1.7k）；Time Travel 快照（1.2k）；冷态 `@` BFS 搜索；SSH/WSL/Web 远端 Host |
| **项目总代码体量** | GUI `src/` **995 文件 / 308,911 LOC**（生产 243,760 + 测试 65,151）；**剥离 5 语种 i18n（45.3k）与 Bots/Scheduler（49.1k）后，核心工作台 + Core Fork 生产代码约 ~166K LOC** | 全仓 **3,095 文件 / 628,145 LOC**（生产 **457,750** + 测试 **170,395**），其中 `apps/renderer` 占 53.3%（334.9k）、`overlay` 占 17.6%（110.4k）、`apps/desktop` 占 11.2%（70.5k） |
| **投入周期与节奏** | 4.3 个月（132 天），435 人类 commits（主作者占 94%），高频 4–5 路并行 AI Agent 开发 | 4 个月（129 天），824 commits（主作者占 96%），高频 AI 辅助开发 + 严格自动化架构门禁 |
| **依然残留的降级 / 放弃项** | `/advisor`、`omp git`、`omp cleanse` 与复杂 `custom()` 退回嵌入式 PTY/`xterm.js`；`customView` 仅支持 5 种布局节点且深 ≤ 12/行 ≤ 64；~37 条命令/子命令仍走 `/cmd` 文本转发 | 明确放弃 `ctx.ui.custom()`、`ctx.ui.composer`、全部非阻塞扩展 UI（`setWidget`/`setFooter`/`setHeader`/`setStatus` 等）、`/copy`、`/collab`/`/join`/`/leave`；无 `.handle` 命令抛 `TERMINAL_REQUIRED` |
| **上游升级维护税** | 每次跟上游须手工解 6,934 行 `rpc-mode.ts` 与 4,669 行 `rpc-types.ts` 冲突、重编多平台 120 MB Sidecar 与 `pi-natives` | **4 个月扛 14 次上游迁移（平均 9 天一升）**，单次 `omp:verify:patches` 耗时 **15–25 分钟**，同步 86 个协议镜像文件、重编 500 MB Bun/Rust 产物，积累 1,198 处旧端兼容分支 |

> [!TIP]
> **行业实证的核心启示**
> 1. 两个独立团队几乎在同一周（2026 年 8 月初）启动，最终殊途同归地证明：**上游 `omp --mode rpc-ui` 无法承载完整桌面工作台**。
> 2. `oh-my-pi-gui` 的内部规划文档（`plan/16-agent-rpc-extensions.md:4, 235-249`）亲自点破了关键事实：**它 Fork 出来的 +175 条 RPC 命令中，绝大多数本质上只是对 `@oh-my-pi/pi-coding-agent` 既有导出类方法的薄壳包装！** 这直接指明了比「Fork `rpc-ui`」和「253 文件 Seam Patch」更优的第三条路（见第 5 节）。

---

## 4. 议题二深度拆解：还原 `omp tui` 需做哪些开发？成本几何？

### 4.1 必须完成的六大开发工作包（WBS）

若坚持以 `--mode rpc-ui` 为底座去还原与 `omp tui` 对等的桌面体验，工程量由以下 6 个不可或缺的工作包构成：

| 工作包 | 核心开发内容 | 关键技术难点 | 典型生产 LOC 量级 |
|---|---|---|---|
| **WP1：进程池、协议封装与多会话一致性底座** | Per-Session Sidecar 生命周期、延迟拉起与 `WarmSpare` 热备、跨 Tab 会话写者锁（`F-OWN`）、跨 Tab 交互回源路由（`F-UI-ORIGIN`）、Protocol v2 分块重组、32ms 事件批处理、背压与断线状态对账、`cwd` 漂移同步、Windows 进程树清理与冷启探针 | Windows 数十秒冷启与管道竞态、128 MiB Spool 爆栈兜底、断线后“已接受但结果未知”的幂等恢复 | **8K – 18K LOC** |
| **WP2：冷态磁盘旁路基础设施** | 直扫 `~/.omp/agent/sessions/**/*.jsonl(.gz)` 建目录索引与 SQLite FTS5 全文检索；`models.yml`/`config.yml` 保真 YAML AST 读写；复刻 12 来源磁盘配置发现（Skills/Plugins/MCP/Agents）；集成 `omp stats --no-open` / `stats.db`；工作区文件浏览与 `.gitignore` 过滤 | **与上游私有落盘格式强耦合**（如内部 bookkeeping 消息类型、fork 头、模型 Schema 优先级），上游变动易引发静默失准 | **10K – 20K LOC** |
| **WP3：Core 能力缺口补齐层**（仅 `rpc-ui` 路线必做） | **被迫 Fork `oh-my-pi`** 扩展 100–180 条 RPC：Settings Schema/读写、Model Roles/Presets/API Key/Secrets、Usage/Reset Credits/Context Report、未压缩 `get_transcript_page`、Plan/Vibe/Precise/Loop/Schedule/Pause 状态与审批、Skills/Hooks/MCP/Plugins/Marketplace 管理、Approval 附 `toolCallId`、Declinable Form、Eval (`$`/`$$`) | 与上游 `rpc-mode.ts`/`rpc-types.ts` 持续冲突；需维护跨平台 Bun 单文件编译与 `pi-natives` 原生插件发版流水线 | **15K – 30K LOC**（若走 `studio-host` 软分叉则飙升至 72K+） |
| **WP4：流式对话、富媒体与 38 工具可视化渲染** | 虚拟滚动 ChatStream、流式增量 Markdown/GFM/代码高亮/KaTeX/Mermaid/SVG、Thinking 计时折叠、**38 个内置工具专属卡片**（词级/分屏 Diff、连续 Read 分组、Bash ShellViz 轨迹、Subagent 树）、29 段可配置状态栏与 12 类 Dock HUD、多主题与暗亮切换 | 流式高频 Token 渲染帧率（需 delta 投影与合并防主线程卡顿）、工具 `{content, details}` 非正式契约适配 | **25K – 45K LOC** |
| **WP5：高阶输入器与 Slash / Mention / 队列系统** | 富文本原子 Composer（图片/大粘贴折叠/脱敏密钥 Chip）、7 域 `@`/`^`/`#` Mention 引擎（冷态+热态合并）、95 条 Slash 命令前端拦截/分类/路由表与动态参数补全、`!`/`!!`/`$`/`$$`/`?` 前缀解析、Steer/Follow-up/队列编辑与撤回、可定制快捷键（可选 Vim 模式）、语音/词预测集成 | 正确拦截 44 个 `handleTui`-only 命令防透传 LLM、处理运行中流式插入与队列回撤竞态 | **15K – 30K LOC** |
| **WP6：管理面板、交互弹窗、全屏工具与 PTY 兜底** | 10+ 页 Schema 驱动设置中心、Model Hub 与 OAuth 向导、可视化 Session Tree / Fork / Rewind、Agent Hub & DAG、Approval / Rich Ask / HTML `<form>` & `<booldeck>` / Plan Review 弹窗、Extension/MCP/Skills/Memory/Security 面板、Git Diff/PR 面板、**嵌入式 PTY/`xterm.js` 兜底逃生舱** | HTML 表单与 `<booldeck>` 完整校验兼容、多弹窗排队与超时同步、受限终端扩展的无缝降级 | **45K – 80K LOC** |

### 4.2 三档还原目标的工程成本量化测算

结合上游 TUI（236K LOC）、`oh-my-pi-gui` 核心（~166K 生产 LOC）与 `omp-studio`（458K 生产 LOC）三组一手锚点，给出三档目标的成本区间：

| 还原档位 | 功能覆盖度 | 路线前提 | 预计生产代码量 | 传统工程团队估算 | 高密 AI 辅助（1–2 资深工程师） | 长期维护税（跟随上游迭代） |
|---|---|---|---:|---|---|---|
| **L1：核心可用工作台** | ~45%–55%（对话流、主流工具卡、基础模型切换、会话切换/树、审批/Ask/HTML 表单、队列/Steer、基础 Bash） | **不改 Core**（原生 `rpc-ui` + 轻旁路） | **35K – 60K LOC** | **6 – 10 人月** | **6 – 10 周** | 低（每月 0.5–1 人天适配新工具/事件与 JSONL 变化） |
| **L2：主流 TUI 对等工作台** | ~80%–85%（补齐 Settings GUI、Provider/Role/Preset、Usage、Plan/Vibe/Goal/Loop、Skills/MCP/Plugins、Agent Hub、Git/Diff、PTY 兜底） | **若走 `rpc-ui` 必须 Fork Core**；改走 SDK 方案可免 Fork | **120K – 170K LOC** | **20 – 32 人月** | **3 – 4.5 个月** | Fork 路线：**高**（每月 2–4 人天解冲突+重编多平台 Sidecar）；SDK 路线：**中低**（每月 1–2 人天适配导出变更） |
| **L3：准全量语义等价 + IDE 外设** | ~90%–95%（全量 560+ 设置、Selective Commit、Time Travel、托管浏览器、Computer Use、远端 SSH/WSL/Web） | 软分叉 Overlay + 上游内核 Seam Patch（如 `omp-studio`） | **250K – 450K+ LOC** | **50 – 90 人月** | **4 – 6+ 个月** | **极高**（每 1–2 周一次迁移小型里程碑 + 跨平台 Bun/Rust 全编与回归） |
| **100% 绝对无损原生等价** | 100%（含任意扩展 `ctx.ui.custom()`、`composer`、`setHeader`/`setFooter`、全部 8 个全屏 TUI 应用原生化） | **无纯 GUI 路径可达** | N/A | 不可行（终端组件模型异构） | 仅能靠嵌入式 PTY 兜底接近 98% | — |

---

## 5. 五大架构路线对比与推荐方案

### 5.1 备选架构拓扑对比

```mermaid
flowchart TB
    subgraph S1["方案 A/B: 原生 rpc-ui (+旁路)"]
        UI1["Desktop / Web UI"] --> H1["Host 进程池 + 磁盘旁路"]
        H1 -->|"stdio JSONL (78 cmds, 1:1 进程)"| R1["上游 omp --mode rpc-ui"]
    end

    subgraph S2["方案 C/D: Fork rpc-ui / studio-host"]
        UI2["Desktop / Web UI"] --> H2["Host + 旁路 + 协议镜像"]
        H2 -->|"253 RPC / 441 Bridge 能力 (1:1 进程)"| R2["魔改 Fork / 253文件 Patch 二进制"]
    end

    subgraph S3["方案 E (推荐·v2 压测修订): 零 Fork 官方 SDK 编译薄 Worker"]
        UI3["Desktop / Web UI"] --> H3["控制面 / Host (进程池、租约、UI 路由)"]
        H3 -->|"自有强类型 IPC / UDS / Named Pipe"| W3["受管编译 Worker (1 活跃会话 = 1 OS 进程)"]
        H3 -->|"冷态只读目录/配置查询"| C3["无状态只读 Worker / 宿主只读层"]
        W3 -->|"直接调用官方导出 API (零 Core Fork)"| SDK["未修改的 @oh-my-pi/pi-coding-agent SDK"]
        W3 -->|"薄编排层 (Plan/Vibe/Precise/Loop)"| SDK
    end
```

### 5.2 五大方案多维度决策矩阵

| 评估维度 | 方案 A：纯上游 `rpc-ui` 薄壳 | 方案 B：上游 `rpc-ui` + 宿主旁路 | 方案 C：Fork 扩展 `rpc-ui`（`oh-my-pi-gui`） | 方案 D：软分叉 `studio-host`（`omp-studio`） | **方案 E（推荐）：受管 Bun Worker 嵌入原生 SDK + 按需 PTY** |
|---|---|---|---|---|---|
| **TUI 功能上限** | 低（~35%–40%） | 中（~50%–60%） | 高（~85%） | 极高（~92%） | **高（~85%–90%）** |
| **Core Fork / Patch 税** | 零 | 零 | **高**（+16.8K LOC 魔改核心文件） | **极高**（253 文件 Patch + Rust/Python） | **零**（精确锁官方包版本，不改上游源码） |
| **内存与冷启效率** | 差（1 Tab 1 进程 ~200 MB） | 差（需建热备池） | 差（~120 MB 二进制，~200 MB/Tab） | 差（~500 MB 产物，30–40s 探针） | **中（活跃会话须 1:1 进程隔离防全局单例污染，配合 `deferStart` + 单文件 `bytecode: true` 与冷态只读分离）** |
| **协议与 UI 完整度** | 78 命令、缺 `toolCallId`、128 MiB Spool | 仍受限于 78 命令（缺 Plan/Settings 等） | 253 命令，自有扩展但同步痛苦 | 441 能力 + 强一致账本 | **自有强类型协议**；直接注入完整 `ExtensionUIContext`（含 `approve`/`declinableFormDialog`/`searchSelect`） |
| **冷态能力支持** | ❌ 必须启进程 | ⚠️ 需耦合私有文件格式 | ⚠️ 需耦合私有文件格式 | ⚠️ 仍需 1.5 万行磁盘镜像 | **优**（Worker 直接复用官方 `SessionManager`/`Settings`/`ModelRegistry`/`discover*`，零格式漂移） |
| **首期研发成本（到 L2）** | 达不到 L2 | 达不到 L2 | 高（~166K LOC） | 极高（~458K LOC） | **可控（~100K–140K LOC，省去全套 Fork + 旁路重复造轮子）** |
| **长期可维护性** | 高（但功能天花板低） | 中（旁路格式易漂移） | 低–中（合并冲突重） | 低（9 天一迁重税） | **高**（API 契约测试守卫即可平滑升级） |

> [!NOTE]
> **为什么明确排除 `packages/wire`（TSP / Tern 原生表面协议）？**
> 经核查 `packages/wire/src/tsp.ts` 与 `packages/tui/src/native/`，TSP v1（52 种 `TSP_KINDS`）是 Stencil Labs 专为自家 **Tern 终端模拟器** 设计的 PTY 内带 APC（`ESC _ tsp;...`）表现层镜像协议：它强依赖 TTY 键盘解码与 DA1 探针、未适配扩展直接退化为 ANSI 字符行 `rows`、且只镜像单终端画面而不提供冷态会话/配置/多标签/领域查询。在独立桌面 GUI 中消费 TSP 等同于「重写一个 Tern 终端套壳单进程 TUI」，性价比极低。

---

### 5.3 推荐方案（方案 E）的详细落地设计与风险对冲

#### 1. 为什么方案 E 是 TUI 还原的 ROI 最优解？
核验 `packages/coding-agent/package.json`（500+ 行 subpath `exports`）与 `docs/sdk.md` 确认：官方已将 `createAgentSession`、`SessionManager`、`Settings`、`AuthStorage`、`ModelRegistry`、`AgentRegistry`、`ExtensionRunner`、`createTools` 及 `./session/*`、`./config/*`、`./mcp/*`、`./extensibility/*`、`./plan-mode/*`、`./slash-commands/*`、`./secrets/*`、`./worktree/*`、`./security/*`、`./memories/*`、`./commit/*` 几乎全部核心子路径直接导出。

这意味着：
- **消除 80%–85% Fork 动机**：`oh-my-pi-gui` 被迫 Fork 出来的 Settings Schema、Model Roles/Presets、Usage、完整未压缩 `SessionManager` 历史、Skills/Hooks/MCP/Plugins/Marketplace、Secrets、Foreign Session 导入，在自有 Worker 内均可**直接调用官方原生类方法**，既无需改一行上游代码，也无需在宿主侧手写脆弱的 `models.yml`/`sessions/*.jsonl`/`omp-discovery` 磁盘复刻解析器！
- **单文件编译兼得「零依赖」与「零 Fork」**：通过 `Bun.build --compile`（开启 `bytecode: true`、禁用 `autoloadDotenv/Bunfig/Tsconfig`、固定 `PI_NATIVES_DIR`）将自有薄 Worker + 未修改官方 SDK 编成单文件二进制，既避开裸发 `node_modules` 的冷启动/公证/配置污染陷阱，又无需维护任何上游 Patch 与 Rust 编译链。
- **严守 1:1 活跃进程隔离红线**：经 B 线反向源码压测（详见 §7.2），上游 19.6.1 内核存在 11 处不可绕过的进程级全局单例与 `process.chdir()` 突变，因此活跃并发会话仍须坚持 `1 活跃顶层会话（或至少 1 工作区）= 1 独立 OS 进程`（仅冷态只读查询可共享无状态进程或走只读归档层）。
- **突破 `rpc-ui` 协议硬伤**：宿主自定义协议不再受限于 1 MiB 物理帧 / 128 MiB stdout Spool OOM（`#22690`）、不再因 `login` 拒 `secret: true` 卡死，并能直接向 `setToolUIContext` 注入原生级 `approve`、`declinableFormDialog`、`searchSelect`、`askDialog`、`formDialog`（仅余并发按 `toolCallId` 路由等 ~5 项小缺口，详见 §7.2）。

#### 2. 必须提前识别并化解的 4 个核心风险

| 风险点 | 源码实证根因 | 推荐工程对策 |
|---|---|---|
| **R1：高层交互编排滞留在 `InteractiveMode`** | `AgentSession` 虽持有 `plan-mode/`、`vibe/`、`goals/`、`cleanse/` 状态原语，但 Plan 审批流转、Vibe/Precise/Loop 互斥切换与自动续跑循环仍写在 `interactive-mode.ts`（8,472L）与 `modes/controllers/`（23.3kL）中 | **在自有 Bun Worker 内建设轻量化 Orchestrator 层**，按需逐个复用 `AgentSession` + 子模块原语补齐 Plan 审批 → Loop/Schedule → Vibe/Precise，不碰上游源码 |
| **R2：强依赖 Bun 运行时（`>= 1.4.4`）** | `@oh-my-pi/pi-coding-agent` 依赖 Bun API 与原生插件，无法直接在 Electron Node 主进程 `import` | 保持 **受管独立 Bun Worker 进程** 与主进程/UI 解耦，精确锁定 `@oh-my-pi/*` 版本并隔离依赖轨 |
| **R3：上游子路径导出可能随小版本漂移** | 非根入口子路径 API 演进频率高于稳定根接口 | 建立**集中式 Adapter 防腐层**封装所有 `@oh-my-pi/*` 导入，并配置基于隔离夹具的自动化契约单测与启动探针，在升级依赖时几分钟内定位全部差集 |
| **R4：终端专属扩展与 8 个全屏 TUI 应用不可无损直译** | `ctx.ui.custom()` / `composer` / `setFooter` / `/git` / `/cleanse` / `/debug` 深度绑定终端组件 | **果断划清边界**：主工作台 85% 高频能力做原生 GUI；对上述重终端长尾功能与第三方 `custom()` 扩展，提供**按需拉起的嵌入式 PTY（`xterm.js`）逃生舱**，投入产出比最高 |

#### 3. 场景化选型建议（决策树）

1. **如果你要打造完整的、可持续跟随上游迭代的桌面端 OMP 工作台（L2 目标）**：
   - **强烈推荐方案 E（受管 Bun Worker 嵌入原生 SDK + 自有清晰协议 + 按需 PTY 逃生舱）**。切忌先用上游 `rpc-ui` 起步再被迫陷入「`oh-my-pi-gui` 式 Fork 泥潭」或「`omp-studio` 式 253 文件 Seam Patch 重税」。
2. **如果你只需要一个轻量对话外壳 / IDE 侧边栏插件（L1 目标），且明确接受缺失 Plan 审批、全量 Settings GUI、Vibe/Loop 等 TUI 特性**：
   - **可选择方案 B（原生上游 `omp --mode rpc-ui` + 极简只读旁路）**，零 Bun 集成复杂度；但务必在客户端实现：① 启动即协商 Protocol v2 + `messageUpdates: "delta"`；② 前端静态表拦截全部 44 个 `handleTui`-only 命令防透传 LLM，将其中 11 个转译为专用 RPC、其余显式禁用或引导终端；③ 维护本地会话写者锁与 `cwd` 同步，避免多 Tab 写坏 JSONL。
3. **绝对不建议盲目选择的路径**：
   - ❌ 试图不改 Core、仅凭上游 `--mode rpc-ui` 强行做到与 `omp tui` 100% 功能一致；
   - ❌ 在没有专职 Core 维护团队的情况下采用 `omp-studio` 的全量内核 Seam Patch 路线；
   - ❌ 试图把 `packages/wire`（TSP/Tern）当作独立桌面客户端的通用业务协议。

---

## 6. 附录：关键外部证据索引

- **上游 `can1357/oh-my-pi` (`5aef6af1`, v19.6.1)**：
  - 模式与入口：`packages/coding-agent/src/cli/args.ts:27`、`src/main.ts:317-318, 1858-2770`、`src/sdk.ts:2862-6810`
  - RPC 协议全貌：`packages/coding-agent/src/modes/rpc/rpc-mode.ts`（3,426L）、`rpc-types.ts`（1,055L）、`wire/{commands,events,frames,state,content}.ts`、`rpc-input.ts`、`rpc-frame.ts`、`rpc-output.ts`、`docs/rpc.md`（1,923L）
  - 交互 TUI 与 Slash/UI 契约：`packages/coding-agent/src/modes/interactive-mode.ts`（8,472L）、`src/slash-commands/builtin-*.ts`（95 命令）、`src/extensibility/extensions/types.ts:424-601`（35 项 `ExtensionUIContext`）、`packages/tui/src/`（37,299L）、`packages/wire/src/tsp.ts`（1,765L）
  - 上游 Open Issues / PRs（截至 2026-12-14）：`#5380` / `#22892`（Plan Mode & `get_state.mode`）、`#22135` / `#22870`（审批缺 `toolCallId`）、`#22690` / `#22692`（大结果 Spool 超限 `exit(1)`）、`#22872`（`--wait-async` 在 RPC 失效）、`#22571`（音视频入参）、`#17371`（`/pause`）、`#22464`（`/schedule`）、`#9846`（HTTP 传输）、`#21766`（非 TUI 扩展 API）
- **外部参考项目 A `nornzach/oh-my-pi-gui` (`8797580d`, v1.5.0) + `nornzach/oh-my-pi` (`ae2b0a8f`)**：
  - `sidecar-source.json`、`plan/15-parity-closeout.md:16-25`、`plan/16-agent-rpc-extensions.md`、`src/main/sidecar.ts`、`src/main/sidecar-pool.ts`、`src/main/session-index.ts`、`src/main/models-config.ts`、`src/shared/rpc-types.ts`、`src/renderer/lib/command-registry.ts`
- **外部参考项目 B `the-snowpear/omp-studio` (`be472b3d`, v0.2.18)**：
  - `omp-patch/patches/series.json` & `0001..0004-*.patch`、`omp-patch/overlay/packages/coding-agent/src/studio/bridge-capabilities.ts`、`remote-extension-ui.ts`、`host/worker-supervisor.ts`、`packages/studio-host/src/command-ledger.ts`、`apps/desktop/src/runtime-session.ts`、`apps/desktop/src/single-runtime-worker.ts`、`docs/migrations/omp-19.5.0.md`

---

## 7. 补充专题：剔除纯 TUI 特性后的真实桌面差集 & 两大项目弃用 Bun SDK Worker 的深层根因

> [!IMPORTANT]
> 本节针对两项关键追问追加独立源码深挖，并对 v1 报告中「单 Bun 进程可安全并发多会话」的乐观假设作出**基于上游 11 处源码实锤的严谨纠偏**。

### 7.1 若桌面端完全忽略纯 TUI 专属功能：`rpc-ui` 还缺什么？成本降多少？

#### (A) 可直接划出范围的纯 TUI 专属功能（直接忽略，不计入开发成本）
- **终端渲染与协议层**：`packages/tui` / `packages/wire`（TSP/Tern）、Kitty/iTerm2/Sixel 终端图像协议、ANSI 单元格绘制、OSC 终端通知/铃声/标题、`/record` 终端录屏回放；
- **终端组件型扩展生态**：`ctx.ui.custom()`、`ctx.ui.composer`、`setHeader`/`setFooter`、组件工厂型 `setWidget`、`onTerminalInput`、`rerenderMessage`/`refreshTranscript`、`setWorkingMessage`、9 类 `ExtensionAPI` TUI 渲染钩子；
- **终端重交互与全屏 TUI 应用**：5 模式 Vim 状态机、103 项终端快捷键与 `/hotkeys`、`$EDITOR` 终端挂起、`/debug` 协议探针、`/collab`/`/join`/`/leave`、8 个全屏 TUI 应用（Git TUI / Log Viewer / PS Top / Raw SSE / Protocol Probe / Live Visualizer / Shell Visualizer / Autoresearch）、以及 `modes/settings.ts` 中 30+ 项 `tuiOnly` 视觉开关与 29 段 Powerline 状态栏。

#### (B) 剔除纯 TUI 后，上游 `omp --mode rpc-ui` 对「正常桌面产品」依然实实在在欠缺的 4 类核心能力
换句话说，**即便一丁点 TUI 功能都不做，原生 `omp --mode rpc-ui` 仍远不够撑起一个完整桌面端**：

1. **核心 Agent 工作模式与自治流控（非 TUI 装饰，而是 Agent 能力本体）**：
   - **Plan Mode 全闭环**（进入/退出 Plan、审阅/批准/打回/压缩执行、`get_state` 缺 mode 状态，Open `#5380`/`#22892`）；
   - **Vibe / Precise / Loop / Guided Goal** 模式切换与状态查询；
   - **全局暂停 `/pause`**（`#17371`）与 **定时任务 `/schedule`**（`#22464`）。
2. **桌面设置页与资产管理刚需（原生 `rpc-ui` 几乎空白）**：
   - 全量 **Settings Schema 与读写**（无 `get_settings`/`set_settings`，且禁止 `cfg://` 写入）；
   - **供应商 / API Key / 模型角色（`default`/`smol`/`slow`/`plan`/`commit`）/ 模型预设 / Secrets** 管理；
   - **多 Provider 限流配额、重置积分与 Context Token 构成明细**；
   - **Skills / Hooks / MCP Servers / Plugins / Marketplace** 结构化查询与开关管理（编辑 MCP 配置须重启进程，MCP OAuth 处理器未安装）；
   - `login` 硬拒绝 `secret: true` 及授权 URL 前交互输入。
3. **会话历史、审批精准关联与输入边界（桌面核心交互刚需）**：
   - **未压缩全量历史**（`get_messages` 返回压缩后视图，缺 `get_transcript_page`）、跨项目会话目录与全文检索、不切当前会话的分支克隆（`fork_from` / `cloneBranch`）；
   - **工具审批缺 `toolCallId`**（`#22135`/`#22870`，并发工具调用时无法将审批弹窗精准挂到对应工具卡片）；MCP Elicitation 缺 `declinableFormDialog`（无法区分 Decline 与 Cancel）；
   - 本地 Python Eval (`$`/`$$`) 缺失、`prompt` 不解析 `!`/`!!`、44 个 `handleTui`-only 命令仍须前端拦截防透传 LLM、暂缺原生音视频入参（`#22571`）、`--wait-async` 在 RPC 失效（`#22872`）、大结果 128 MiB Spool 爆栈（`#22690`）。
4. **多会话并发一致性**：
   - 无跨进程 `.jsonl` 会话文件写者互斥锁；`switch_session` 不推送 `cwd` 变更事件。

#### (C) 忽略纯 TUI 后的成本缩减测算
- 砍掉终端扩展兼容、Vim 状态机、29 段状态栏、8 个全屏 TUI 应用、嵌入式 PTY 兜底与 `tuiOnly` 视觉设置后，**整体工程量可下降约 25%–35%**；
- 一个聚焦桌面工作流的主流产品（对话流 + 核心工具卡 + 模型/供应商/设置/会话树/审批/Ask/HTML 表单/Plan/MCP/Skills，不含多语种 i18n、托管浏览器、Bots、定时调度与全功能 Git IDE）：
  - **预计生产代码量**：收敛至 **55K – 95K LOC**（若走零 Fork SDK 编译 Worker，无需再维护 16K–72K Core Fork 与 15K 磁盘格式旁路镜像）；
  - **传统团队**：~10–18 人月；**高密 AI 辅助（1–2 资深工程师）**：~1.5–3 个月。

---

### 7.2 为什么 `oh-my-pi-gui` 与 `omp-studio` 都没有采用「受管 Bun Worker 直连官方 SDK」？

经直接核查 `scratch/oh-my-pi-gui`（`plan/00~23`、`AGENTS.md`、`scripts/build-bundled-omp.ts`、`fork-rpc`）、`scratch/omp-studio`（`omp-patch/README.md`、`docs/architecture*.md`、`docs/releasing.md`、`0001..0004-*.patch`）以及上游 `can1357/oh-my-pi@5aef6af1` 源码，两家项目弃用该路线背后有 **5 个硬核工程根因**（而非疏忽）：

#### 根因 1（最致命、必须纠偏）：单 Bun 进程并发多 `cwd` 活跃会话在上游 19.6.1 源码中明确不安全！
尽管 `docs/sdk.md:98-100` 提到可传独立 `AgentRegistry` 创建多个 `AgentSession`，但实查上游源码发现 **11 处不可绕过的进程级全局单例与状态突变**：

| # | 上游源码硬伤位置（`can1357/oh-my-pi@5aef6af1`） | 同进程并发不同 `cwd` 会话时的真实故障 |
|---|---|---|
| 1 | `packages/utils/src/dirs.ts:285-319` + `session/session-worktree.ts:307-309` + 全仓 35–54 处 `process.cwd()` | `setProjectDir()` 与 worktree 清理在主线程直接调用 **`process.chdir()`**，瞬间污染同进程所有会话的 OS 工作目录 |
| 2 | `sdk.ts:3233-3241` + `extensibility/skills.ts:253` + `capability/rule.ts:427` | 只要 `!options.parentTaskPrefix`（**根本不查 `bindProcessState`**），无条件覆写全局 `activeSkills`/`activeRules` —— **项目 B 启动后，项目 A 的 `skill://` 与 `rule://` 立刻串台泄漏项目 B 私有内容** |
| 3 | `sdk.ts:6672-6703` | 任意主会话 `dispose()` 直接调用 **`AgentLifecycleManager.global().dispose()`** 与 **`shutdownTinyTitleClient()`**，直接打断同进程其他活跃会话的在途请求与子代理 |
| 4 | `config/settings.ts:999-1010` + `sdk.ts:2112-2123` + 118 处全局 `settings.*` | `Settings.init()` 返回缓存单例；即使改用 `Settings.loadIsolated()`，`bindEffects` 按 LIFO 栈让最新会话抢占全进程设置/限流/Provider 开关 |
| 5 | `sdk.ts:1301-1304, 3046-3050, 3228-3231` + `local-protocol.ts:488` | `AgentRegistry.global()` 单 Main 限制；传入私有 registry 会把 `agentLifecycle` 置 `undefined`，且 `local://`/`agent-output` 兜底仍硬读 `AgentRegistry.global()` |
| 6 | `sdk.ts:682` (`Bun.env.EXA_API_KEY = ...`) | 项目 A 的 MCP 发现直接污染全进程 `Bun.env`，泄漏给项目 B 及全部子进程 |
| 7 | `sdk.ts:3240, 3246` + `irc/mesh.ts:6-34` + `mcp/manager.ts:406` | `AsyncJobManager.instance()`（first-wins）、`LocalProtocolHandler`（last-wins）、`agentMesh` / `MCPManager` / `HistoryStorage` 均为进程级硬单例 |
| 8 | `extensions/loader.ts:535-612` + `crates/natives/src/{task,text,prof}.rs` | 用户扩展在同 Bun VM 加载，假设 `process.cwd()` 且不可热卸载；任意扩展未捕获异常或 OOM/Rust panic 一锅端击杀同进程所有会话 |

> **关键结论**：两家项目选择 **`1 活跃顶层会话 = 1 独立 OS 进程`** 不是过度设计，而是被 OMP 内核强约束锁死的唯一安全底线。因此「靠单 Bun 进程省掉多进程内存」在当前上游基线上**不成立**；只有只读/冷态浏览与配置查询可共用无状态进程。

#### 根因 2：桌面端「用户免装 Bun/Node」与 `@oh-my-pi/pi-coding-agent` npm 源码包的 4 个分发暗礁
- **运行时不兼容**：Electron 36/43 主进程是 Node 22，而 `@oh-my-pi/pi-coding-agent` 强锁 `bun >= 1.4.4`（直接使用 `bun:sqlite`、`Bun.spawn`/`Bun.write`/`import ... with { type: "text" }`），无法在 Electron 主进程内嵌入。
- **npm 发的是原始 `.ts`/`.tsx` 源码**：核查 `scripts/ci-release-publish.ts:164-189` 确认，除 `omptype` 外，11 个 `@oh-my-pi/*` 包发布的都是未编译 `.ts`/`.tsx` + 141–152 MB 平台 `.node` 原生叶包。
- **裸打包「受管 `bun.exe` + `node_modules`」的 4 个实锤坑**：
  1. **体积不省反增**：`bun.exe` (~100 MB) + `node_modules` (~180–220 MB 含 152 MB `.node`) + Windows 运行时自动复制 `.node` (+152 MB) ≈ **430–470 MB**，与 `Bun.build --compile` 单文件（~410–500 MB）几乎无差；
  2. **`patchedDependencies` 断层**：上游根级 `package.json` 对 `puppeteer-core` 等打了补丁，打包进二进制时生效，但外部 npm 安装拿不到这些补丁；
  3. **Windows 静默污染主目录**：`packages/natives/native/loader-state.js:129-156` 在 Windows 下从 `node_modules` 加载 `.node` 时会静默拷贝 150 MB DLL 到 `~/.omp/natives/<ver>/`（除非显式隔离 `PI_NATIVES_DIR`）；
  4. **失去 `bytecode: true` 与干净启动隔离**：上游 `compile-binary.ts:77-106` 开启 `bytecode: true`（`omp --version` 从 256 ms 降到 30 ms）并显式关闭 `autoloadBunfig/Dotenv/Tsconfig/PackageJson`；裸跑 `bun worker.ts` 一旦 cwd 落在用户项目下，会自动误读用户项目的 `.env`/`bunfig.toml`/`tsconfig.json`！且数千个 `node_modules` 小文件对 macOS 递归签名公证、Windows 杀软扫描、Ed25519 单文件验签与 SSH 远端零依赖投放均极不友好。

#### 根因 3：两家项目确实撞上了少量「未修改官方 SDK 绝对办不到」的内核真硬伤
虽然两家自定义协议中 **~85%** 本质上都是未修改 SDK 公开 `exports` 原本就能调用的薄壳包装，但有 **~5–10 项真实内核硬伤**确实绕不开改上游源码：
- **两家共同撞上的通用桌面硬伤（集中于 ~5 个文件）**：
  1. **按 `toolCallId` 绑定的工具审批与 `ToolUiFactory`**：上游 `tools/context.ts` 只支持静态单例 `ExtensionUIContext`，`wrapper.ts:559, 619` 忽略 `context?.ui` 且审批 prompt 不带 `toolCallId`；
  2. **不切换当前会话的分支截断克隆**（`copyBranchToNewSession` / `cloneBranch`）；
  3. **Headless GUI 驱动的交互式 Bash PTY**（`bash-pty-selection.ts` 写死仅支持 TUI overlay）；
  4. **嵌套工具（`eval`/`bash` 内）可观测性**与**去界面化的 Plan Review / Ask Reanswer / 限额确认钩子**。
- **各自超出通用需求的产品野心（直接锁死必须深度 Fork）**：
  - `oh-my-pi-gui` 为做 `--chat` 按轮截断 `transformTurnContext`、`renderBlocks` 放开、`backgroundLifecycle: "desktop"`、劫持 `browser` 工具接入 Electron WebView（`setHostedRelay`）、30+ 项 `tuiOnly` 设置标注，最终改了 10 处内核；
  - `omp-studio` 为做 **Rust Computer Use（`crates/natives/src/desktop/*.rs`）**、**Rust Selective Commit（`crates/vcs`）**、IDA/Ghidra/Binja 反编译与 **TUI+GUI 同进程双驱**，直接锁死了必须自编 Rust + 253 文件 Seam Patch。

#### 根因 4：`oh-my-pi-gui` 特有的历史路径依赖与单一后端稳态
- `oh-my-pi-gui` 立项第 1 天在 `plan/04-tech-stack.md:192` 因「Crash coupling」明确否决了进程内嵌入 SDK，选择 `omp --mode rpc-ui`；第 2 天撞上协议墙时，它已建成全套 `SidecarManager`/v2 分帧/`EventBatcher`/`check:protocol` 管线，且仓库嵌套在 `oh-my-pi/packages/gui/` 内；此时在 `modes/rpc/` 追加新文件薄壳并直接复用上游现成的 `compile-binary.ts` 打包管线，比推倒另建第二套 Bun Worker 打包链边际成本更低。

---

### 7.3 综合两项补充后的「最优落地架构」（修订版推荐）

如果**明确忽略所有纯 TUI 特性**、且希望**避开 Fork/Seam Patch 维护税 + 避开裸 `node_modules` 分发坑 + 避开单进程全局单例坑**，综合 ROI 最高的实现形态是 **修订版方案 E（Zero-Fork Compiled SDK Worker）**：

1. **后端形态（零 Fork + 单文件编译）**：
   - 在独立仓库中引入**精确锁版本、零修改的官方 `@oh-my-pi/pi-coding-agent`**（通过统一 Adapter 防腐层封装调用），写一层薄薄的自有 Worker 入口（自有强类型 JSON/二进制 IPC 协议，直接调用官方 SDK 导出覆盖 Settings/Models/Roles/Usage/Skills/MCP/Plugins/未压缩历史/Plan 原语，并在 Worker 内补齐 Plan/Loop/Vibe 的薄编排状态机）；
   - **不要裸分发 `bun + node_modules`**，而是直接用 `Bun.build --compile`（`bytecode: true`、禁用 `autoloadDotenv/Bunfig/Tsconfig`、内嵌官方预编好的 `pi_natives` `.node`、显式隔离 `PI_NATIVES_DIR`）将自有 Worker 编译成**单文件受管二进制**随桌面端分发 —— **零 Rust 编译、零上游代码合并冲突、零用户环境依赖**！
2. **进程隔离模型（严守 OMP 内核红线）**：
   - **活跃执行会话**：严格 **`1 活跃会话（或至少 1 工作区）= 1 独立 Worker OS 进程`**，配合 `deferStart` 懒启动与进程树清理，彻底规避 11 处全局单例与 `process.chdir()` 串台；
   - **冷态浏览路径**：会话列表/归档读取与全文检索走桌面主进程轻量只读层（或单一无状态只读进程），不拉起活跃会话 Worker。
3. **对剩余 ~5 处未改 SDK 真硬伤的务实处理**：
   - 审批缺 `toolCallId`：桌面端可在 Worker 内订阅 `tool_call` 事件与单队列审批关联作为过渡，同时关注/推动上游 Open PR `#22135`/`#22870` 合入；
   - 不需要做 Rust Computer Use、Selective Commit 或 TUI+GUI 同进程双驱，就**坚决不碰上游内核源码与 Rust 工具链**，把长期升级维护税压到最低。

### 7.4 官方 Computer Use 复用核验（零 Rust 改动即可开箱即用）

经核对上游 `can1357/oh-my-pi@5aef6af1`（`packages/coding-agent/src/tools/computer.ts`）与 `omp-studio` 的 Rust 补丁（`0004-studio-extensibility.patch:185-310`）：
- **官方原生完整可用**：`@oh-my-pi/pi-coding-agent` + 官方预编译 `@oh-my-pi/pi-natives-{win32,darwin,linux}-{x64,arm64}` 已自带完整的 `computer` 工具与底层 Rust `DesktopSession`（支持桌面截图、AX 无障碍树读取、键鼠操作、`action: "run"`/`call`/`act`/`expect`/`read_only: true` 与 `/computer on|off`）。采用零 Fork 编译单文件 SDK Worker 时，**无需修改或编译任何 Rust 代码即可 100% 复用官方 Computer Use**。
- **`omp-studio` 改 Rust `crates/natives/src/desktop/*.rs` 的真实原因**：仅是为了在 Studio 内自建实时桌面监看与 AX 元素框选透视画布（增加 `observation_only: bool` 与撤权 `settle()` 屏障）。若不做该独立实时透视画布，完全不必承担 Rust 交叉编译维护税。
