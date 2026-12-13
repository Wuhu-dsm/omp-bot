# ADR-001：omp-bot 核心技术选型锁定记录（D1–D7）

- **状态**：已拍板锁定（2026-12-13）
- **适用范围**：`omp-bot` 全仓技术基线（桌面壳、本地守护进程、OMP 集成机制、前端栈、持久化、数字员工与外部渠道、工程化工具链）
- **当前仓库状态**：绿地阶段，尚无应用源码、`package.json` 或可执行项目脚本；本记录**只锁定技术选型与架构红线，不启动实施路线图或脚手架开发**。
- **决策依据**：
  - [A+ 与 SDK 可行性独立复核报告](../research/a-plus-vs-sdk-review.md)
  - [OMP 核心、Tern 与 OMP Studio 桌面集成调研](../research/omp-core-and-studio.md)
  - [OMP Studio 钢人审计与能力边界](../research/omp-studio-steelman-and-landmines.md)
  - [RPC 与 OMP Studio 真实故障伤疤](../research/rpc-and-studio-scars.md)
  - [TaskFab 数字员工与 2026 桌面 Agent 生态对照](../research/taskfab-and-github-ecosystem.md)

---

## 一、已锁定决策总表（D1–D7）

| 决策项 | 锁定编号 | 已拍板方案 | 明确否决 / 暂缓方案 |
|---|---|---|---|
| **D1 桌面壳与首发平台** | `D1-1` | **Electron 44/45**（锁定通过 Windows 安装门禁的 45 安全补丁版）+ **Windows x64 安装包先行**；macOS（`arm64`/`x64`）与 Linux 按同门禁随后开放 | 否决 Tauri 2、WinForms/Swift 双原生壳、Electrobun、Rust/Rune UI |
| **D2 本地守护进程与后台形态** | `D2-R1` + `D2-M1` | **纯 Node 24** 本地守护进程 `omp-botd`（零 Bun 依赖，跨平台管理官方 `omp` / `omp.exe`）；桌面默认 **Electron UtilityProcess**，**关窗留托盘常驻、彻底退出应用即停止**；Loopback HTTP + WS/SSE 同源服务桌面与本机浏览器 | 暂不引入独立受管 Bun 运行时；暂不做退壳后用户级常驻服务（若后续需无人值守退壳值守，再另开 ADR 升级） |
| **D3 OMP 核心集成路线** | `D3-A+` | **路线 A+**：官方跨平台 `omp` / `omp.exe`（`--mode rpc-ui`，协商 Protocol v2）+ **严格限定 4 项职责的小型官方 `--trusted-extension`** + CLI `--fork` / 内建 `/mcp` & `/jobs` + **原版 TUI 冷交接** | 否决方案 C（Studio 式 Fork/Patch）；暂缓方案 B（独立 Bun SDK，仅在 A+ 触发硬壁垒且经新 ADR 批准后重评） |
| **D4 前端栈与状态权威** | `D4-1` | **React 19 + Vite + Tailwind CSS v4 + Radix UI / shadcn**；Zustand（UI 切片与热帧缓冲）+ TanStack Query（服务端读模型）+ TanStack Virtual + CodeMirror 6 + xterm.js + React Flow；**全界面简体中文 + 实景浏览器截图交付门禁** | 否决 Vue 3/Pinia、Solid、Redux Toolkit |
| **D5 持久化与数据真相源** | `D5-1` | **OMP 独占 JSONL 会话写权**（`omp-botd` 只读 + 可重建 SQLite 索引）；应用与数字员工使用 **`omp-bot.sqlite`（WAL + Drizzle ORM）纯关系表**（严禁 `payload_json` 业务状态双写）；应用/渠道凭证使用 **Electron `safeStorage`** 隔离存储 | 否决双写 JSONL、否决 `payload_json` 影子状态、暂不引入 Postgres |
| **D6 数字员工、推进顺序与首期渠道** | `D6-P1` + `D6-C2` | **底座**：三层模型（心智 Executive / Worktree 工人+完成门 / 表达 Expression）+ 四端口（`WakeIngress` / `LeaseScheduler` / `KanbanGovernance` / `ConnectorGateway`）+ 统一人工收件箱，全部独立在 `omp-botd`。<br>**顺序**：`S1`（工作台基座 + OMP 会话/审批/冷交接）→ `S2`（数字员工闭环 + 双调度 + 渠道）→ `S3`（多端签名与发布）。<br>**首期外部渠道**：**飞书（长连接）+ GitHub**（均经 `ConnectorGateway` 显式授权与 Outbox 幂等对账） | 否决自造第二套 Agent Loop；否决模型/工人绕过 `ConnectorGateway` 直接外发 |
| **D7 工程化、测试与分发** | `D7-1` | **`pnpm` Workspace + Biome + TypeScript `strict` + Vitest（含 Fake RPC / SQLite 真库契约）+ Playwright 实景截图 + `electron-builder`（NSIS 先行）**；Electron 应用轨与官方 OMP 二进制轨独立校验与回滚 | 否决 Electron Forge、ESLint/Jest 双套重叠工具链、先期引入 Turborepo/Nx |

---

## 二、核心架构边界与不可违背红线（Invariants）

### 1. 路线 A+ 的扩展边界纪律（严防演变为半套 B 或 C）
- 官方 `--trusted-extension <absolute-file>` 仅允许调用 **OMP 公开 Extension API**，严格限定在 **4 项职责** 内：
  1. **结构化工具审批**：订阅 `tool_approval_requested` / `tool_approval_resolved`，使用 `resolveToolApproval` 绑定 `approvalId` 与 `toolCallId`（`answerable: false` 的安全检查/受限目录仍交由原生 UI 处理，禁止强行代答）；
  2. **工具集运行期热切**：调用 `pi.setActiveTools`（与严格冷切档策略并存，热切不能撤销已在途写入）；
  3. **结构化后台任务管理**：调用 `ctx.getAsyncJobSnapshot()` / `ctx.cancelAsyncJob(id)`；
  4. **超大结果前置工件化**：通过 `tool_result` 钩子在超大输出进入 RPC 帧流前截断落盘为工件引用，协同 `set_event_filter` 瘦流规避 `#22690` 的 128 MiB spool 误杀。
- **严禁行为**：禁止在扩展中 `import` OMP 未承诺稳定的内部子路径、禁止操控私有全局 manager、禁止在扩展中复刻原生模式控制器；一旦业务需求迫使扩展突破上述边界，必须触发 ADR 重评，而非堆砌暗门。

### 2. 单写者、冷交接与故障未知铁律
- **唯一写者**：同一 OMP 会话 JSONL 任何时刻至多只有一个 OMP 写者；`omp-botd` 对 JSONL 严格只读。遇租约后端异常、归属不明或无法确认旧进程已退出时，必须降级只读，**严禁启动第二个写者**（防 `#16944` 类静默双写）。
- **PTY 仅冷交接**：原版 TUI（`node-pty` + `xterm.js`）仅在**冻结新写 → 待决交互收尾或取消 → `session_settled` → 原进程退出且写锁释放**后接管已落盘历史；绝不承诺跨进程热接管在途审批、流式回合或后台作业。
- **未知不盲重放**：进程在写入/执行/外发在途断连或异常退出时，一律标记 `outcome_unknown` 并交由人工收件箱核对，禁止静默记为成功或自动重放非幂等写操作。
- **不承诺桶③与桶④**：首发明确不承诺同一活会话 GUI⇄TUI 审批热换手、精确活叶克隆、原生 `ChangeJournal` `turnEntryId` 逐轮回退（桶③），以及任意扩展 `custom()` 终端组件自动 GUI 化（桶④）；Plan 闭环在 A+ 下采用**应用层 Plan 审批闭环（Host Tools + 提案版本 + 执行闸门）**，需要 OMP 原生 `/plan` 状态机时冷交接至原版 TUI。

### 3. 双外部渠道（飞书 + GitHub）接入红线
- **统一经由 `ConnectorGateway` 治理**：飞书（长连接事件/消息/交互卡片）与 GitHub（Issue / PR / Review / Comment / Webhook 或轮询事件与回写）均作为独立连接器 Profile 管理，授权与撤销独立于数字员工生命周期。
- **凭证绝对隔离**：飞书 App Secret / Token 与 GitHub PAT / App 私钥/OAuth 凭据仅经 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密落盘，由主进程按 Profile 最小化按需下发给受管 Connector 实例，**严禁写入 `omp-bot.sqlite`、日志、CLI 参数、LLM 上下文或仓库文档**。
- **出站幂等与人工兜底**：任何对飞书群/私聊发消息或对 GitHub 发评论/改标签/提 PR/合并等外部写动作，必须先形成 `MessageIntent` / 出站指令并经策略或人工收件箱放行，按 `idempotency_key` 经 Outbox 对账；投递回执丢失时标 `outcome_unknown`，绝不盲目重复发送。
- **防提示注入越权**：飞书聊天内容、GitHub Issue/PR 评论正文一律视为**不可信外部输入（untrusted data）**，仅可触发受控 `WakeIngress` 事件，绝不可替代人工审批或授权高危工具执行。

### 4. 法律与合规红线
- TaskFab 本地副本（无根目录 LICENSE）与 AGPL-3.0 仓库（Cherry Studio / opcode / CloudCLI）仅作架构思想借鉴，**严禁复制任何源码**。
- 全系统面向用户的界面文案一律使用自然简洁的**简体中文**，仅保留 `AGENTS.md` 允许的技术专有标识符。

---

## 三、架构翻转与重开 ADR 条件（留作后续复核门禁）

满足以下任一条件时，须另开正式 ADR 重新评估，而非私下偏离本基线：

1. **D3（A+ → B）翻转条件**：
   - A+ 在真实 Windows 实测中无法通过大结果稳定性、单写者冷交接或 4 项扩展接点门禁；**或**
   - 产品将“在 GUI 内 100% 接管 OMP 原生 `/plan` 状态机与 MCP 运行期被动 OAuth challenge”正式升级为不可降级的硬验收项，且团队批准承担 B 的运行时开发量与高频上游对齐成本（先过独立 Bun 打包与跨版本升级演习）。
2. **D2（M1 → M2）翻转条件**：
   - 飞书或 GitHub 无人值守值守要求“彻底退出桌面壳后后台持续运行”，须单开 ADR 设计当前用户级独立服务与脱壳凭证 broker。
3. **D1（Electron → Tauri 2）翻转条件**：
   - 出现硬性安装包体积上限或禁止捆绑 Chromium 的政策约束，且 Tauri 2 三端 WebView 通过同等 IME / Diff / PTY / 更新门禁。

---

## 四、后续待启动事项（暂不执行）

本决策已锁定；待您发出明确指令后，再依次推进：
1. 制定分阶段实施路线图（含立项前最小验证探针、S1 / S2 / S3 里程碑与验收门禁）；
2. 在 `docs/codespec/changes/` 下发起首个 SDD 变更并落地仓库脚手架。
