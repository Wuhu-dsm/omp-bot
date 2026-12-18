# M3 实施计划：垂直切片拆分、前置原型门禁与进度追踪

> **当前状态**：**M3-S0、M3-S1、M3-S2、M3-S3 与 M3-S4（自主模式与全局控制：Goal / Guided Goal / Precise / Pause / Schedule 与斜杠内联指令）均已完成（2026-12-18）**。后续 M3-S5 ～ M3-S6 严格按「每片先采访当期前端原型并获确认，再编码与验收」推进，禁止跨切片一次性采访。  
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

> **补丁预算红线校验**：基线 `311` 行 + S1–S6 合计预估新增 `77–109` 行 = **`388–420` 行**（严守 M3 软上限 `≤ 430` 行与仓库硬红线 `< 600` 行，零 Rust；若逼近 430 行立即执行 21 行 `.d.ts`/`connected` 机械回收）。

---

## 2. 各切片核心验收定义（DoD）

- [x] **M3-S0 · 19.7.1 底座实证与切片规划冻结**（2026-12-17 完成）
  - 产出 [源码实证报告](../research/m3-s0-omp-1971-audit.md)、[M3 技术规格](../specs/m3-orchestration-and-pty.md) 与本交付计划，并同步更新[路线图](desktop-architecture-and-roadmap-v1.md)索引与红线口径。
  - 验证仓库 `arch:guard` 通过，确认零提前前端采访、零未经审批的补丁修改。

- [x] **M3-S1 · 并发审批、嵌套透视与底座原语**（2026-12-17 完成，0 新增补丁）
  - **后端/适配**：补齐 `ui-bridge.ts`/`tool-approval.ts`/`ask` 的 `toolCallId`/`parentToolCallId` 与 `sourceLabel` 透传；通过 `ApprovalScope` + `createNestedToolObserver` + `getEvalPreludes()` 投影嵌套工具；接通 `session.clone_branch`（`cloneCurrentSession` + `createBranchedSession`）与 `UsageFallbackConfirmer`；启用 `cacheWarming:"streaming"` 并投影 `cache_warming` / `compaction` 事件。
  - **前端与验收**：底部 Dock 多请求切换条（单请求零变化、`≥ 2` 请求横滚页签 + `i / N` + `Alt+←/→` + 独立草稿保留）、工具行「待审批 / 审批中」与「定位调用」双向联动、统一复用既有 `ToolRow` 渲染嵌套子工具（不计入主工具组计数、冷重开完整还原）、左侧栏会话菜单新增「创建分支」（运行中走活会话无损克隆、冷态 0 Worker）、15 项新增单测与离屏 Electron 全链路验收（含深浅双主题与窄窗实景截图）全部通过，0 新增 SDK 补丁。

- [x] **M3-S2 · Plan Mode 全闭环与 `@plan` 专用模型**（2026-12-17 完成，+10 行补丁，总计 321 / 600 行）
  - **底座与补丁**：新建 `packages/worker/src/orchestrator/{mode-guard,ports,plan-mode}.ts`（零 `@oh-my-pi/*` 导入，由 `arch:guard` 守护）；极薄 10 行 TS 补丁新增 `allowedSpecialTools?: readonly string[]`（`src/sdk.ts`、`src/tools/registry.ts`、`dist/types/sdk.d.ts`，零 Rust）；适配器 `adapter/plan-port.ts` 完整对接 OMP `19.7.1` 原生只读写保护、`propose` 强收敛与静默停轮（`markPlanInternalAbortPending` + `abort()`）、`@plan` 即时/流式延迟切模与原模型恢复、5 动作审阅（`compact` 延迟切模压缩 / `execute` 原生 `resetSessionContext()` 同会话清空 / `keep` 95% 窗口门禁 / `refine` 批注打回 / `save` 不关审阅另存与 `plan.autosave`）；Host-Core 新增 `plan_active` 防自动休眠与 JSONL `mode_change` 冷读还原。
  - **前端与验收**：清爽无多余按钮的默认底栏、`/p` 轻盈斜杠浮层（支持 `/plan <任务>` 与 `Shift+Tab`）、单层输入器激活态（`描述你的任务以生成计划…`、`| 💡 计划` 内联状态浮层、`#modelTrigger` `@plan` 临时徽标）、精修右侧 `PlanDrawer`（44px 无框顶栏、`目录 · N 节` 按需浮层、`<MarkdownBody>` 预览/实时防抖回写源码、极简双行底栏）与对话流 `PlanProposeCard`；576 项仓库单测全通过、`verify:s15:upgrade` 零未审差异、离屏 Electron `m3-s2.mjs`（含 7 张实景截图）及 `m3-s1.mjs`、`permission.mjs`、`stream.mjs` 回归全部通过。

- [x] **M3-S3 · 本机多标签终端、交互式 Bash PTY 与后台服务只读输出**（2026-12-18 完成，+38 行补丁，总计 359 / 600 行，0 守护进程补丁）
  - **底座**：`interactivePtyRunners` 极薄补丁（`src/tools/bash-interactive.ts` +6 行、`src/tools/bash.ts` +32 行，0 守护进程补丁、0 Rust）+ 永久保留 `PI_NO_PTY=1`（验证非交互 Bash、`!`/`!!`、子代理零 PTY 泄漏）；`packages/worker/src/adapter/interactive-pty.ts` 接管根会话 `PtySession`、`onStart(pid)` + `killTree` 清理、早期 `write`/`resize` 竞态缓冲、`active_terminals` 休眠保护；`packages/worker/src/adapter/local-pty-cli.ts`（`--local-pty`）与 `apps/desktop/src/main/local-terminal.ts` 落地零内核本机多标签终端（0 Worker），关闭标签及退出应用 100% 回收进程树与托管服务；`project-services.ts` 新增只读 `readProjectServiceLogs`（游标增量 + 剥离内部壳前缀 + 脱敏）。
  - **前端与验收**：顶栏概览图标升级为圆角三横线 SVG（不新增顶栏终端按钮），概览常驻「终端」连续新建入口与轻量「后台服务」只读/停止行，统一右侧 `@xterm/xterm` + `FitAddon` 多标签终端抽屉（双主题同步、边缘柔化、`CLS = 0.002`、Agent PTY 自动覆盖展开与单停不中断整轮）；离屏 Electron `m3-s3.mjs`（6 张实景截图 + CLS 门禁）、本地 `7863` 端口真实模型 `m3-s3-real-model.mjs`（`workbuddy/cn:deepseek-v4.1-flash` 实跑交互 PTY 回传 `TOKEN_7863_OK`）及 `m3-s2.mjs`、`m3-s1.mjs`、`stream.mjs` 回归全部通过。

- [x] **M3-S4 · 自主模式与全局控制（Precise / Goal & Guided Goal / Pause / Schedule + 斜杠内联指令）**（2026-12-18 完成，+9 行补丁，总计 368 / 600 行，0 Rust）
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
| M3-TD-3 | M2.5 收口记录中列出的 4 项工程债（`adapter/` 84 文件重组、前端样式/月面迁出 `prototypes/`、CI 与分发打包、共享 `~/.omp/` 隔离）尚未消化 | `adapter/` 持续增长将增加 M3 维护成本，但不阻断功能正确性 | 否 | 建议在 M3-S1 新建 `orchestrator/` 时按子域目录规范落位，避免继续平铺堆叠；其余 3 项另排专门工程清理窗口 |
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
