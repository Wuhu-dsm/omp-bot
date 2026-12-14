# 全量设计文档（Design）

> 面向 AI Agent 与开发者的精简架构基线。本文件仅描述已落地或已确认的设计约束，不臆测未实现的模块结构。

## 1. 当前架构状态

- **已锁定技术基线**：详见 [ADR-001：核心技术选型锁定记录](../../adr/0001-core-tech-stack.md)（`D1–D7` 已按 `D3-B` 独立受管 Bun SDK 路线 + `v19.6.0` 首个验收基线 + 方案二「配置共用 + 会话隔离」定稿）。
- **当前代码现状**：仓库仍处于绿地阶段，尚无应用源码、`package.json`、`tsconfig.json` 或可执行脚本；**步骤 1b Windows Bun/SDK 强制探针（P1–P5）** 与 **步骤 2 S1 原型定稿（Q1–Q5）** 均已完成，已制定 [全周期开发路线图](../../roadmap.md) 并建立首个进行中 SDD 变更 [`s1-m0-workspace-scaffold`](../changes/s1-m0-workspace-scaffold/proposal.md)，尚未落地脚手架代码。

## 2. 已锁定架构选型基线（ADR-001）

1. **桌面运行框架与进程模型（`D1-1` / `D2-R2` / `D2-M1`）**：
   - Electron 44/45 薄壳（锁定通过门禁的 45 安全补丁版），**Windows x64 安装包先行**，macOS（`arm64`/`x64`）与 Linux 按同门禁后续开放。
   - **双层本地运行时**：**Node 24 `omp-botd`**（Electron UtilityProcess，**关窗留托盘常驻、彻底退出应用即停止**，Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器）+ **独立受管 Bun（`>=1.4.4`）子进程 `omp-runtime-worker`**（经本机私有 IPC 接入 `omp-botd`，不同工作区与信任域强制分进程隔离，规避 `bindProcessState` 争权）。
2. **OMP 核心集成方案与会话隔离（`D3-B` + 方案二）**：
   - **路线 B（无补丁官方 Bun SDK）**：独立受管 `omp-runtime-worker` 内嵌精确锁定的 `@oh-my-pi/pi-coding-agent@19.6.0` 及 11 个同版本 `@oh-my-pi/*` 与平台预编译 `.node` 叶子包，全部 SDK 依赖封闭在单一防腐层内（严禁进入 Electron 主进程、Node 控制面或 UI）。
   - **配置共用 + GUI 会话独立隔离**：共用 `~/.omp/agent/`（登录、模型、设置、技能、扩展、MCP、Secrets），GUI 会话强制写入 `<guiSessionsRoot>/<encodedDirName>`（防腐层禁用 `createEmptySessionFile` 并显式绑定 `moveTo`/`/wt` 目标目录，杜绝对 TUI 默认目录越界写入）；由 `omp-botd` 持有应用级单会话互斥锁；通过 `SessionManager.forkFrom` 支持「从终端导入」只读拷贝（生成新 `sessionId`，导入前轮次不承诺文件还原）。
   - 直接复用原生引擎对象（`scheduledPrompts`、`userSecretStore`、`authStorage.oauth.login` + `getOAuthProviders()` 驱动全部内置登录供应商、`mcpManager`、`SessionManager.forkFrom`、`AgentRegistry`/`AsyncJobManager`、`ExtensionUIContext` 8 类阻塞原语与非阻塞信号），并在桌面控制面自建内置交互编排控制器（`/live` 与 `/collab` 延后至 S1 之后）；序列化发帧前执行大结果工件化防 OOM；**不设 GUI→TUI 切换入口**，`node-pty` + `xterm.js` 仅作 S1-01 普通开发终端。
   - 严禁 Fork/Patch 上游 OMP；能力分层、分批范围与避坑基线见 [v19.6.0 D3-B 能力靠齐、分批范围与工程边界](../../research/v19.6.0-sdk-parity-and-scope.md)。
3. **UI 技术栈、交互定稿与视觉基线（`D4-1` + Q1–Q5 原型定稿）**：
   - React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn；Zustand（UI 切片与热帧缓冲）+ TanStack Query（服务端读模型）+ TanStack Virtual + CodeMirror 6 + xterm.js + React Flow。全系统界面简体中文，变更交付真实浏览器截图。
   - **布局与交互定稿**：单主会话 Antigravity 三栏形态（无底部面板）；右侧全高停靠栏 + 悬浮「概览」浮卡承载 `变更审查`（未提交/分支/会话改动三视角，写操作仅限「未提交」）、`文件微调`、`开发终端`、`/btw` 旁路抽屉、子代理与计划；常规指令由 `/` 面板唤起，开启模式在编辑框底栏以图标胶囊标识，底栏右侧内置 **款式 1 · 环形微仪（Orbital Ring）**（上下文 % + 本会话累计消费 `$`，悬停/点击展示完整窗口、缓存与 Token 明细）；`ExtensionUIContext` 人工问题/审批与 `/plan` 的 `实施此计划？` 锁定在编辑框正上方，独立于聊天滚动区。
   - **双主题视觉基线**：深色采用 OMP 曜石黑 + 全工作台 WebGL2 粒子弧浪（含 2D 回退）与棱镜流光；浅色采用 **方案 E · 纯静光晕无颗粒**；新建会话欢迎页居中展示赛博粒子 + 湿镜反射立体 **π 雕塑 Logo**（去冗长标语）。
   - **多会话内存闭环（Q4）**：历史浏览/审查/微调/普通终端与 `/schedule` 等待期（下沉至 Node `omp-botd` 索引，恢复前对账未决投递意图）均保持 `0` 活跃 Bun Worker；活跃会话按 `cold → starting → hot → draining` 4 态治理（配合独立退出确认与只读隔离标志）+ 30–60 秒安全休眠（至多 1 个空闲热槽）+ 物理内存与 Windows Commit 双指标准入（默认上限 3 活跃 Worker，可配）；IPC 按 `(sessionId, leaseEpoch, workerInstanceId, direction)` 租约与定向序号建模，对齐 `v19.6.0` 全部 **36 顶层事件 + 13 `message_update` 子事件 + 8 类 `ExtensionUIContext` 阻塞交互原语**及非阻塞 UI 信号。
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
| 2026-12-14 | 步骤 2 原型定稿 & 路线图建立 | 回写 Q1–Q5 交互/视觉定稿（Antigravity 三栏、无底栏、深色粒子+浅色方案 E 纯静光晕、π 雕塑、款式 1 环形微仪、Q4 内存闭环、36+13 事件契约），建立 [开发路线图](../../roadmap.md) 与首个 SDD 变更 [`s1-m0-workspace-scaffold`](../changes/s1-m0-workspace-scaffold/proposal.md) |
