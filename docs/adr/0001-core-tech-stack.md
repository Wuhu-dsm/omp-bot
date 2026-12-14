# ADR-001：omp-bot 核心技术选型锁定记录（D1–D7）

- **状态**：已拍板锁定（2026-12-14，锁定 `D3-B` 独立受管 Bun SDK 路线 + `v19.6.0` 首个验收基线 + 方案二「配置共用 + GUI 会话独立隔离」）
- **适用范围**：`omp-bot` 全仓技术基线（桌面壳、双层本地运行时、OMP SDK 集成、会话隔离与互斥锁、前端栈、持久化、数字员工与外部渠道、工程化与分发）
- **当前仓库状态**：绿地阶段，尚无应用源码、`package.json` 或可执行项目脚本；**步骤 1b Windows 强制探针（P1–P5）**与 **步骤 2 S1 交互/视觉原型（Q1–Q5）**均已定稿，已建立 [全周期开发路线图](../roadmap.md) 与首个 SDD 变更设计 [`s1-m0-workspace-scaffold`](../codespec/changes/s1-m0-workspace-scaffold/proposal.md)，待确认后启动 `S1-M0` 脚手架代码开发。
- **决策依据与实证记录**：
  - [S1：OMP 桌面工作台九项决策与边界](../s1-workbench-boundaries.md)（S1-02 配置共用与会话隔离、S1-05 全图形化靠齐、S1-09 固定验收基线）
  - [OMP v19.6.0 D3-B 能力靠齐、分批范围与工程边界](../research/v19.6.0-sdk-parity-and-scope.md)
  - [步骤 1b：Windows 受管 Bun 1.4.5 与 OMP v19.6.0 SDK 强制探针实测报告（P1–P5）](../research/step-1b-windows-sdk-probe-report.md)
  - [TaskFab 数字员工与 2026 桌面 Agent 生态对照](../research/taskfab-and-github-ecosystem.md)

---

## 一、已锁定决策总表（D1–D7）

| 决策项 | 锁定编号 | 已拍板方案 | 明确否决 / 暂缓方案 |
|---|---|---|---|
| **D1 桌面壳与首发平台** | `D1-1` | **Electron 44/45**（锁定通过 Windows 安装门禁的 45 安全补丁版）+ **Windows x64 安装包先行**；macOS（`arm64`/`x64`）与 Linux 按同门禁随后开放 | 否决 Tauri 2、WinForms/Swift 双原生壳、Electrobun、Rust/Rune UI |
| **D2 本地守护进程与运行时拓扑** | `D2-R2` + `D2-M1` | **双层本地运行时**：**Node 24 `omp-botd`**（Electron UtilityProcess，**关窗留托盘常驻、彻底退出应用即停止**，Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器，负责会话只读索引、应用级单会话互斥锁、审查/撤回快照、审批账本与 S2 数字员工治理）+ **独立受管 Bun（`>=1.4.4`）子进程 `omp-runtime-worker`**（经本机私有 IPC 接入 `omp-botd`） | 严禁在 Electron 主进程或 Node 进程内直接 `import` OMP SDK；暂不做退壳后用户级常驻服务（若后续需无人值守退壳值守，再另开 ADR 升级） |
| **D3 OMP 核心集成路线与会话隔离** | `D3-B` | **路线 B（无补丁官方 Bun SDK）+ 方案二（配置共用、会话隔离）**：独立受管 `omp-runtime-worker` 内嵌**精确锁版本**的 `@oh-my-pi/pi-coding-agent@19.6.0` 及 11 个同版本 `@oh-my-pi/*` 子包与平台 `.node` 叶子包；共用 `~/.omp/agent/` 配置（登录、模型、设置、技能、扩展、MCP、Secrets），但 **GUI 会话独立写入 `<guiSessionsRoot>/<encodedDirName>`**；桌面自建原生交互编排控制器，**不提供 GUI→TUI 会话切换入口**；`node-pty` + `xterm.js` 仅用于 S1-01 普通开发终端（跑测试/构建/Git） | 否决基于 `--mode rpc-ui` 的外部 CLI/扩展路线；否决方案 C（Studio 式 Fork/Patch）；否决与外部终端 TUI 共用同一会话目录并维护 GUI⇄TUI 切换状态机 |
| **D4 前端栈与状态权威** | `D4-1` | **React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn**；Zustand（UI 切片与热帧缓冲）+ TanStack Query（服务端读模型）+ TanStack Virtual + CodeMirror 6 + xterm.js（普通开发终端）+ React Flow；**全界面简体中文 + 实景浏览器截图交付门禁** | 否决 Vue 3/Pinia、Solid、Redux Toolkit |
| **D5 持久化与数据真相源** | `D5-1` | **受管 SDK Worker 独占 GUI 独立会话目录 JSONL 写权**（`omp-botd` 对 JSONL 严格只读 + 持有应用级单会话互斥锁 + 可重建 SQLite 索引）；应用与数字员工使用 **`omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表**（严禁 `payload_json` 业务状态双写）；应用/渠道凭证使用 **Electron `safeStorage`** 隔离存储 | 否决双写 JSONL、否决 `payload_json` 影子状态、暂不引入 Postgres |
| **D6 数字员工、推进顺序与首期渠道** | `D6-P1` + `D6-C2` | **底座**：三层模型（心智 Executive / Worktree 工人+完成门 / 表达 Expression）+ 四端口（`WakeIngress` / `LeaseScheduler` / `KanbanGovernance` / `ConnectorGateway`）+ 统一人工收件箱，全部独立在 `omp-botd`。<br>**顺序**：`S1`（工作台基座 + `v19.6.0` 核心内置能力全图形化 + 会话隔离与终端只读导入 + 审查/撤回/分叉；`/live` 与 `/collab` 延后至 S1 之后）→ `S2`（数字员工闭环 + 双调度 + 渠道）→ `S3`（多端签名与发布）。<br>**首期外部渠道**：**飞书（长连接）+ GitHub**（均经 `ConnectorGateway` 显式授权与 Outbox 幂等对账） | 否决自造第二套 Agent Loop；否决模型/工人绕过 `ConnectorGateway` 直接外发 |
| **D7 工程化、测试与分发** | `D7-2` | **`pnpm` Workspace + Biome + TypeScript `strict` + Vitest（含 Worker IPC / SDK 防腐层契约与 SQLite 真库用例）+ Playwright 实景截图 + `electron-builder`（NSIS 先行）**；应用轨与独立受管 **Bun `>=1.4.4` + 锁版本 `@oh-my-pi/pi-coding-agent@19.6.0` + 对应平台 `@oh-my-pi/pi-natives-*` 预编译 `.node` 资源轨**独立校验与回滚 | 否决 Electron Forge、ESLint/Jest 双套重叠工具链、先期引入 Turborepo/Nx；禁止浮动依赖 OMP 包或假设系统 PATH 已装合规版本 Bun |

---

## 二、核心架构边界与不可违背红线（Invariants）

### 1. 路线 B 的防腐层、会话根隔离与内存纪律
- **单一防腐层与精确锁版本**：实测 `v19.0.0 → v19.6.0`（同属 `19.x`）已发生 `exports` 子路径删除与根导出变更。`@oh-my-pi/pi-coding-agent` 与全部 `@oh-my-pi/*` 必须锁定精确版本号（禁 `^`/`~`，首个验收基线为 `19.6.0`）；全部 SDK 依赖严格封闭在 `omp-runtime-worker` 单一防腐层内，严禁向 `omp-botd` 领域层或 UI 泄漏 SDK 类型；优先消费 `docs/sdk.md` 声明的包根公开导出，任何子路径导入须集中登记并附契约单测。
- **独立会话根与防越界纪律（方案二硬守卫）**：
  - 共用 `agentDir`（默认 `~/.omp/agent/`）以复用登录、模型、设置、技能、扩展、MCP 与 Secrets，但 GUI 会话目录强制落在独立根 `<guiSessionsRoot>/<encodedDirName>`（严格遵循 `session-paths.ts` 的 per-cwd 分桶编码规则，确保 `resolveManagedSessionRoot` 可识别 GUI 根）。
  - 核对 `v19.6.0` `session-manager.ts:3384–3391` 与 `:5403–5404`：`moveTo(newCwd)` 未传 `targetSessionDir` 且无法识别受管根时会静默回退写入 TUI 默认目录 `~/.omp/agent/sessions/`；`SessionManager.createEmptySessionFile` 硬编码默认根。防腐层必须**禁用 `createEmptySessionFile`**、并在新建、恢复、`/move`、`/wt` 与分叉路径均显式绑定 `<guiSessionsRoot>/<encodedDirName>`，通过自动化探针验证对 `~/.omp/agent/sessions/` 零写入。
  - **从终端导入语义**：只读读取外部 TUI 会话并通过 `SessionManager.forkFrom(sourcePath, cwd, guiSessionDir, storage, { suppressBreadcrumb: true })` 落盘到 GUI 独立目录并生成全新 `sessionId`，不动原 TUI 文件；导入点之前的历史轮次缺失桌面文件快照，界面须标明「仅可撤回对话、不可还原文件」，仅导入后新轮次完整保障 S1-07 文件还原。
- **多工作区 / 多信任域分进程隔离**：`AgentSession` 默认将最新 `settings` holder 绑定为进程级副作用（`bindProcessState`）。不同项目工作区、不同用户 profile 及未来 S2 受限数字员工 Worker 必须运行在各自独立的受管 Bun Worker 进程中，严禁跨信任域同进程混跑。
- **序列化前置大结果工件化**：原始超大工具结果会撑爆 Worker 内存、IPC 通道与 Electron Renderer 堆（参照 Electron 渲染进程 3.76 GB OOM 历史伤疤）。必须在 `omp-runtime-worker` 序列化发帧前完成有界摘要与工件落盘，按引用按需读取。
- **禁止私下 Fork/Patch 上游 OMP**：任何不可达原生事务须按边界显式说明或向上游提公开 PR，严禁演变为方案 C。

### 2. 单会话互斥锁、故障未知与能力划界铁律
- **应用级单会话互斥锁**：虽然 GUI 会话与外部 TUI 隔离存储，`omp-botd` 仍必须对每一条活动 GUI 会话持有独占写锁，防止多窗口、多标签页、异常重连或重复 Worker 并发写入同一 JSONL；`omp-botd` 自身对 JSONL 严格只读。遇锁状态不明、上游 `claimSession` 租约异常或无法确认旧 Worker 已退出时，必须降级只读，严禁启动第二个写者（防范 `#16944` 类静默双写）。
- **普通开发终端与会话执行解耦**：工作台内置 `node-pty` + `xterm.js` 仅作为普通 Shell 开发终端（运行测试、构建、Git 命令），不承担 GUI→TUI 会话切换或审批交接。
- **未知不盲重放**：进程在写入/执行/外发在途断连或异常退出时，一律标记 `outcome_unknown` 并交由人核对，禁止静默记为成功或自动重放非幂等写操作。
- **明确划界与延后项**：
  - **划出 GUI 验收（不计缺口）**：第三方扩展 `ctx.ui.custom()` 纯终端组件（用户有需要时自行在外部命令行运行原版 `omp`）、`/record` 终端 ANSI 录屏、以及依赖打补丁才可达的原生 `ChangeJournal` `turnEntryId` 逐轮回退（工作台按 S1-07 Antigravity 语义独立实现文件审查与撤回）。
  - **延后至 S1 之后（非 S1 验收阻塞项）**：`/live`（实时语音）与 `/collab`（多人实时中继协作）。

### 3. 双外部渠道（飞书 + GitHub）接入红线
- **统一经由 `ConnectorGateway` 治理**：飞书（长连接事件/消息/交互卡片）与 GitHub（Issue / PR / Review / Comment / Webhook 或轮询事件与回写）均作为独立连接器 Profile 管理，授权与撤销独立于数字员工生命周期。
- **凭证绝对隔离**：飞书 App Secret / Token 与 GitHub PAT / App 私钥/OAuth 凭据仅经 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密落盘，由主进程按 Profile 最小化按需下发给受管 Connector 实例，**严禁写入 `omp-bot.sqlite`、日志、CLI 参数、LLM 上下文或仓库文档**。
- **出站幂等与人工兜底**：任何外部写动作必须先形成 `MessageIntent` / 出站指令并经策略或人工放行，按 `idempotency_key` 经 Outbox 对账；投递回执丢失时标 `outcome_unknown`，绝不盲目重复发送。
- **防提示注入越权**：飞书聊天内容、GitHub Issue/PR 评论正文一律视为**不可信外部输入（untrusted data）**，仅可触发受控 `WakeIngress` 事件，绝不可替代人工审批或授权高危工具执行。

### 4. 法律与合规红线
- TaskFab 本地副本（无根目录 LICENSE）与 AGPL-3.0 仓库（Cherry Studio / opcode / CloudCLI）仅作架构思想借鉴，**严禁复制任何源码**。
- 全系统面向用户的界面文案一律使用自然简洁的**简体中文**，仅保留 `AGENTS.md` 允许的技术专有标识符。

---

## 三、开工前强制探针门禁（步骤 1b）与架构翻转条件

### 开工前强制探针门禁（步骤 1b，P1–P5 已于 2026-12-14 全部实测通过）

> 详细实测数据、打包体积与发现的 SDK 细边界见 [步骤 1b 实测报告](../research/step-1b-windows-sdk-probe-report.md)。以下 5 项已过门禁且须保留为后续 CI 契约回归基线：

1. **P1 运行时与原生装配**：独立受管 Bun `>=1.4.4` 加载精确锁定的 `@oh-my-pi/pi-coding-agent@19.6.0` + `@oh-my-pi/pi-natives-win32-x64`，验证 `createAgentSession` 启动、事件订阅、取消、dispose 退出及 Windows `.node`/临时文件句柄干净释放（无 `EBUSY` 残留锁）。
2. **P2 多工作区进程隔离与单会话互斥锁**：双工作区并发独立 Worker 验证无 `bindProcessState` 串扰；验证同一会话单写者互斥锁及锁冲突/异常场景只读降级，不出现静默双写。
3. **P3 原生高保真接点与大结果工件化**：实测 `scheduledPrompts`、`userSecretStore`、`mcpManager`、`ExtensionUIContext.approve` 接点可达性，以及 ≥ 25 MB 载荷在序列化发帧前完成工件化落盘与有界摘要（Worker 内存平稳、终态不丢）。
4. **P4 跨版本升级演习**：用同一防腐层适配器实测对照 `v19.0.0` 与 `v19.6.0` 的真实导出/接口差异，验证防腐层隔离效果并量化单次基线升级成本。
5. **P5 独立 `sessionDir` 根目录零越界与共用 `agentDir` 探针**：在隔离沙箱中实测新建、恢复、`moveTo`（`/move`）、工作树切换（`/wt`）、以及 `SessionManager.forkFrom` 从外部 TUI 目录导入至 GUI 独立目录的全链路，断言**对默认 TUI 会话目录零写入、新生成独立 `sessionId` 且不修改原 TUI 文件**；同时探测共用 `agentDir` 下 `settings.json`、`auth`、`history.db` 等全局文件的并发访问与隔离边界。

### 重开 ADR 的翻转条件

1. **D3（B 重评）**：P1–P5 在真实 Windows 环境出现不可解的原生加载/打包/句柄/根目录越界阻塞，或跨版本对齐维护成本超出可接受范围，须另开正式 ADR 重新评估。
2. **D2（M1 → M2）**：飞书或 GitHub 无人值守要求“彻底退出桌面壳后后台持续运行”，须单开 ADR 设计当前用户级独立服务与脱壳凭证 broker。
3. **D1（Electron → Tauri 2）**：出现硬性安装包体积上限或禁止捆绑 Chromium 的政策约束，且 Tauri 2 三端 WebView 通过同等 IME / Diff / PTY / 更新门禁。
