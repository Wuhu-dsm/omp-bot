# M3 实施计划：垂直切片拆分、前置原型门禁与进度追踪

> **当前状态**：**M3-S0、M3-S1、M3-S2、M3-S3 与 M3-S4（自主模式与全局控制：Goal / Guided Goal / Precise / Pause / Schedule 与斜杠内联指令）均已完成（2026-12-18）**。后续 M3-S5 ～ M3-S6 仍按当期交互确认后推进。现行补丁变更为 **574** 行 / 35 文件；下文 311、321、359、368、598 等是各切片或批次的当时记录。  
> **关联文档**：[路线图](desktop-architecture-and-roadmap-v1.md) · [M3-S0 源码实证报告](../research/m3-s0-omp-1971-audit.md) · [M3 技术规格](../specs/m3-orchestration-and-pty.md) · [M3-S1 规格](../specs/m3-s1-concurrency-and-primitives.md) · [M3-S2 规格](../specs/m3-s2-plan-mode.md) · [M3-S3 规格](../specs/m3-s3-terminal-and-services.md) · [M3-S4 规格](../specs/m3-s4-autonomous-modes.md)

---

## 1. 切片总览与依赖 DAG

```mermaid
flowchart LR
  S0["M3-S0<br/>19.7.1 实证与规格冻结<br/>(已完成)"] --> S1["M3-S1<br/>并发审批·嵌套透视·底座原语<br/>(已完成 · 0 新补丁)"]
  S1 --> S2["M3-S2<br/>Plan Mode 全闭环<br/>+ @plan 模型 (已完成 · +10 行)"]
  S1 --> S3["M3-S3<br/>本机多标签终端 + 交互 Bash PTY<br/>+ 服务只读输出 (已完成 · +38 行)"]
  S2 --> S4["M3-S4<br/>Precise / Goal & Guided Goal<br/>+ Pause / Schedule (已完成 · +9 行)"]
  S2 --> S5["M3-S5<br/>BTW / Tan / OMFG<br/>+ Vibe / Cleanse (~8-12 行)"]
  S3 --> S6["M3-S6<br/>$/$$ + 热态 7 域 @Mention<br/>+ Slash 补全 + 系统通知 (0 新补丁)"]
  S4 --> S6
  S5 --> S6
```

| 切片 | 核心交付范围 | 预计新增补丁 | 前置依赖 | 当期前端原型采访门禁（仅限本片，严禁提前） |
|---|---|---:|---|---|
| **M3-S0** | OMP `19.7.1` 四域源码实证、补丁预算锁定、M3 技术规格与切片计划冻结 | **0 行**（基线 311） | Phase 1 + `19.7.1` | 纯底座，无前端改动，不采访 |
| **M3-S1** | 并发 `toolCallId` 审批与嵌套子工具透视、活会话非破坏性 `cloneBranch`、`UsageFallbackConfirmer`、`cacheWarming:"streaming"` 评估（注：`@plan` 冷配置已由 `86d1177` 原生覆盖） | **0 行** | S0 | 并发工具气泡内嵌审批卡、嵌套子工具折叠行、缓存预热状态提示 |
| **M3-S2** | `packages/worker/src/orchestrator/` 首片落地：Plan Mode 全闭环（进入/退出/恢复、`propose` 强收敛、Plan 写保护收紧、`@plan` 临时切模、5 动作审阅与压缩执行、`plan.autosave`） | **~8–10 行** | S1 | Plan 模式常驻态、计划审阅/编辑/批注视图（右抽屉 vs Dock）、执行模型档位与压缩/清会话确认流 |
| **M3-S3** | 本机多标签自用终端（零内核外设、0 Worker、按会话隔离、关标签/退出清理）；Agent 交互式 Bash PTY（`interactivePtyRunners`、跨平台 PTY 与 `onStart(pid)` `killTree`、非串行通道、`active_terminals` 休眠保护）；后台服务极简只读实时输出 + 停止（退出即停，不做收编/持久化切换，0 守护进程补丁） | **~32–40 行** | S1 | **已确认放行（2026-12-18）**：顶栏新概览图标、概览常驻「终端」入口、统一多标签 `xterm.js` 抽屉、Agent PTY 自动覆盖展开与后台服务只读/停止 |
| **M3-S4** | 自主模式与全局控制：Precise、Goal & Guided Goal、Pause 全局冻结闸门、Schedule（跨休眠唤醒闹钟 + 经适配器统一录制）、斜杠内联指令芯片；强制四模式互斥（Loop 依用户决策延后） | **+9 行** | S2 | **已确认放行（2026-12-18）**：唯一互斥底栏模式胶囊 + 详情浮层、会话顶部单行全局暂停条 + 停止旁独立按钮、概览「定时任务」分组、输入框与气泡内联 `/指令` 徽标 |
| **M3-S5** | 旁支协作与高级编排：BTW（`?`/`/btw` 侧边问答、`<inject>`、历史、分支）、Tan（受限受控热分叉后台代理）、OMFG（TTSR 规则生成/回溯校验/落盘热加载）、Vibe 导演模式、Cleanse（受控并行修复，按需拆为 S5b） | **~8–12 行** | S2 | 非阻塞 Dock 业务槽位与阻塞审批卡/待发队列堆叠与 Esc 优先级、BTW 问答与历史抽屉、Tan/Vibe 展示、OMFG 规则审阅卡、Cleanse 检查器选择 |
| **M3-S6** | 输入增强与通知收口：`$`/`$$` Python 快捷输入、热态 7 域 `@` Mention（冷热切换与 `@s:` 隔离）、Slash 动态参数补全与附件白名单细化、Electron 主进程 M3 系统通知整合 | **0 行** | S3, S4, S5 | `$`/`$$` 输入提示与本地记录卡、7 域 Mention 弹层/切域/芯片形态、Slash 参数下拉与内联 ghost hint、系统通知开关与点击定位 |

> **补丁预算红线校验（当时规划）**：基线 `311` 行 + S1–S6 合计预估新增 `77–109` 行 = **`388–420` 行**（严守 M3 软上限 `≤ 430` 行与仓库硬红线 `< 600` 行，零 Rust；若逼近 430 行立即执行 21 行 `.d.ts`/`connected` 机械回收）。现行补丁变更为 574 行。

---

## 2. 各切片核心验收定义（DoD）

- [x] **M3-S0 · 19.7.1 底座实证与切片规划冻结**（2026-12-17 完成）
  - 产出 [源码实证报告](../research/m3-s0-omp-1971-audit.md)、[M3 技术规格](../specs/m3-orchestration-and-pty.md) 与本交付计划，并同步更新[路线图](desktop-architecture-and-roadmap-v1.md)索引与红线口径。
  - 验证仓库 `arch:guard` 通过，确认零提前前端采访、零未经审批的补丁修改。

- [x] **M3-S1 · 并发审批、嵌套透视与底座原语**（2026-12-17 完成，0 新增补丁）
  - **后端/适配**：补齐 `ui-bridge.ts`/`tool-approval.ts`/`ask` 的 `toolCallId`/`parentToolCallId` 与 `sourceLabel` 透传；通过 `ApprovalScope` + `createNestedToolObserver` + `getEvalPreludes()` 投影嵌套工具；接通 `session.clone_branch`（`cloneCurrentSession` + `createBranchedSession`）与 `UsageFallbackConfirmer`；启用 `cacheWarming:"streaming"` 并投影 `cache_warming` / `compaction` 事件。
  - **前端与验收**：底部 Dock 多请求切换条（单请求零变化、`≥ 2` 请求横滚页签 + `i / N` + `Alt+←/→` + 独立草稿保留）、工具行「待审批 / 审批中」与「定位调用」双向联动、统一复用既有 `ToolRow` 渲染嵌套子工具（不计入主工具组计数、冷重开完整还原）、左侧栏会话菜单新增「创建分支」（运行中走活会话无损克隆、冷态 0 Worker）、15 项新增单测与离屏 Electron 全链路验收（含深浅双主题与窄窗实景截图）全部通过，0 新增 SDK 补丁。

- [x] **M3-S2 · Plan Mode 全闭环与 `@plan` 专用模型**（2026-12-17 完成，当时 +10 行补丁，总计 321 / 600 行）
  - **底座与补丁**：新建 `packages/worker/src/orchestrator/{mode-guard,ports,plan-mode}.ts`（零 `@oh-my-pi/*` 导入，由 `arch:guard` 守护）；极薄 10 行 TS 补丁新增 `allowedSpecialTools?: readonly string[]`（`src/sdk.ts`、`src/tools/registry.ts`、`dist/types/sdk.d.ts`，零 Rust）；适配器 `adapter/plan-port.ts` 完整对接 OMP `19.7.1` 原生只读写保护、`propose` 强收敛与静默停轮（`markPlanInternalAbortPending` + `abort()`）、`@plan` 即时/流式延迟切模与原模型恢复、5 动作审阅（`compact` 延迟切模压缩 / `execute` 原生 `resetSessionContext()` 同会话清空 / `keep` 95% 窗口门禁 / `refine` 批注打回 / `save` 不关审阅另存与 `plan.autosave`）；Host-Core 新增 `plan_active` 防自动休眠与 JSONL `mode_change` 冷读还原。
  - **前端与验收**：清爽无多余按钮的默认底栏、`/p` 轻盈斜杠浮层（支持 `/plan <任务>` 与 `Shift+Tab`）、单层输入器激活态（`描述你的任务以生成计划…`、`| 💡 计划` 内联状态浮层、`#modelTrigger` `@plan` 临时徽标）、精修右侧 `PlanDrawer`（44px 无框顶栏、`目录 · N 节` 按需浮层、`<MarkdownBody>` 预览/实时防抖回写源码、极简双行底栏）与对话流 `PlanProposeCard`；576 项仓库单测全通过、`verify:s15:upgrade` 零未审差异、离屏 Electron `m3-s2.mjs`（含 7 张实景截图）及 `m3-s1.mjs`、`permission.mjs`、`stream.mjs` 回归全部通过。

- [x] **M3-S3 · 本机多标签终端、交互式 Bash PTY 与后台服务只读输出**（2026-12-18 完成，当时 +38 行补丁，总计 359 / 600 行，0 守护进程补丁）
  - **底座**：`interactivePtyRunners` 极薄补丁（`src/tools/bash-interactive.ts` +6 行、`src/tools/bash.ts` +32 行，0 守护进程补丁、0 Rust）+ 永久保留 `PI_NO_PTY=1`（验证非交互 Bash、`!`/`!!`、子代理零 PTY 泄漏）；`packages/worker/src/adapter/interactive-pty.ts` 接管根会话 `PtySession`、`onStart(pid)` + `killTree` 清理、早期 `write`/`resize` 竞态缓冲、`active_terminals` 休眠保护；`packages/worker/src/adapter/local-pty-cli.ts`（`--local-pty`）与 `apps/desktop/src/main/local-terminal.ts` 落地零内核本机多标签终端（0 Worker），关闭标签及退出应用 100% 回收进程树与托管服务；`project-services.ts` 新增只读 `readProjectServiceLogs`（游标增量 + 剥离内部壳前缀 + 脱敏）。
  - **前端与验收**：顶栏概览图标升级为圆角三横线 SVG（不新增顶栏终端按钮），概览常驻「终端」连续新建入口与轻量「后台服务」只读/停止行，统一右侧 `@xterm/xterm` + `FitAddon` 多标签终端抽屉（双主题同步、边缘柔化、`CLS = 0.002`、Agent PTY 自动覆盖展开与单停不中断整轮）；离屏 Electron `m3-s3.mjs`（6 张实景截图 + CLS 门禁）、本地 `7863` 端口真实模型 `m3-s3-real-model.mjs`（`workbuddy/cn:deepseek-v4.1-flash` 实跑交互 PTY 回传 `TOKEN_7863_OK`）及 `m3-s2.mjs`、`m3-s1.mjs`、`stream.mjs` 回归全部通过。

- [x] **M3-S4 · 自主模式与全局控制（Precise / Goal & Guided Goal / Pause / Schedule + 斜杠内联指令）**（2026-12-18 完成，当时 +9 行补丁，总计 368 / 600 行，0 Rust）
  - **底座与补丁**：极薄 +9 行补丁放行 `./goals/*` 导出与 `allowedSpecialTools` 隐藏 `goal` 工具；新建零 SDK 编排器 `packages/worker/src/orchestrator/{workflow-ports,workflow-modes}.ts` 与适配器 `adapter/{workflow-port,session-hosts}.ts`、`bridge/workflow-dispatch.ts`，接通 Precise 原生复核、Goal & Guided Goal 自动续跑与无进度防空转、Pause 全局冻结闸门（`agentPauseGate` + `dispose()` 强制 `resume()` + `agent_paused` 阻睡）、Schedule 经 `OmpSdkAdapter.prompt()` 统一派发录制；Host-Core 新增 `PoolScheduleManager` 跨休眠唤醒闹钟、`goal_active`/`agent_paused` 休眠保护与 `cold-transcript.ts` 冷读还原；强制 `Plan / Goal / Guided Goal / Precise` 严格互斥（Loop 依用户拍板延后）。
  - **前端与验收**：底栏唯一互斥模式胶囊 `ModeCapsule`（空闲/Goal 轮次与词元/Guided/Precise/Plan 共槽位 + 点击详情浮层）、会话顶部单行全局暂停 `PauseNoticeBar` + 停止旁独立 `⏸/▶` 按钮、右侧概览「定时任务」分组（空态自动隐藏，支持立即触发与取消）、输入框与用户气泡内联 `/指令` 徽标（零额外流内卡片、零输入器上方横条、实测 **CLS = 0.0044**）；离屏 Electron `m3-s4.mjs`（含 2s 跨休眠唤醒实测）、本地 `7863` 端口真实模型 `m3-s4-real-model.mjs`（`workbuddy/cn:deepseek-v4.1-flash` 实调原生 `goal` 工具完结目标并完成 Precise 问答）以及 `m3-s3.mjs`、`m3-s2.mjs`、`m3-s1.mjs`、`permission.mjs`、`stream.mjs` 回归全部通过。

- [ ] **M3-S5 · 旁支协作与高级编排（BTW / Tan / OMFG / Vibe / Cleanse）**
  - **底座**：复用 `RpcBtwController` 落地 BTW（活跃态防休眠、`<inject>` 纠偏与分支）；自建受限受控 `TanOrchestrator`（验证 `restrictToolNames:true` 与审批拦截生效）；复用 `omfg-rule.ts` 落地规则生成/历史回溯校验/受控落盘热加载；放行 Vibe `keepAlive` 与 `./vibe/*` 导出；按需在 S5b 落地重写 `CleanseAgentRuntime` 后的受控 Cleanse。
  - **验收**：BTW 问答零污染主 JSONL；Tan 克隆会话越权写文件被审批拦截；OMFG 仅允许写入受控规则目录并热生效；Vibe 导演多轮复用持久 worker 并在退出后零残留。

- [ ] **M3-S6 · 输入增强（`$`/`$$`、热态 7 域 Mention、Slash 动态补全）与系统通知**
  - **底座**：`$`/`$$` 语法与共享内核/审批边界落地；热态 `session.query_mentions` 桥接 7 域并按策略裁剪、冷态 0 Worker / 0 出站、`@s:` 强隔离；Slash 参数补全与按命令细化附件校验；Electron 主进程统一承接 M3 系统通知。
  - **验收**：`$HOME` 与粘贴 `$ git status` 不误触发；`$` 注入上下文而 `$$` 不注入；冷态输入 `@`/`@git:`/`@s:` 实证 0 Worker、0 网络请求；热态 `@s:` 不向文件/远端源传参、零密文下发；12 条 M3 Slash 命令均正确路由且无不支持命令透传模型。

---

## 3. M3-S0 收口记录（2026-12-17）

**放行结论**：M3-S0 四域源码实证、补丁预算核算、技术规格与垂直切片交付计划已完备冻结，**放行进入 M3-S1（启动 M3-S1 编码前须先完成 S1 当期前端原型采访并获用户确认）**。

### 遗留技术债

| 编号 | 遗留项 | 影响 | 是否阻塞放行 | 后续处理安排 |
|---|---|---|---|---|
| M3-TD-1 | `packages/worker/src/adapter/service-leases.ts:178-181, 211` 在 `persist → session` 切换时误释预占租约且 `refresh()` 缺 `label` 校验 | 当前 M2-S2 未开放模式切换故未触发；M3-S3 开放服务模式切换时必现误杀服务 | 否（阻塞 M3-S3，不阻塞 S0/S1/S2） | 纳入 **M3-S3** 首项必修任务，零上游补丁 |
| M3-TD-2 | `packages/worker/src/adapter/ui-bridge.ts:94-96` 与 `tool-approval.ts:64` 未透传 `opts?.toolCallId`/`parentToolCallId`，且 `ask` 未附 `toolCallId` | 并发工具与 Eval prelude 审批无法在协议层精确绑定调用身份 | 否（不阻塞 S0） | **已于 M3-S1 解决**（零补丁全链路透传 `toolCallId`/`parentToolCallId`/`kind`/`sourceLabel`） |
| M3-TD-3 | 当时登记：M2.5 收口记录中列出的 4 项工程债（`adapter/` 84 文件重组、前端样式/月面迁出 `prototypes/`、CI 与分发打包、共享 `~/.omp/` 隔离）尚未消化。现行样式与四景背景已在正式桌面；CI 见 `.github/workflows/macos-dev.yml`。`adapter/` 重组与共享目录隔离仍待核对 | `adapter/` 持续增长将增加 M3 维护成本，但不阻断功能正确性 | 否 | 建议在 M3-S1 新建 `orchestrator/` 时按子域目录规范落位，避免继续平铺堆叠；其余未完成项另排专门工程清理窗口 |
| M3-TD-4 | 现有补丁中 21 行机械冗余（`dist/types/task/{host-policy,index}.d.ts` 与 `daemon/protocol.ts` `connected`）暂保留以维持类型内聚 | 占用 21 行补丁预算（当前余量仍达 289 行） | 否 | 当 M3 累计补丁逼近 430 行软上限时执行回收 |

### 剩余问题

- **本机系统盘空间紧张**：本次实证检查测得系统盘 `C:` 仅剩 **0.29 GB**（`D:` 剩余 250.42 GB），当前 worktree 若直接安装依赖或构建可能写满系统盘；后续进入 M3-S1 编码与构建前，须先清理 C 盘空间或将 worktree / `TEMP` / `TMP` / `BUN_INSTALL_CACHE_DIR` 统一落至 `D:` 盘，并确保 PATH 优先命中 Bun `1.4.5`（而非全局旧版 `1.3.14` `bun.cmd`）。
- **两项运行时安全策略待对应切片拍板**（不阻塞 S0）：① Plan Mode 下对 `bash`/`eval` 采用「全禁止」还是「强制逐次确认」（在 M3-S2 采访拍板）；② 本地 `$`/`$$` Python 执行期对 `evalToolSession` 工具桥采用「隔离禁用」还是「放行审批」（在 M3-S6 采访拍板）。

### 原定后续功能（非本期遗留）

- M3-S2 ～ M3-S6 全部功能实现与真实桌面离屏验收；
- M4 全量管理中心（动态 Schema Settings、Model Hub 全量角色/预设、Session Tree、Agent Hub、38 工具精修、macOS/Linux 三端 CI）；
- M5 IDE 级工作台外设与内嵌受管 WebView；
- 长期稳定性（Windows x64 连续 3 天真实编码验证）。

---

## 4. M3-S1 收口记录（2026-12-17）

**放行结论**：M3-S1 全栈实现（`@omp-bot/protocol`、`@omp-bot/worker`、`@omp-bot/host-core`、`apps/desktop`）及 2 项用户评审修订（嵌套子工具复用统一 `ToolRow` 样式；左侧栏会话菜单新增「创建分支」）均已完成并通过验证：**0 行新增 OMP SDK 补丁**（`verify:s15:upgrade` 通过）、`arch:guard`（465 文件 0 违规）、`typecheck`（0 错误）、15 项新增 M3-S1 单元测试（84 项断言全通过）、`build:worker` 与 `build:desktop`（最大分块 465 KB，无超限告警），以及离屏 Electron 全链路验收 `apps/desktop/e2e/m3-s1.mjs`（并发双审批乱序完成、独立草稿与脏态圆点、`Alt+←/→`、`待审批/审批中` ↔ `定位调用` 双向联动、统一 `ToolRow` 嵌套透视与冷重开还原、运行中侧栏/轮次无损分支与冷态 0 Worker 分支，0 页面错误、100% 进程回收）及既有 `permission.mjs`、`stream.mjs` 回归全部通过。**放行进入 M3-S2（编码前须先开展 M3-S2 前端原型采访并获确认）**。

### 遗留技术债

- **本期新增遗留技术债：无**（M3-TD-2 已在本期彻底清偿；既有的 M3-TD-1、M3-TD-3、M3-TD-4 仍按原规划在 M3-S3 及后续工程窗口处理，不阻塞本期放行）。

### 剩余问题

| 编号 | 剩余问题 | 影响 | 是否阻塞放行 | 后续处理安排 |
|---|---|---|---|---|
| M3-S1-R1 | `apps/desktop/e2e/history.mjs` 第 61–69 行在切换至「不选项目」后未等待模型目录异步刷新即直接按 `Enter`，磁盘高负载时偶发停留在欢迎页输入框 | 与 M3-S1 无关；已逐行核对 `runtime/branch.ts` 保持原冷态分叉契约且 `m3-s1.mjs`/`permission.mjs`/`stream.mjs` 均通过 | 否 | 后续可在 `history.mjs` 改为等待模型就绪或使用按钮触发发送以消除竞态 |
| M3-S1-R2 | 当前环境 `C:` 盘剩余空间较紧张（约 0.6 GB），构建与 E2E 解压 `pi_natives`（166 MiB/次）时须显式将 `TEMP`/`TMP` 指至 `D:\tmp` | 仅影响本机开发调试环境，不影响产品运行时逻辑 | 否 | 继续在构建/E2E 命令中指定 `TEMP=D:\tmp` 或定期清理 `C:` 盘 |

### 原定后续功能（非本期遗留）

- M3-S2（Plan Mode 全闭环与 `@plan` 专用模型） ～ M3-S6（`$`/`$$`、热态 7 域 Mention、Slash 动态补全与系统通知）；
- M4 全量管理中心与 M5 IDE 级工作台外设。

---

## 5. M3-S2 收口记录（2026-12-17）

**放行结论**：M3-S2 全栈实现（OMP 极薄补丁 + `@omp-bot/protocol` + `@omp-bot/worker` 零 SDK 编排层与适配器 + `@omp-bot/host-core` + `apps/desktop` 主进程/预加载/渲染层）已全部完成并通过验收：
- **静态与补丁门禁**：`bun run arch:guard` 通过（481 文件 0 违规，`orchestrator/` 零 `@oh-my-pi/*` 导入，所有业务文件 ≤ 400 行）；`bun run typecheck` 0 错误；OMP `19.7.1` 补丁净增 **+10 行**（311 → **321 / 600 行**，0 Rust），`bun run verify:s15:upgrade` 与 `scripts/verify-s15-upgrade.test.mjs`（8/8）全部通过，运行时能力与线协议 0 漂移。
- **全量单测与集成测试**：`bun run test` **576 / 576 通过**（0 失败，3,018 项断言，跨 131 个文件），涵盖纯编排器状态机与模式互斥守卫、真实 `createAgentSession` 下 `propose` 准入与写保护、Host-Core `plan_active` 防休眠与冷读 `mode_change` 还原、`/plan` 路由、`WorkspaceDrawer` 互斥及 Markdown 章节目录提取。
- **编译与离屏 Electron 全链路验收**：`bun run build:worker`（336.60 MiB 单文件）与 `bun run build:desktop`（最大分块 465 KB）通过；`apps/desktop/e2e/m3-s2.mjs` 全链路通过（7 张暗/亮/窄窗实景截图逐帧核验，0 页面错误、0 报错横幅、100% 内核回收）；`m3-s1.mjs`、`permission.mjs`、`stream.mjs` 回归全部通过。

**放行进入 M3-S3（编码前须先开展 M3-S3 当期前端原型采访并获确认）**。

### 遗留技术债

- **本期新增遗留技术债：无**（既有 M3-TD-1、M3-TD-3、M3-TD-4 仍按原规划在 M3-S3 及后续工程窗口处理，不阻塞本期放行；补丁累计 321 / 600 行，距 430 行软上限仍有 109 行余量）。

### 剩余问题

- **本期新增剩余问题：无**（既有环境项 M3-S1-R1、M3-S1-R2 保持登记，不阻塞本期放行；M3-S0 记录的「Plan Mode 工具写保护策略」已在本期正式拍板落地为与 OMP `19.7.1` TUI 100% 一致策略）。

### 原定后续功能（非本期遗留）

- M3-S3（交互式 Bash PTY 与命名服务高级控制） ～ M3-S6（`$`/`$$`、热态 7 域 Mention、Slash 动态补全与系统通知）；
- M4 全量管理中心与 M5 IDE 级工作台外设。

### 5.1 PLAN 版本预览修复

- 复现：同路径连续编辑，点含行内路径的快照时，`MarkdownFile` 读取空文件核验上下文，React 根节点卸载但渲染进程未退出；同次差异可打开。
- 验收：`node apps/desktop/e2e/plan-file-preview.mjs` 正逆序检查四次独立编辑、差异、同路径标签、明暗主题、窄窗、独立计划入口和普通 Markdown；重启后用 0 个内核读取旧快照，未发模型请求。截图和修复前异常记录在 `out/plan-file-preview/`。预览相关 5 文件 23 项测试、`typecheck`、`arch:guard` 通过。
- 净增成本：渲染端新增 22 行、删除 27 行，净减 5 行；涉及工作区、聊天、计划、子代理和 Markdown 核验，跨进程协议变化 0，新状态所有者 0，SDK 补丁及新增内部依赖 0。
- 遗留技术债：无。撤除聊天、计划审阅与子代理的重复提供层，复用会话工作区的授权和核验；不改快照来源或 SDK。
- 剩余问题：Windows 输入法偶尔锁住隔离测试目录中的日志；Electron 与内核均已退出，不阻塞放行。

### 5.2 审阅顾问补齐

- 实际请求基线：总开关关闭 `0` 次，默认顾问与显式顾问各 `1` 次，名册全停用与无可用模型各 `0` 次；各场景主模型均 `1` 次。原生回环另验证迟到关注意见普通模式主动续跑 `1` 次、PLAN 不主动续跑。名册和意见不是桌面自行编排的请求。
- 实际桌面：`advisor-settings.mjs` 验证用户级配置与名册写回、项目写入不污染全局、热应用、冷配置 0 内核；`advisor-stream.mjs` 捕获 4 次顾问请求，生成 3 张原生意见卡，无意见审阅不留卡，停用保留原卡，重开和早期分支不启动内核；`advisor-health.mjs` 区分追赶、额度耗尽、审阅失败、无模型、停用；`advisor-tools.mjs` 3 次独立审批中只有明确批准的一次实际写入。截图分别在 `out/advisor-settings/`、`out/advisor-stream/`、`out/advisor-health/`、`out/advisor-tools/`。
- 清理与状态归属：复用已有模型选择器和设置串行写路由；删去模型列表重复实现。名册及调度仍由 OMP 持有，桌面只持编辑草稿、应用重试指纹和当前会话的展示投影。历史使用原生意见条目标识，不另存意见。顾问的原始网络错误不下发到界面。
- 遗留技术债：锁定版 SDK 补丁新增主会话顾问生命周期、可见意见持久化标识、独立审批作用域及原生空闲续跑开口。上游提供等效接口后逐项删除并重跑回环、审批、冷读与补丁门禁。任务子代理自有顾问配置保持独立，未引入父会话授权共享。
- 剩余问题：与 PLAN 回归共用同一 Windows 隔离窗口关闭约束；项目级名册解析或文件结构无法安全无损编辑时需在源文件处理，界面不覆盖。运行中的其他 OMP 进程不保证自动读取桌面刚写入的同目录设置。

### 5.3 图片位置与本轮总验收

- 输入与出站：`inline-image-editor.mjs` 通过真实混排粘贴、重复图片、UTF-16 选区、整块方向键/删除、撤销重做及换稿隔离；两种模式的 `inline-image-wire.mjs` 各捕获 3 次真实 SDK 回环请求。视觉模型收到 6 个原位定义和对应图块，分别核对像素来源、尺寸、首次与后续引用；纯文本模型没有视觉图块，只在原位置收到受限会话文件引用。`guided-media.mjs` 另验证原生合成引导排队只发 1 次请求、保留隐藏开发者角色、重开后引用继续递增。
- 已发与历史：`inline-image-history.mjs` 验证图片与视频共存、队列编辑/暂停/恢复、失效原件不出站且恢复其余草稿，失败尝试不继续标为发送中。纯图及图文冷读、原件预览均使用 0 个内核；历史改发只能移动该条目的原有图片，实际提交沿用原图和视频预览，后续分支消息不混入。实景在 `out/inline-image-editor/`、`out/inline-image-wire/` 和 `out/inline-image-history/`。
- 放行证据：`typecheck`、`arch:guard`（699 个 TS/TSX 文件，0 违规）、两端构建通过。178 项定向测试通过；9 次生产离屏 Electron 验收全部通过，页面异常 0，启动的各场景内核全部回收。模型请求由原生 SDK 发往隔离回环端点，未调用付费模型。
- 项目边界与清理：生产代码从协议经桌面 IPC、会话池到 Worker 共用已授权附件下标及原生富文本；清除旧的盲取 `richText.slice(1)`、重复文件核验上下文和重复模型选择器。旧草稿和回执无可核验位置时保留旧布局，不推断图片位置。桌面的新增状态是草稿锚点、编辑历史、顾问设置草稿/应用指纹及会话展示投影；现有 Worker 轮次结算绑定实际投递回执，不复制媒体字节、另设权限或重写调度。无新增持久化数据库、无新增窗口进程。
- 遗留技术债：仍锁定 OMP `19.7.1`，SDK 补丁增删合计 `368 → 598`（新增差异 +173/−57，零 Rust）。除 5.2 顾问接口外，合成引导需要 SDK 保留已有富文本选项、让原生附件同行排队并从其历史通知恢复分支引用。必须先由上游提供等效接口或删除已冗余补丁，再增加补丁；升级时复核补丁适用性和两组原生回环。
- 剩余问题：完整 `verify:s15:upgrade` 的静态准入通过，但本机 Bash 工具的描述与参数哈希不匹配。单独还原原始 HEAD、隔离安装后复测，报告的两个差异及实际哈希与当前逐项相同；未调整运行时准入指纹（`out/inline-image-wire/sdk-head-gate.json`）。不阻断本轮专项验收，但不能对外声称完整 SDK 门禁全绿。Windows 偶发锁住退出后的隔离测试目录，内核回收不受影响。

#### 生产代码净增成本（本轮三项合计）

只计本次归属的生产代码，不含测试、原型、文档、生成物和单列的 SDK 补丁。

| 模块 | 新增 | 删除 | 净变化 |
|---|---:|---:|---:|
| 桌面主进程 | 168 | 41 | +127 |
| 桌面预加载与共享契约 | 14 | 5 | +9 |
| 桌面渲染 | 2271 | 523 | +1748 |
| 协议 | 173 | 5 | +168 |
| 会话池与历史 | 223 | 16 | +207 |
| Worker | 1050 | 158 | +892 |
| **合计** | **3899** | **748** | **+3151** |

#### 引导目标磁盘附件快照回归

- 复现：选取两张本地 PNG 启动 `/guided-goal`，旧内核先回执、主进程先删快照，导致访谈首轮没有出站请求；内嵌粘贴走不同暂存路径，未触发此问题。
- 修复：内核复用现有附件准备并在读入原件、复制到会话后确认；主进程沿原路径释放，不等模型完成。取消或准备失败不留等待回执。生产 +13/−14，净减 1 行，涉及 Worker 和桌面主进程；新状态所有者 0，协议及 SDK 补丁变化 0，无新增遗留技术债。
- 验收：使用隔离源码副本构建桌面并与新编译内核联调，`inline-image-wire.mjs --guided-disk`、`--text --guided-disk`、`--guided`、`--text --guided` 均通过。磁盘场景在回复阻塞时确认快照已释放；视觉收到两张图，纯文本收到两个会话文件引用。25 项定向测试及受改文件类型检查通过，原生引导排队仍只发一次。当前共享工作区的其它渲染改动另有类型、构建及行数守卫错误，不在本修复内；隔离副本的架构守卫通过。

---

## 6. M3-S3 收口记录（2026-12-18）

**放行结论**：M3-S3 全栈实现（OMP 极薄补丁 + `@omp-bot/protocol` + `@omp-bot/worker` 交互 PTY 与 `--local-pty` 零内核本机终端 + `@omp-bot/host-core` + `apps/desktop` 主进程/预加载/渲染层）已全部完成并通过验收：
- **静态与补丁门禁**：`bun run arch:guard` 通过（534 文件 0 违规，全部业务文件 ≤ 400 行）；`bun run typecheck` 0 错误；OMP `19.7.1` 补丁净增 **+38 行**（321 → **359 / 600 行**，0 Rust，**0 守护进程补丁**，距 430 软上限余量 71 行）；`scripts/verify-s15-upgrade.allowlist.json` 已刷新，`observeStatic` 0 差异且 `scripts/verify-s15-upgrade.test.mjs`（9/9）全通过。
- **单测与构建**：新增 3 组 M3-S3 专项单测（8 项测试 / 39 项断言全通过），`apps/desktop/src` + `project-services.test.ts` 共 **360 / 360 通过**；`bun run build:worker`（308.83 MiB 单文件）与 `bun run build:desktop`（699 分块，最大 465.7 KB ≤ 500 KB）全部通过。
- **离屏 Electron 全链路与真实模型验收**：`apps/desktop/e2e/m3-s3.mjs`（冷态多标签本机终端、Agent 交互 PTY 读写与单停、后台服务只读输出与停止、双主题与窄窗覆盖、**实测 CLS = 0.002**、6 张实景截图、0 页面错误、100% 内核回收）全通过；本地 `7863` 端口真实模型 `apps/desktop/e2e/m3-s3-real-model.mjs`（`workbuddy/cn:deepseek-v4.1-flash` 真实发起 `bash(pty:true)`、终端自动展开、键盘交互回传 `TOKEN_7863_OK` 并准确回复、0 错误）全通过；既有 `m3-s2.mjs`、`m3-s1.mjs`、`stream.mjs` 回归全部通过。

**放行进入 M3-S4（编码前须先开展 M3-S4 当期前端原型采访并获确认）**。

### 遗留技术债

- **本期新增遗留技术债：无**。
- 既有技术债更新：`M3-TD-1`（`service-leases.ts` `persist → session` 模式切换误释租约缺陷）因本期产品拍板将后台服务精简为「只读 + 停止 + 退出即停」且不开放模式切换，**当前路径不会触发**（留待未来如需开放持久化切换时一并清偿）；`M3-TD-3` 与 `M3-TD-4` 保持原登记，不阻塞放行。

### 剩余问题

| 编号 | 剩余问题 | 影响 | 是否阻塞放行 | 后续处理安排 |
|---|---|---|---|---|
| M3-S3-R1 | 本机 macOS 环境未安装全局 `typescript-language-server`，`verify:s15:upgrade` 静态门禁（0 差异）与 9/9 单测已通过，但隔离运行时探针在 `isolatedPath()` 检查工具路径时中止 | 仅影响本机 macOS 跑运行时探针，不影响补丁静态一致性或产品运行时 | 否 | 在已安装 `typescript-language-server` 的 CI 或 Windows 环境复跑完整 `verify:s15:upgrade` 探针 |
| M3-S3-R2 | **已清偿（2026-12-18）**：修复 `packages/worker/src/adapter/usage-stats.ts` 隔离 `agentDir` 下通过 `PI_CONFIG_DIR` 隔离 `stats.db` 及 SQLite `localtime` 日期口径对齐、修复 `usage-stats.test.ts` 临时目录避开 `wrapped` 临时路径过滤并恢复全局环境，以及更新 `apps/desktop/e2e/permission.mjs` 在断言 `.dk-result summary` 前先展开自动折叠轮次 | `usage-stats.test.ts` 连续双跑 14/14 断言通过且零污染本机 `~/.omp/stats.db`；`permission.mjs` 离屏全通过（0 页面错误、100% 内核回收） | 否 | 已闭环，无需后续处理 |
| M3-S3-R3 | Windows x64 ConPTY 实机验证尚未在本次 macOS 开发机上执行 | 代码已严格遵循 `pi-natives` Windows ConPTY、`Process.fromPid(pid)?.killTree()` 与 `powershell.exe`/`cmd.exe` 兼容契约 | 否 | 合入 `dev` 后在 Windows x64 机器或 CI 复跑 `m3-s3.mjs` 验收 |

### 原定后续功能（非本期遗留）

- M3-S4（Precise / Goal / Loop + Pause / Schedule） ～ M3-S6（`$`/`$$`、热态 7 域 Mention、Slash 动态补全与系统通知）；
- M4 全量管理中心与 M5 IDE 级工作台外设。

---

## 7. M3-S4 收口记录（2026-12-18）

**放行结论**：M3-S4 全栈实现（OMP 极薄 +9 行补丁 + `@omp-bot/protocol` + `@omp-bot/worker` 零 SDK 编排层与适配器 + `@omp-bot/host-core` 跨休眠唤醒闹钟与冷读还原 + `apps/desktop` 唯一互斥模式胶囊、顶部全局暂停 NoticeBar 与独立暂停按钮、概览定时任务与斜杠内联微芯片）已全部完成并通过验收：
- **静态与补丁门禁**：`bun run arch:guard` 通过（576 文件 0 违规，`orchestrator/` 零 `@oh-my-pi/*` 导入，全部业务文件 ≤ 400 行）；`bun run typecheck` 0 错误；OMP `19.7.1` 补丁净增 **+9 行**（359 → **368 / 600 行**，0 Rust，距 430 行软上限余量 62 行）；`scripts/verify-s15-upgrade.allowlist.json` 已刷新，`scripts/verify-s15-upgrade.test.mjs`（9/9，28 断言）全通过。
- **单测与构建**：新增 3 组 M3-S4 专项单测（`workflow-modes.test.ts`、`pool-schedule-and-cold.test.ts`、`slash-token.test.ts`，7 项测试全通过），全仓 697 项可用单元测试（2 项 Windows 专属跳过）全部通过；`bun run build:worker`（309.00 MiB 单文件）与 `bun run build:desktop`（699 分块，最大 465.7 KB ≤ 500 KB）全部通过。
- **离屏 Electron 全链路与真实模型验收**：`apps/desktop/e2e/m3-s4.mjs`（内联 `/goal` 芯片与气泡、Goal 自动续跑与无进度防空转、唯一底栏胶囊与详情浮层暂停/恢复/放弃、Precise/Plan 互斥、独立 `⏸/▶` 按钮与会话顶部单行全局暂停 NoticeBar、右侧概览定时任务与 2s 跨休眠自动唤醒派发、**实测 CLS = 0.0044**、0 页面错误、2/2 内核回收）全通过；本地 `7863` 端口真实模型 `apps/desktop/e2e/m3-s4-real-model.mjs`（`workbuddy/cn:deepseek-v4.1-flash` 真实调用隐藏 `goal` 工具完结目标并完成 Precise 精准问答，0 页面错误、1/1 内核回收）全通过；7 张暗/亮主题实景截图逐帧核验通过；既有 `m3-s3.mjs`、`m3-s2.mjs`、`m3-s1.mjs`、`permission.mjs`、`stream.mjs` 回归全部通过。

**放行进入 M3-S5（编码前须先开展 M3-S5 当期前端原型采访并获确认）**。

### 遗留技术债

- **本期新增遗留技术债：无**（既有的 `M3-TD-1`、`M3-TD-3`、`M3-TD-4` 保持原登记，不阻塞放行；当前累计补丁 368 / 600 行，仍低于 430 行软上限 62 行）。

### 剩余问题

- **本期新增剩余问题：无**（既有环境项 `M3-S3-R1` 与 `M3-S3-R3` 保持原登记，不阻塞本期放行）。

### 原定后续功能（非本期遗留）

- **Loop 循环模式（`/loop`）**：经本片原型阶段用户明确拍板暂缓（「先不做 loop 吧」），延后至后续独立切片再行评估与接入；
- M3-S5（旁支协作与高级编排：BTW / Tan / OMFG / Vibe / Cleanse） ～ M3-S6（`$`/`$$`、热态 7 域 Mention、Slash 动态补全与系统通知）；
- M4 全量管理中心与 M5 IDE 级工作台外设。

---

### 7.1 M3-S4 目标模式 8 项缺口收敛补充记录（2026-12-18）

**收敛范围（0 行新增 OMP SDK 补丁，仍维持 368 / 600 行）**：
1. **`synthetic: true` 全链路透传**：引导访谈与目标自动续跑改为经由 `OmpSdkAdapter` 内部 synthetic 通道投递 `session.prompt(..., { synthetic: true })`，以 `role: "developer"` 落盘且跳过 `onUserPromptSubmitted()`，彻底杜绝英文模板泄漏至对话流气泡与冷读历史。
2. **`sendGoalModeContext({ deliverAs: "steer" })` 实时注入**：流式运行期间执行目标 `create` / `resume` 时主动向 SDK 注入目标上下文 steer 消息，与官方 TUI/RPC 行为一致。
3. **引导目标访谈越界兜底退出**：`workflow-port.ts` 追踪单轮非 `goal` 工具调用；引导访谈中若助手未调 `goal create` 却已调其他工具，轮次结束时自动退出 `guided` 态并回收 `goal` 工具与互斥占位。
4. **防空转活动摘要按单轮切片**：`computeContinuationActivity()` 改为记录 `agent_start` 时的 `session.messages.length` 并仅对本轮新增消息切片计算，修复首轮有工具、次轮纯文本时误复用旧摘要导致提前停跑的缺陷。
5. **会话重开经 `GoalRuntime.onThreadResumed()` 自动暂停**：`reconcileFromHistory()` 同步内核状态并调用官方 `onThreadResumed()` 默认策略，会话重开时自动将此前活跃目标切为 `paused` 并重置计时器，避免无人值守静默消耗 token。
6. **词元预算 UI 调整 + `/goal budget|show|set` 补齐**：新增内联 `GoalBudgetEditor`（数字输入 + `50k / 100k / 200k / 不限` 快捷档位，零额外弹窗、零 CLS）挂载于底栏模式胶囊浮层与右侧概览目标全貌弹窗，后端从 `budget-limited` 调高预算后自动恢复 `active`、互斥守卫与 `goal` 工具；斜杠路由补齐 `/goal budget <上限|off|不限>`、`/goal show` 与 `/goal set <目标>`。
7. **`goal` 工具对话流中文语义展示**：复用轻量化 `ToolRow`（`Target` 图标），按 `op` 呈现「设定/完成/暂停/恢复/放弃/查看 目标」中文动词与简洁目标摘要，严守零重卡片、零 CLS 契约。
8. **`/guided-goal` 多行文本与草稿附件支持**：协议 `SessionGoalActionParams` 扩展 `attachments`，桌面主进程复用受控草稿附件核验器（仅 `op: "guided"` 放行并释放快照），斜杠路由支持 `/guided-goal` 多行输入与草稿附件。

**验收证据**：
- `bun run arch:guard` 通过（635 个 TS/TSX 文件，0 违规，所有业务文件 ≤ 400 行，Tailwind CSS v4 约束全通过）；`bun run typecheck` 0 错误。
- 4 组目标专项单测（`workflow-modes.test.ts`、`pool-schedule-and-cold.test.ts`、`slash-token.test.ts`、`tool-data.test.ts`）**17 / 17 全通过**（130 项断言）；全仓 `bun run test` **700 / 706 通过**（剩余 6 项为 Windows 既有的 ConPTY `M3-S3-R3` 与 `model-switch.test.ts` `finally` 目录清理 `EBUSY`，22 项业务断言全通过）。
- `bun run build:worker`（336.91 MiB 单文件）与 `bun run build:desktop`（727 分块，最大 465.7 KB）通过；离屏 Electron `apps/desktop/e2e/m3-s4.mjs` 全通过（**CLS = 0.0075**、0 页面错误、2/2 内核回收，含胶囊浮层与全貌弹窗内联预算编辑、`/goal budget 100k`、`/goal show` 与零 synthetic 泄漏实景截图核验）。

- **本次收敛新增遗留技术债**：无。
- **本次收敛新增剩余问题**：无（Windows ConPTY 项沿用既有 `M3-S3-R3` 登记）。

### 7.2 模式两两互斥与概览浮层修复记录（2026-12-18）

**修复范围（0 行新增 OMP SDK 补丁）**：
1. **模式两两互斥彻底切换**：`/plan`、`/vibe`（预留槽位）、`/precise`、`/goal`（含 `/guided-goal` 与暂停中/达预算目标）严格两两互斥。暂停中目标继续占据 `WorkflowModeGuard` 槽位（不挂 `goal` 工具、不阻睡）；切入 Plan / Precise 时 `exitGoalIfActive()` 改为彻底放弃目标（状态归 `inactive`、历史记 `dropped`），不再残留 `paused` 目标在退出其他模式后重新冒出。
2. **前端目标撰写态互斥**：`beginGoalCompose()` 迁入 `runtime/workflow.ts`，进入目标撰写前自动退出计划模式（清除临时计划模型）或关闭精准模式；`planEnter` / `preciseToggle(true)` / `goalCreate` / `goalGuided` 均先清除残留撰写态；计划退出且无已批准计划时同步关闭右侧失效的计划标签。
3. **概览始终绝对定位浮层**：`SessionOverview` 在宽窗/窄窗、抽屉开合下均为主区右上角绝对定位浮层，移除 `data-overview-side` 两列网格占位，概览开合不再挤压主对话与输入框。

**验收证据**：
- TDD 新增/调整用例：`workflow-modes.test.ts`、`goal-history-and-guard.test.ts`、`workflow-adapter.test.ts`（真实 `createAgentSession`）、`workflow-and-plan.test.ts`（+3 互斥用例）、`session-overview.test.tsx`（+1 布局用例），均先红后绿。
- `bun run arch:guard` 0 违规（`workflow-modes.ts` 397 行）；`bun run typecheck` 0 错误；桌面源码单测全通过；Worker 单测除既有 ConPTY / `model-switch.test.ts` 环境项外全通过（基线同样失败）。
- 重建 `build:worker` 与 `build:desktop` 后，新增离屏 Electron `apps/desktop/e2e/mode-exclusion-overview.mjs` 全通过（概览开合输入框 `x`/`width` 零偏移、计划→目标→精准→计划互斥、暂停目标切计划后零残留、0 页面错误、内核全部回收），实景截图输出至 `out/mode-exclusion-overview/`（深/浅双主题）。

- **本次修复新增遗留技术债**：无。
- **本次修复新增剩余问题**：`apps/desktop/e2e/m3-s4.mjs` 第 104 行仍等待已下线的 `[data-goal-detail-dialog]` 全貌弹窗（目标全貌已改为右侧抽屉标签），该脚本在本次修复前即已过时；影响：M3-S4 旧 E2E 后半段无法执行，不阻塞本次放行；后续处理：将该段改为断言右侧抽屉「目标全貌」标签。

### 7.3 原生复用第一批：V0、F1、F3（2026-12-18）

[工作单与范围](omp-native-reuse.md#2-执行顺序与首批任务) · [目标与定时规则](../specs/m3-s4-autonomous-modes.md) · [服务日志规则](../specs/m3-s3-terminal-and-services.md)。Windows x64、Bun 1.4.5、OMP 19.7.1。**第一批已放行**：V0、F1、F3 及单独确认的 `/goal show` 修复功能断言通过。按用户明确授权，仅本批豁免 S3、S4 全程 CLS 超限的阻塞效力；两项实测仍为未通过，原阈值与后续批次验收要求不变。§7.2 的旧弹窗等待已删除。

| 工作单 | 本次行为、唯一状态来源与清理 | 生产文件 | 新增 / 删除 / 净增 |
|---|---|---:|---:|
| V0 | 只调整验收，核对选中的目标标签、正文与真实续跑上下文，退出计划后检查计划入口消失。未恢复旧弹窗。 | 0 | 0 / 0 / 0 |
| 单独确认的 `/goal show` 修复 | 概览卸载时第一次命令只展开概览。改为从会话目标快照选取当前目标或最新历史，命令、胶囊和概览共用标签键。删除 `goalDetailSeq`、挂载监听和重复标题拼装，仅会话抽屉持有选中与开合态。 | 桌面 7 | +39 / −47 / −8 |
| F1 | 桌面输入与按钮 → 协议 → Host → Worker 只接收 `{ id }` 正安全整数或 `{ all: true }`，删除缺参全撤和宽松透传。只有显式 `all` 全撤，新增定时的正文可多行。沿用原生定时列表与取消操作；原生命令拆词不校验目标，保留桌面语法及跨进程边界校验。 | 桌面 5、协议 2、Host 3、Worker 6 | +81 / −57 / +24 |
| F3 | OMP 守护进程持有日志。Worker 核验服务与代次，空终端输出回退到文本；ANSI 干扰脱敏判断时按可见文本检查，命中后只发脱敏文本。删除渲染层累加，按代次交给 `TerminalBuffer` 整窗更新，选区复制同一正文。游标仍是写入位置，不是增量起点。 | 桌面 2、协议 1、Worker 1 | +30 / −43 / −13 |

- **成本口径**：按本批开始时的工作区归属统计，排除并行改动。生产文件去重 25 个，+150 / −147，净增 3；目标列表投影等价移动 11 行另计（物理增删 +161 / −158）。测试与探针 12 个文件 +574 / −117，文档为两份规格和本记录，生成物入库 0。新增业务状态所有者、上游导入路径、运行时覆写均为 0；本批补丁 +0 / −0，当前工作区已有 +471 / −127，共 598 行。未升级 SDK；升级时复核原生取消语法和 `logs(follow: false)` 尾窗、代次与 ANSI 行为。
- **验证**：`bun run arch:guard`、`bun run typecheck`、`bun run build:worker`、`bun run build:desktop` 通过。`bun --no-env-file test` 定向 15 文件 65 项通过、513 个断言，含真实 OMP 会话与 PTY / 非 PTY 服务探针、跨代响应隔离。以下均为创建即隐藏、隔离配置的 Electron，使用离线模型端点和真实 Worker，不代表在线模型验收。
- **V0 / F1**：`node apps/desktop/e2e/mode-exclusion-overview.mjs` 通过。`node apps/desktop/e2e/m3-s4.mjs` 跑通目标暂停、编辑预算并取消、继续、关闭、概览收起和展开时各一次 `/goal show`、胶囊复用、多目标、模式互斥、全局暂停与审批。两项待发下 7 组无效输入均留稿、列表不变，数字、`#编号`、按钮和显式全撤结果正确，取消场景模型请求 0。2 秒定时真实休眠唤醒，纪元 1 → 2，触发、请求、回复结算各一次，退出回收 2/2，页面错误 0。最终全程 CLS 0.0537，超过 0.05。
- **F3**：`node apps/desktop/e2e/m3-s3.mjs` 仅比对日志正文。静默不增长、追加一次、两条同文都保留、ANSI 双主题、脱敏前后选区复制、清空、401 行滑到末 400 行、关标签重开及停服均通过，回收 1/1，页面错误 0。打开日志至停服 CLS 增量 0.0000；全程 0.1602，超过 0.01。截图位于 `out/m3-s3/` 和 `out/m3-s4/`。

#### 遗留技术债

V0、目标修复、F1、F3 均无新增技术债。上游补丁总量已接近 600 行硬门槛，属本批外既有负担，不以此授权增加补丁。

#### 剩余问题

- **V0 / S4**：CDP 记录到首轮、目标详情尚未打开时，正文区域 `::before` 单次偏移 0.0457。单独隔离在途全景改动后 S4 为 0.0079，不能替代主工作区结果。本批不阻塞；修复阅读背景布局后复跑 `m3-s4.mjs`。目标标签修复与 F1 无其他剩余问题。
- **F3 / S3**：首个交互 PTY 自动并排展开时累计已达 0.1573，此时服务尚未启动；CDP 显示输入器宽度从 944 缩到 552 像素，正文遮光层也被计入。本批不阻塞；修复抽屉布局后复跑 `m3-s3.mjs`。服务日志本身无其他剩余问题。

### 7.4 原生复用第二批：F2a、F2b（2026-12-19）

两项并行实施，功能与专项验收通过。2026-12-19 用户明确放行第二批 F2a、F2b，完整 S4 布局门禁仍未过；仅本批豁免，不改门槛。沿用 OMP 19.7.1，不切换 C3，不升级，不迁移历史。

| 工作单 | 生产文件 | 新增 / 删除 / 净增（扣除平移） | 测试与探针 |
|---|---|---:|---:|
| F2a 受管投递 | 桌面 6、协议 3、Worker 6 | +385 / −141 / +244 | 6 个文件 +631 / −2 |
| F2b 休眠交接（含共用的 Host 回执路由） | Host 5 | +88 / −100 / −12 | 2 个文件 +220 / −20 |

- **成本**：相对本批开工快照，生产代码 20 个文件物理 +495 / −263，扣除相同代码块平移 22 行后 +473 / −241，净增 232。规格两份 +13 / −3，另有本记录；生成物入库 0。上游导入路径增删 0、运行时方法覆写增删 0，补丁变化 +0 / −0，既有 +471 / −127 共 598 行。
- **F2a**：原生 `scheduledPrompts` 仍是唯一持久化列表。立即和到期复用 `runPrompt`，删除先撤再发、重复状态通知和渲染端预建轮。接纳事件 `schedule_fired.queued` 区分空闲与流中，`message_end` 的 `scheduleId` 关联实际交付，不抢主轮或普通插话附件。接纳后失败只结算一次。明确未送达经 `schedule_return` 回原窗口，原会话暂停队列接收原文，肯定回执后才撤项，不动草稿。修复新会话仅添加定时项就退出时，原生建档尚未完成即被封存的问题。
- **F2b**：删除 Host 第二份列表及对不可唤醒槽的反复计时。仅从已有槽的休眠、暂停、启动和关闭状态选取闹钟；失败槽保留冷快照供重开，热态空列表覆盖旧值。退回请求按窗口、会话、纪元和请求号匹配，不随主轮结算丢弃。
- **状态与兼容**：新增业务状态所有者 0。Worker 仅为本次投递关联原生回调、队列消息和未决项，主进程只路由回执。升级时复核 `onPromptAdmitted`、原生退回、排队对象身份及 `flush` 与 `dispose` 顺序。原生无满足桌面绑权、录制及休眠交接的统一入口，保留热态计时与休眠唤醒；仅在原生等价接入验证通过后移除。
- **验证**：`bun run arch:guard`（733 文件）、`bun run typecheck`、`bun run build:desktop`、`bun run build:worker --out-dir <隔离目录>` 通过。默认 Worker 正在使用，离屏以同一桌面产物配隔离编译的单文件 Worker，不替换运行中的程序。`bun --no-env-file test` 精确路径两组 35 文件 205 项、3 文件 11 项均通过。含真实受限适配器、HTTP 回环与 JSONL，对照接纳前拒绝、接纳后费用预检、模型失败、双击撞到期、流中排队、暂停恢复、取消竞态、销毁重开和未确认退回；双槽验证过期热槽、失败不饿死其他槽、权威空列表与跨代隔离。
- **离屏**：`mode-exclusion-overview.mjs` 通过。`m3-s4.mjs` 功能断言全部通过：2 秒定时唤醒纪元 1 → 2，触发、请求、结算各 1；流中同轮两条用户消息、2 次请求、1 次结算；模型拒绝不回填、不重发；移除隔离模型后原文回暂停队列，保留草稿，新增轮和请求均为 0。回收 3/3，页面错误 0。双主题实景见 `out/m3-s4/06-schedule-followup-{dark,light}.png`、`07-schedule-return-{dark,light}.png`。

#### 遗留技术债

无新增持久化债务。退回未确认或结果未知时，当前 Worker 阻止自动重发和休眠；明确关闭或崩溃后只恢复原生列表，不保证跨进程恰好一次。此边界不阻塞功能验收。

#### 剩余问题

- **完整 S4 布局偏移（不阻塞第二批）**：全程 CLS 0.0772，超过 0.05。唤醒前已为 0.0527，唤醒增加 0.0015，跟进、失败与退回增加 0.0230。CDP 另次定位到首轮正文遮光层 `::before` 单次 0.0457，后段主要是输入区与待发区高度变化。独立普通会话复跑 F2 全段为 0.0244，不能替代全程结果。保留阈值，待阅读背景布局处理后复跑完整 `m3-s4.mjs`。
- **既有 Windows 清理失败**：另跑 Worker `model-switch.test.ts` 为 1 通过、2 失败，均在 `finally` 删除临时目录时报 `EBUSY`（196、234 行）。不计入上述 216 项通过数；不阻塞 F2 功能判定，沿用原清理问题单独处理。

### 7.5 原生复用第三批：F4、F5（2026-12-19）

[工作单](omp-native-reuse.md#2-执行顺序与首批任务) · [输入规则](../specs/m2-s2-input.md) · [目标恢复](../specs/m3-s4-autonomous-modes.md)。两项并行实施，专项通过；通用附件和历史验收各有一处未通过，未沿用第二批放行授权。

| 工作单 | 生产文件 | 新增 / 删除 / 净增（扣除平移） | 测试与探针 |
|---|---|---:|---:|
| F4 粘贴菜单 | 桌面 1 | +8 / −3 / +5 | 2 个文件 +102 / −31 |
| F5 冷热历史、放弃与重开 | 协议 3、Host 1、Worker 5、桌面 5 | +225 / −390 / −165 | 8 个文件 +693 / −40 |

- **成本**：相对本批开工快照，生产代码 15 个文件物理 +240 / −400，扣除图标与文案平移 7 行后 +233 / −393，净减 160。另有离屏验收入口 3 个文件 +11 / −11、规格两份 +9 / −1、第二批裁决与本记录；生成物入库 0。OMP 19.7.1 生产导入路径增删 0、方法覆写增删 0、补丁变化 +0 / −0，既有 +471 / −127 共 598 行。
- **F4**：沿用项目原生设置，只在正阈值且达到行数时自动展开菜单。删除把零当成已达阈值的判断。保留折叠卡片和手动选择；无新增协议字段或状态。离屏入口分别校验 S2 场景目录和子进程的临时目录，将已核验的独立守护根传给 Electron。
- **F5**：当前运行目标仍归 `goalRuntime`，新增业务状态所有者 0。当前父链的只读投影供 Host 和 Worker 共用，`GoalHistoryItem.status` 增加 `history`，不改变运行状态枚举。扁平或缺时间的记录保留原文与统计，不补造时间、胶囊或控制权。概览和详情共用状态展示，切叶后旧标签不代选其他目标。删除两套重复累计、过期历史重造目标、重复扫描和两份状态图标。
- **F5a**：受限原生会话实测 `dropGoal` 仅落无数据 `none`，`replaceGoal` 直接写新目标，切精准先退出目标再写 `precise`。只在前态及相邻事件能确定时判放弃，不把任意 `none` 视为放弃。工具完成先记 `complete`，随后桌面结算的 `none` 与 `goal-completed` 不丢完成态。
- **F5b**：原生暂停回调发生在恢复返回前，修复前两轮被清为零；结束于 Plan、Precise 的分支还会多写 `goal_paused`。现仅恢复分支末模式允许的合法目标，回调前已关联标识、轮次和互斥槽。普通重开和已置入同一原生目标均保留两轮、默认暂停；两个互斥反例均无误写、无派发。
- **验证**：Windows x64、Bun 1.4.5。`bun run arch:guard`（737 文件、0 违规）、`bun run typecheck`、`bun run build:desktop`、`bun run build:worker --out-dir <隔离目录>` 均通过。`bun --no-env-file test` 定向 32 文件 149 项通过（桌面 35、Host 与协议 54、编排 30、适配 22、受管投递 8）。同一份真实 SDK JSONL 对照 `getBranch`、`buildSessionContext`、`readScheduledPrompts`，切叶后目标跟随父链，定时取全文件最新快照，冷读哈希不变、0 Worker。
- **离屏实景**：`node apps/desktop/e2e/s2-input.mjs input-attachments-paste-threshold` 通过，零阈值、默认 99/100 行、10/11 行、1000/1001 字符、长单行、手动 XML、取消还原，0 会话 Worker、0 模型请求。`bun --no-env-file packages/worker/src/adapter/verification/desktop.mjs goal-history` 通过，中文正文搜索打开旧记录、只读复制入口、同标识两轮热重开暂停，离线端点仅初始两次请求，回收 2/2、页面错误 0。`mode-exclusion-overview.mjs` 通过。双主题实景见 `out/f45/{paste-off,paste-default,01-history-list,02-history-detail,03-resumed}-{dark,light}.png`。同一桌面配隔离编译 Worker，未替换运行中的程序。

#### 遗留技术债

- **F4**：无新增。上游自动菜单判断仍属 TUI，升级时对照正阈值和行数边界。
- **F5**：Host 为零进程冷读仍须保留原生目标字段判定，不引入 SDK。现有兼容约束不阻塞专项；升级时用同一日志复核 `goalFromModeData`、终态落盘和 `onThreadResumed()` 回调顺序。上游提供无 SDK 运行时依赖的等价冷读入口后移除字段镜像。

#### 剩余问题

- **F4**：另跑 `input-attachments` 在图片预览关闭后的焦点断言失败（`s2-input-attachments.mjs:75`），未走到该脚本后段。未改图片交互；独立粘贴专项通过，不代表附件全项通过。需单独处理焦点恢复后复跑。
- **F5（当时失败记录）**：`bun run verify:desktop:history` 停在 `history.mjs:102`：已显示问答回执和收起的工具组，脚本仍等展开明细。与[流式工具组自动收起](../specs/stream-auto-collapse.md)的旧组规则不一致，后续分支步骤未执行。未修改 Ask 行为或放宽断言；需单独对齐后复跑。以上两项均不阻断各自专项结论，完整门禁未通过。后续 §7.8 记录该阻断已解除，以较后一次复跑为准。

### 7.6 原生复用第四批：A4、A1、A3、A2、A5、B2（2026-12-19）

相对本批开工快照，生产文件去重 9 个，+87 / −99，净减 12，等价平移 0。Worker 7 个 +66 / −79，Renderer 2 个 +21 / −20。测试及探针 9 个 +543 / −109，规格 4 份 +12 / −1，另有本记录，生成物入库 0。A4 与 A2 共用的 Plan 文件按日志和切模分别计数。

|工作单|生产增 / 删 / 净|移除项、唯一写者和保留边界|
|---|---:|---|
|A4|+19 / −21 / −2|Plan 端口只收路径与原选择，适配器用 `prePlanJournalData` 配对读端。删除编排器的日志字段拼装；OMP 写 JSONL，桌面保留审阅与临时切换协同。|
|A1|+5 / −12 / −7|原生 `matchesAuthAccountSelector` 替代四字段副本；桌面仍要求唯一命中，不把固定账号降级为模糊选择。|
|A3|+2 / −17 / −15|原生 `buildUsageCredential` 替代两种手拼凭据，支持探测保留区域、组织与档案字段；不改变授权、缓存或显示聚合。|
|A2|+34 / −21 / +13|原生 `setModel` / `setModelTemporary` 负责切模鉴权。删除发送前重复检查，合并立即和延迟切换的失败出口，补上直调中文脱敏和按完整路由恢复；保留撤回、重绑与端点隔离。|
|A5|+6 / −8 / −2|创建与角色写入取消未消费的预读；删除冷进程任务缓存刷新。编辑、删除保留身份校验；保留写后回读和活动会话派发前刷新。|
|B2|+21 / −20 / +1|删除独立加减，窗口按本轮未送达票据投影等待数；首条用户消息和定时消息不消票。结束清空投影，迟到拒收不改新轮票据，不重复归还已送达附件。|

- **发现次数**：隔离探针按真实调用栈分列。创建时显式 Hub 2→1、原生暂存 1→1、冷进程额外刷新 1→0；角色写入显式 2→1，其余 0；编辑、删除各显式 2→2、额外刷新 1→0。重名创建、无效角色显式 1→0。读取 1，启停、覆盖各 2。不是所有操作都只发现一次。
- **验收**：`bun --no-env-file test` 定向 18 个文件 82 项通过。覆盖 Worker `plan-mode-adapter`、`model-switch`、`plan-mode-orchestrator`、`goal-branch-history`、`goal-resume`、`provider-usage`、`provider-usage-view`、`provider-priority`、`subagent-definitions`、`input-delivery-and-fallback`，Host `plan-pool`，Main `agent-settings`、`provider-usage`，Renderer `plan-model`、`workflow-and-plan`、`session`、`model-switch`、`steer-feedback`。真实会话验证无原模型、同模型换档、手动覆盖、重开还原固定路由，普通、计划内手动及流中撤回凭据均不误切。`bun --no-env-file packages/worker/src/adapter/verification/subagent-settings-check.mjs` 通过 10 个隔离阶段及正式冷进程；`bun run arch:guard`、`bun run typecheck` 通过。
- **兼容成本**：协议、业务状态所有者、运行时覆写新增 0；新增 `@oh-my-pi/pi-ai/auth/policy`、`@oh-my-pi/pi-ai/auth/usage-cache`，删除 `@oh-my-pi/pi-coding-agent/task/index` 导入。升级时复验两个选择函数、用量字段、Plan 日志和固定路由、原生鉴权失败时序与代理刷新。OMP 19.7.1 不变，补丁变化 +0 / −0，已有 +471 / −127 共 598 行。

#### 遗留技术债

无新增。原生缺少无界面完整 Plan 宿主，仍保留审阅、延迟切模、工具恢复；仅在原生受限会话可等价处理时撤掉。

#### 剩余问题

第四批专项无。上批两项通用门禁仍按 §7.5 单列，未重跑或豁免；本批不将其记为通过。

### 7.7 C3.1 热调度对照：不切换生产路径（2026-12-19）

锁定 OMP 19.7.1，Bun 1.4.5。四个进程分别运行两种投递和两种输入，各自隔离配置、JSONL 和 HTTP 回环，均使用 `requireS2` 受限工具和初始化绑权。受管组用 `OmpSdkAdapter`，原生组用同一个 `openDesktopSession` 入口返回的 `session.scheduledPrompts.start()`，没有并挂两套计时器。每组先加 1 小时项 #1，再加 1 秒项 #2；顺序均为 `[2,1]`。

|观察点|桌面受管|原生直接启动|
|---|---|---|
|暂停跨过 #2 到期 250 ms|列表 `[2,1]`，无开轮、无请求|已出现 `agent_start`，列表只剩 `[1]`，尚无请求|
|恢复至结算|先 `schedule_fired` 再 `agent_start`，实收 1 次，用户消息 1 条，桌面结算 1 条|实收 1 次，用户消息 1 条，桌面结算 0 条；两组最终均只剩 #1|
|先完成计费轮，再由费用上限拒绝 #2，窗口不确认退回|退回原文 1 次，发出错误轮结束，列表和最终文件均为 `[2,1]`|原生退回钩子收到相同原文 1 次，但只有 `notice`，列表和最终文件均为 `[1]`。两组均只请求并记录了计费轮的用户消息|

- **结论**：原生队列排序与持久化继续复用，不能直接接管热投递。`PromptScheduler` 的构造器接收 `deliver`，已创建实例的 `start()` 没有注入参数；`AgentSession` 将其绑定到内部 `prompt`。内核接纳不等于桌面交付完成，原生退回钩子也不等待窗口确认。不能靠监听事后补写、重新添加原文或另建计时器弥补。
- **成本与清理**：仅增加对照边界和本记录，临时探针与四份工作目录已删除。生产、入库测试、生成物、协议、状态所有者、上游导入、运行时覆写及补丁增删均为 0。未启动 C3.2 补丁验证或 C3.3 切换。

#### 遗留技术债

保留 F2 的热态定时、忙重试和在途约束，跨休眠仍由 Host 唤醒；不阻断现行路径。仅在同一原生实例能调用受管投递、暂停与回源对照通过且能删掉旧循环后移除。

#### 剩余问题

原生直接启动会在暂停中移除到期项，且拒绝时不等窗口确认，阻断直接替换。C3.2 的 SDK 接入点不在已准入清单，现有补丁 598 行、硬门禁 `<600`，不得用未审批的回收量抵扣。待上游提供等价入口，或单独通过接入点评审和补丁成本门禁后再推进。

### 7.8 原生复用余批：调用边界与保留裁决

起点为 `dev` 的 `edd6eb36` 加前四批和当时在途工作；按开工时的文件快照计本次增删，不按整个工作区计算。环境为 Windows x64、Bun 1.4.5、OMP 19.7.1。表中仅计生产代码；共用文件按职责拆账，纯搬移从增删两列同时扣除。保留裁决不是新增执行路径。

| 工作单 | 生产文件数 | 新增 / 删除 / 净增 | 删除的判断、唯一写者和升级复核点 |
|---|---:|---:|---|
| A6 | Worker 1 | 2 / 4 / −2 | 主子会话都交给 `runExtensionCompact` 处理参数；空参、字符串、选项、失败及重绑不重发启动事件。 |
| A7 | Worker 1 | 3 / 8 / −5 | 词法包含复用 `pathIsWithinLexical`；异盘、同前缀兄弟、`..name`、大小写对照。真实路径、创建前后身份与补偿仍由桌面核验。 |
| A8 | Worker 2 | 5 / 4 / +1 | 两处改用 `cli/ps-model` 终态表，查询不加 RPC。实测重启短暂发出 `exited` 且原因为 `restarting`，保留租约与代次复核。 |
| A9 | Worker 1 | 5 / 22 / −17 | 总览、模型、项目共用 `sumConversationTokens`，独立打包 258 B，无 React。保留前 30 名、并列、全量分母和明细缺失语义。 |
| A11 | Worker 2 | 42 / 15 / +27 | 导航回给的图片和附件尾部用于改发，不把旧正文覆盖新稿。原生还会回收旧隐藏消息中的来源，故仅沿用原条目授权的会话内来源；保留音频、锚点、旧叶保护、分支前缀及确定未提交时回滚。 |
| A12 | Worker 2 | 5 / 4 / +1 | 用原生 `shellCommand`，缺失才读实际命令；删 Eval 自造调用号。无 broker 不冒认外层 ID，同文并发仍独立答复，展示脱敏不参与授权。 |
| B1 | 协议 1、主进程 1、渲染 1、Worker 3 | 70 / 23 / +47 | 可选 `steerTurnId` 传现有 `agent_start.turnId`，主进程透传，Worker 在异步附件准备后核原轮。不把布尔返回值当拒收：`onPromptQueued` 才移交，明确拒收还附件、暂停队列，入队后报错不重发，未知先核对。窗口仍持有待发及下一轮草稿。 |
| B4 | 渲染 2 | 9 / 6 / +3 | 保留同步范围匹配，纠正复用用户气泡后误将父级任务当成用户输入的问题。初始任务及后续父级消息均展示原文；定向用户补充保留预览和送达标记。 |
| B6 | Worker 2 | 10 / 10 / 0 | 复用协议的 SSH 端口、选择器和资源规则及 SDK `tools/read-json` 边界。裸 `q` 与百分号编码键不等价，保留展示、物理锚点、SQL、问图与授权。 |
| B11 | Worker 1 | 6 / 3 / +3 | 已用绝对量改用 `resolveUsedFraction`，不由剩余值反推。每日四桶、失败数、主力模型仍取明细。 |
| B12 | Worker 2 | 7 / 15 / −8 | 由 SDK 决定深度与 `task` 挂载；真实子请求深度 1 不暴露，深度 2 仅许可时暴露。保留父级、角色与桌面白名单交集、`exec` 展开、后代范围和逐次审批。 |
| 仓内初始化 | 渲染 4 | 94 / 160 / −66 | 合并普通发送、Plan 和自主模式的注册、首建与快照回填，32 行平移另计。已有热会话同步提交，不多让出一次微任务以免插话先发；欢迎页失败能重试、切页不串写。 |
| C1 | Worker 4 | 78 / 63 / +15 | Plan 保存、打回、压缩、清空、保留五种动作不减。原生压缩错误分类与持久会话 ID 替代本地推断；删重复恢复工具和写盘。取消或失败不标送出，忙时不丢审阅；成功清空仍在原日志、计划和审批范围内。 |
| C2 | Worker 4 | 49 / 53 / −4 | 当前目标归 `goalRuntime`；只对已交付续轮计活动，普通空轮可续一次，空续轮或摘要重复停止。保留 Guided、预算、暂停、队列、用户停止与互斥；不引入拒绝受限会话的 RPC 控制器。 |
| C4 | Worker 2 | 37 / 22 / +15 | 保留原生解码、换行与 `OutputSink`，`runInteractiveBashPty` 绑定 `ui.custom`。Windows 退出后仍可能有直属控制台占用工作目录，只在本机专用进程内等 PTY 退出并回收自己的子进程，不按名称杀进程。 |
| C5 | Worker 2 | 8 / 3 / +5 | 保留原生 Tab 线程，改为用已有插件同步加载。源码态 `inbox.bind` 会早于构造器取得退订函数就回放 `close`。仅批准本机 `__omp_worker_tab` 的分派指纹变更；不改 SDK、选择器集合或消息协议。 |
| C6 | 主进程 1 | 9 / 14 / −5 | 冷 Git 文件读取复用物理包含校验；目录链接指向仓外时拒绝。保留暂存抵消后的净差异、冷态零 Worker；图标和上下文展示不加载 TUI 私有模块。 |
| 前批回归 | 渲染 5 | 91 / 32 / +59 | 复用既有分支入口和实际答案来源。只读历史保留整轮分支，并能选定某次提问截断；分支不混入后续回答。概览、抽屉和正文锚点不再挤动输入器。图片预览复测等待真实关闭和原卡焦点，不调业务状态。 |
| 只读预览与审阅 | 渲染 13 | 61 / 395 / −334 | 修复统一抽屉丢失的键盘归焦。删除无调用方的旧分栏预览、重复缩放层、连续读取折叠组件、样式与 `readBundles` 状态；保留工具组、整轮与行段，回到原控件而非跨会话抢焦点。 |

**A10、B3、B5、B7–B10 生产增删均为 0。** 下列保留部分只在原生入口消除对应差异且同场景复测通过后删除：

- **A10、B3**：日期继续处理无效值、时区和已过期额度，不为等价换算新增深层依赖。原生离线目录可命中同名旧端点、建缺失库、清坏行，在线覆盖会写回；草稿发现的 `result`、404 回退及 Anthropic 头不同。设置页继续只读覆盖前数据，显式查询才出站，不建第二份缓存。
- **B5**：原生解析裁剪换行且接受 `list extra`，保留桌面参数门禁。用真实内置注册表逐项核对目录、别名和终端标记，逐个别名用真实输入验证，不能再数旧徽标。
- **B7、B8**：原生按 ID 订阅可释放，但 12 个订阅收到 256 次无关进度仍过滤 3,072 次。保留提升观察点和原轮归属；未提升不记账、晚到终态只写一次。`terminate` 不等已取消但未退出的进程，保留物理退出屏障与已移交进程隔离。
- **B9**：实测原生分支枚举会受无关坏标签干扰，reftable 同名标签可改变分支名，`resolveRef` 还会返回缺失对象或把标签当分支。保留精确本地命名空间与提交存在性核验；并发创建不能覆盖胜出提交。
- **B10**：与 F5 共用真实 SDK 日志。目标随当前叶，定时取全文件最新快照；冷读只投影、不判续跑、不拉 Worker、不改文件。保留旧格式可读性。
- **C5 保留部分**：`cli.ts` 有启动副作用，内部选择器及 IPC 入口非独立公共 API。试验把普通命令改成异步加载时，守护子进程退出码为 0 却未就绪，已撤回。保留白名单、看护及显式拒绝路径。独立源码验证复现 Tab 首帧关闭两次均在 `#unsub` 处失败；修正后两轮 24 项全过。源码和单文件共用同一条首帧断言。

#### 7.8.1 D1、D2 与 C3 的隔离比较

| 19.7.1 变体 | 补丁文件 | 补丁新增 / 删除 / 总量 | 对上一步的裁决 |
|---|---:|---:|---|
| 开工基线 | 36 | 471 / 127 / 598 | 原始安装与补丁安装分开保存，先核原生路径 |
| D1 | 35 | 463 / 127 / 590 | 回收 8 条显式映射。14 处生产、4 处探针的类型与 Bun 解析逐条相同 |
| D2（含 D1） | 35 | 449 / 125 / 574 | 再回收 16 行。只删桌面不可达的续轮观察、结算和透传，保留原生拆队、首轮、批次、父调用、取消与共享任务内容 |
| C3.2 临时接入点 | 37 | 454 / 128 / 582 | 不合入。即使能容纳补丁，交付语义也不等价 |

- **D2**：并发 1，跨两次真实 Eval 复用池。首代 2 项成功；同名重开代次递增，3 项分别成功、取消、失败，每项只结算一次。无桌面宿主的两项成功，复用同一个原生代理。未触碰共享 `assignment` 的恢复与其他消费方。
- **C3.2 / C3.3**：对同一实例做可选投递实验，未传参数时验证原生默认行为。覆盖同毫秒、首项后暂停、超长定时、重载、宽限、等待审批、流中跟进、收尾与未确认退回。候选 8/9，首项退回未确认时连续收到 `7,7,7,7`，桌面为 `7,8`。阻断替换；不改上游移除/重试策略，不引入双时钟。临时接入和少 27 行的模拟切换都不计生产收益。原生能在不丢项、不饿死后项的前提下交回发送控制权后再考虑切换。
- **指纹审核**：静态差异分别限定在 3、10、12 个已评审字段。运行时仅 Bash 的说明与结构两项：对比两次真实首请求，挂载桌面交互后只多可选布尔参数 `pty` 和对应说明，原参数及选择器不变。原生公共路径覆盖 D1 所删映射；不为后续升级留兼容层。

#### 7.8.2 验收与成本

| 验收范围 | 命令或入口 | 结果 |
|---|---|---|
| 工作区 | `bun install --frozen-lockfile`、`bun run verify:s15:upgrade`、`bun run arch:guard`、`bun run typecheck` | 未变更锁文件。未审核差异 0；扫描 741 个文件，0 违规，类型通过 |
| 定向回归 | `bun --no-env-file test` 指定渲染、主进程及调用方；单列审阅、输入器、抽屉、用量；另跑协议、Worker 和升级门禁调用方 | 分别 143/143、46/46、85/85；范围有交集，不合计 |
| 独立安装与成对构建 | 各候选 `bun run upgrade:omp 19.7.1 --skip-registry`，逐项审核后加 `--skip-install --refresh-allowlist --verify`。以新 Worker 绝对路径和编译清单运行 `packages/worker/src/adapter/verification/entries.mjs`，再 `bun run build:desktop`、`bun run verify:desktop:entries` | D1、D2、C3.2 均通过工程门禁，分别 385、409、385 项，另各 9 项升级防线、28 项单文件探针及真实 M0 流式和工具请求。C3.2 **未通过业务对照**，不交付 |
| 最终 D1 + D2 + C5 | 按同一流程重建；C5 相对 D2 只变 1 项分派指纹、0 项运行时差异 | 409 项、升级 9 项、M0 两个实机场景、源码 Tab 立即关闭、单文件 28 项通过。三入口两次退出分别回收 4、2 个内核，页面错误 0 |
| 离屏 Electron | `apps/desktop/e2e/` 的 S2 输入、魔法词、工作树和分派，另跑 `providers`、`provider-usage`、`history`、`message-edit`、`read-preview`、`git-branch-review`、`permissions`、`mode-exclusion-overview`、`m3-s1` 至 `m3-s4` | S2 去重 27 个场景；其余所列场景通过。改发 16 次请求；只读快照、截断分支、冷审阅、键盘归焦和双主题窄窗通过。第三批图片、历史两项阻断解除 |
| 生命周期与布局 | 租约探针、`bun run verify:s15:jobs`、S3 终端与服务、S4 定时与目标 | 租约 17 项、作业 24 项通过。S3 全程 CLS 0.0065（≤0.01），S4 为 0.0308（≤0.05）；2 秒唤醒只发送、结算一次，7 组无效取消均未出站。本轮无豁免 |

以生产文件去重计，桌面 24 个（+308 / −646）、Worker 28 个（+313 / −242）、协议 1 个（+2 / −0）。共 53 个，物理 +623 / −888，扣除 32 行平移后 **+591 / −856，净减 265 行**。前四批净增 63，按各批相对开工快照累计，专题净减 202 行。单测 33 个文件 +1455 / −373，离屏 15 个 +156 / −72，探针与验证工具 6 个 +47 / −13，指纹清单 +12 / −19，规格 6 份及本记录另计，生成物入库 0。补丁按 SDK 实际变动而非补丁文本统计，见 §7.8.1。

新增业务状态所有者 0、运行时方法覆写 0。唯一新增跨进程字段为 B1 的可选轮次标识，复用现有轮次，不迁移历史。窗口只记交互焦点和草稿。已删除分栏预览、重复折叠和初始化、重复计划恢复、8 项映射及不可达续轮处理；没有预留第二套调度、并行写入或实验开关。验收摘要、双主题截图和成对构建在本机 `out/native-reuse/19.7.1-batches/`，不随仓库提交。

#### 遗留技术债

- 19.7.1 补丁仍有 35 个文件、574 行，高于 430 行软目标，低于 600 行硬线。不阻断本次交付；优先由上游接回会话和扩展挂点，不能为压行数删除权限、恢复或退出保护。
- 新复用 `pi-agent-core/compaction`、`pi-coding-agent` 的 `cli/ps-model`、`tools/read-json`、`extensibility/extensions/compact-handler`、`session/session-settle` 和 `omp-stats/client/data/view-models`（均在 `@oh-my-pi/` 下）。Tab 由动态包导入转为已有打包插件定位同一原生文件。升级复核子路径、字段语义、分派及源码与单文件首帧；上游解决同步回放顺序后可撤 Tab 专用加载。无新增 SDK 补丁或依赖版本变更。
- C3 继续用 F2 唯一热态投递路径，Host 只负责跨休眠唤醒。仅在原生路径能保持退回确认、后项公平性且可整体删除本地循环时重评。不阻断现行功能。

#### 剩余问题

本次交付范围内未通过的生产验收：无。定时替换的反例只阻断已撤回的候选，不计作已完成的原生迁移。此前两批的布局豁免不延用；本节记录的是本次实测结果。
