# 全量设计文档（Design）

> 面向 AI Agent 与开发者的精简架构基线。本文件仅描述已落地或已确认的设计约束，不臆测未实现的模块结构。

## 1. 当前架构状态

- **已锁定技术基线**：详见 [ADR-001：核心技术选型锁定记录](../../adr/0001-core-tech-stack.md)（`D1–D7` 已按 `D3-B` 独立受管 Bun SDK 路线 + `v19.6.0` 首个验收基线 + 方案二「配置共用 + 会话隔离」定稿）。
- **当前代码现状**：仓库仍处于绿地阶段，尚无应用源码、`package.json`、`tsconfig.json` 或可执行脚本；**`ADR-001` §三 Windows Bun/SDK 强制探针（P1–P5）已于 2026-12-14 全部实测通过**（见 [步骤 1b 实测报告](../../research/step-1b-windows-sdk-probe-report.md)），当前放行进入步骤 2（S1 原型稿定稿），尚未落地脚手架代码。

## 2. 已锁定架构选型基线（ADR-001）

1. **桌面运行框架与进程模型（`D1-1` / `D2-R2` / `D2-M1`）**：
   - Electron 44/45 薄壳（锁定通过门禁的 45 安全补丁版），**Windows x64 安装包先行**，macOS（`arm64`/`x64`）与 Linux 按同门禁后续开放。
   - **双层本地运行时**：**Node 24 `omp-botd`**（Electron UtilityProcess，**关窗留托盘常驻、彻底退出应用即停止**，Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器）+ **独立受管 Bun（`>=1.4.4`）子进程 `omp-runtime-worker`**（经本机私有 IPC 接入 `omp-botd`，不同工作区与信任域强制分进程隔离，规避 `bindProcessState` 争权）。
2. **OMP 核心集成方案与会话隔离（`D3-B` + 方案二）**：
   - **路线 B（无补丁官方 Bun SDK）**：独立受管 `omp-runtime-worker` 内嵌精确锁定的 `@oh-my-pi/pi-coding-agent@19.6.0` 及 11 个同版本 `@oh-my-pi/*` 与平台预编译 `.node` 叶子包，全部 SDK 依赖封闭在单一防腐层内（严禁进入 Electron 主进程、Node 控制面或 UI）。
   - **配置共用 + GUI 会话独立隔离**：共用 `~/.omp/agent/`（登录、模型、设置、技能、扩展、MCP、Secrets），GUI 会话强制写入 `<guiSessionsRoot>/<encodedDirName>`（防腐层禁用 `createEmptySessionFile` 并显式绑定 `moveTo`/`/wt` 目标目录，杜绝对 TUI 默认目录越界写入）；由 `omp-botd` 持有应用级单会话互斥锁；通过 `SessionManager.forkFrom` 支持「从终端导入」只读拷贝（生成新 `sessionId`，导入前轮次不承诺文件还原）。
   - 直接复用原生引擎对象（`scheduledPrompts`、`userSecretStore`、全 36 家 `authStorage.oauth.login`、`mcpManager`、`SessionManager.forkFrom`、`AgentRegistry`/`AsyncJobManager`、`ExtensionUIContext.approve`），并在桌面控制面自建内置交互编排控制器（`/live` 与 `/collab` 延后至 S1 之后）；序列化发帧前执行大结果工件化防 OOM；**不设 GUI→TUI 切换入口**，`node-pty` + `xterm.js` 仅作 S1-01 普通开发终端。
   - 严禁 Fork/Patch 上游 OMP；能力分层、分批范围与避坑基线见 [v19.6.0 D3-B 能力靠齐、分批范围与工程边界](../../research/v19.6.0-sdk-parity-and-scope.md)。
3. **UI 技术栈与状态管理（`D4-1`）**：
   - React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn；Zustand（UI 切片与热帧缓冲）+ TanStack Query（服务端读模型）+ TanStack Virtual + CodeMirror 6 + xterm.js + React Flow。全系统界面简体中文，变更交付真实浏览器截图。
4. **核心领域划分与数据真相源（`D5-1` / `D6-P1` / `D6-C2`）**：
   - **持久化**：OMP 独占会话 JSONL 写权（`omp-botd` 只读 + 可重建 SQLite 索引）；应用与数字员工数据使用 `omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表，禁用 `payload_json` 业务状态双写；应用及外部渠道凭据经 Electron `safeStorage` 隔离存储。
   - **数字员工**：三层模型（心智 / Worktree 工人+完成门 / 表达）+ 四端口（`WakeIngress` / `LeaseScheduler` / `KanbanGovernance` / `ConnectorGateway`）+ 统一人工收件箱，全部独立在 `omp-botd`。
   - **阶段与首期渠道**：先 `S1`（工作台与 OMP 执行基座）→ 再 `S2`（数字员工闭环与渠道）→ `S3`（多端签名分发）；首期外部渠道锁定 **飞书（长连接）+ GitHub**。
5. **工程化、测试与分发（`D7-2`）**：
   - `pnpm` Workspace + Biome + TypeScript `strict` + Vitest（含 Worker IPC / SDK 防腐层契约与 SQLite 真库用例）+ Playwright 实景截图 + `electron-builder`（NSIS 先行）；应用轨与独立受管 Bun/SDK/`.node` 运行时资源轨独立校验与回滚。

## 3. 模块索引

暂无已落地代码模块。待路线图启动并引入脚手架与源码后，按实际目录结构补充各模块入口路径与职责说明。

## 4. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立初始架构基线与待决策架构项清单 |
| 2026-12-14 | `ADR-001` 定稿（`D3-B` + 方案二） | 锁定 `D1–D7` 全套技术选型、首个验收基线 `v19.6.0`、方案二（配置共用 + GUI 会话隔离 + `omp-botd` 单会话互斥锁 + 砍掉 GUI→TUI 切换）、`/live` 与 `/collab` 延后至 S1 之后，确立 P1–P5 前置探针门禁 |
