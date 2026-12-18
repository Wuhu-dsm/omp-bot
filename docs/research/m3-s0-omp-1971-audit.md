# M3-S0 源码实证报告：OMP 19.7.1 原语核验、补丁预算与能力边界

> **S0 快照。** 下文 311 行 / 23 文件是当时补丁记录，不是现行规模。现行补丁变更 574 行。
>
> **锁定版本**：`@oh-my-pi/pi-coding-agent@19.7.1`（全套 13 个 `@oh-my-pi/*` 包锁定 `19.7.1`）  
> **基准提交**：本地 `dev` `86d1177`（Phase 1 M0–M2-S2 全验收 + OMP `19.7.1` 升级自动化 + M2.5 第一波止血 + 全量可见角色动态加载）  
> **关联文档**：[路线图](../plans/desktop-architecture-and-roadmap-v1.md) · [M3 技术规格](../specs/m3-orchestration-and-pty.md) · [M3 切片交付计划](../plans/m3-delivery.md) · [升级自动化规格](../specs/omp-upgrade-automation.md)

以下全部结论均经 `@oh-my-pi/pi-coding-agent@19.7.1/src/`（简写 `omp/src/`）、`@oh-my-pi/pi-natives@19.7.1`、`@oh-my-pi/pi-agent-core@19.7.1`、`@oh-my-pi/pi-tui@19.7.1` 与本仓现有源码、`patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch`（当时 311 行 / 23 文件）只读实证得出，无猜测、无旧版推演。

---

## 1. 核心裁决：路线图旧补丁假设复核与真实预算

对照 `19.7.1` 真实源码，早期路线图为 M3 预估的 5 组补丁中，**4 组已可 0 补丁实现**，真正刚需的新增极薄 TS 补丁集中在 **交互 Bash PTY**、**受限模式工具准入（`propose`/`goal`/可选 `vibe`）** 与 **守护进程服务 PTY 接管修正**。

| 补丁项 / 能力 | 路线图原假设 | `19.7.1` 实证结论 | 仓库口径估算 (`+`+`-`) |
|---|---|---|---|
| **并发 `toolCallId` 审批 / `ToolUiFactory` / 结果观察** | 需改 `context.ts`/`wrapper.ts`/`runner.ts` | **0 补丁**。`19.7.1` `presentApproval` (`tools/approval.ts:965-981`) 已透传 `toolCallId`/`parentToolCallId`；`ApprovalBroker` 原生发 `tool_approval_*` 事件；本仓 `ApprovalScope` ALS 已隔离并发调用 | **0 行** |
| **`observeNestedToolCalls` 嵌套子工具透视** | 需改 `wrapper.ts` | **0 补丁**。Eval `tool.*` 与 Bash 挂载命令均经 `toolRegistry`（已被 `ApprovalScope` 包裹）；Advisor 经 `preloadedPreparedExtensions`（受限模式仍绑定 `tool_call`/`tool_result`）；Eval prelude 经公开 `session.getEvalPreludes()` 包装 | **0 行** |
| **非破坏性 `cloneBranch` / 队列 UUID / 限额确认 / `backgroundLifecycle:"desktop"`** | 需改 `session-manager.ts`/`agent-session.ts` | **0 补丁**。原生已有 `cloneCurrentSession()`+`createBranchedSession()`、`onPromptQueued`+`withdrawQueuedMessage`、`setUsageFallbackConfirmer`+`CostGate`；UI 控服直调 `launch/services.ts`（无需新增 lifecycle 枚举） | **0 行**（若强需按引用原地 promote 队列或放开 Bash 内 `o2ctl services`，分别 ≤10 / 4–8 行） |
| **`sdk.ts` `renderBlocks` 与 Chat 截断** | 需改 `sdk.ts` | **0 补丁**。Chat 截断用 `preloadedPreparedExtensions` `context` 钩子；不可盲开 `tuiTranscript:true`（`tools/wait.ts:452` 会改变 `wait` 轮次结束语义），桌面未做 `:::tabs/cards/stats` 暂不启用 `renderBlocks` | **0 行**（后续按需 ≤5 行） |
| **交互 Bash PTY 注入点（必需）** | 改 `bash-interactive.ts` + `bash.ts` | **必需**。`runInteractiveBashPty` (`tools/bash-interactive.ts:99-261`) 强耦合 `pi-tui`/`PtyConsole`/`ui.custom`；注入 `interactivePtyRunners` WeakMap，**保留 `PI_NO_PTY=1`** 隔离非交互与子代理 | **~35–42 行**（2 文件） |
| **受限模式工具与导出（必需）** | 路线图仅提分模式启停 `propose`/`goal` | **必需**。`tools/registry.ts:1019` 受限模式跳过 `propose`；`registry.ts:852` 与 `sdk.ts:4496,4599` 禁 `goal`；`package.json` 未导出 `./goals/*`、`./vibe/*`、`./cleanse/*`；`executor.ts:557` 现存 patch 写死 `keepAlive=false` 与 Vibe 冲突 | **~26–37 行**（按切片分批引入：`propose` ~8–10、`goal` ~10–15、`vibe` ~6–10、`cleanse` ~2） |
| **守护进程服务 PTY 接管（强建议）** | 路线图提服务输入/接管/重启/持久化 | **1 行必打 + 15 行建议**：`daemon/units.ts:1888` 需抑制已 `attach` 时的 `TerminalQueryResponder` 避免与 `xterm.js` 双份应答乱码（1 行）；`daemon/{protocol,server,units}.ts` 补 PTY `resize`（否则锁死 120×40，~15 行）；按安全需求可选 `generation` 守卫（~14 行） | **16–30 行**（复用既有补丁文件） |

### 补丁预算总账与红线口径

仓库硬门禁按 `scripts/upgrade-omp-lib.ts:6` 与 `verify-s15-upgrade-static.mjs:47-61` 统一采用 **`changed = totalAdded + totalRemoved < 600`、零 Rust、单文件 ≥ 40 行瘦身提醒**（替代路线图早期 `≤ 8 文件 / < 500 行` 旧口径）：

- **当时 `19.7.1` 基线（S0 当时记录）**：**311 行 / 23 文件**（`+257 / -54`，净增 `+203`，单文件最大 39 行，余量 **289 行**）。下列 A 到 F 是当时 311 行的分项。现行补丁变更 574 行。
  - A. 子代理宿主策略与观测（12 文件，207 行）；
  - B. 守护进程租约与原子停服（5 文件，61 行）；
  - C. 受限 Eval 白名单与接线（`sdk.ts`，19 行）；
  - D. 显式空 `spawns` 修复（2 文件，11 行）；
  - E. 内部子路径导出（`package.json`，7 行）；
  - F. `externalHost + waitShellJobs` 文案边界（2 文件，6 行）。
- **机械可回收项（21 行，不改变运行时行为）**：`dist/types/task/host-policy.d.ts`（17 行）与 `dist/types/task/index.d.ts`（2 行）可移至 `packages/worker/src/adapter/` 本地 `declare module`；`daemon/protocol.ts` 的 `connected` 声明（2 行，已在 `service-leases.ts:45` 本地声明且运行时存在）可删。
- **M3 预算控制**：设定 **M3 软上限 ≤ 430 行**（基线 311 + M3 新增预估 77–109 = **388–420 行**，触发软上限即执行 21 行回收），确保向 M4/M5（含 `setHostedRelay`）预留 **≥ 170 行**缓冲。

---

## 2. 域 1 实证：工作流编排、专用模型与运行策略

### 2.1 11 类工作流能力分层与阻塞点

| 能力 | `19.7.1` 真实归属 | `restrictToolNames:true` 影响 | 关键源码定位与架构约束 |
|---|---|---|---|
| **Plan Mode** | 状态/写保护/强收敛在 `AgentSession` + `plan-mode/*`（已导出）；**进出/审阅/压缩执行/模型切回全在 `InteractiveMode`** | **阻断**：`tools/registry.ts:1019` 跳过 `specialToolCommands`（`propose` 在 `tools/resolve.ts:199`） | 强收敛 `#enforcePlanModeDecisionAtSettle` (`agent-session.ts:16316`) 硬依赖 `ask`+`propose` 同时在 registry；**写保护漏斗**：`write`/`edit`/`task` 有硬保护，但 `InteractiveMode` 未移除且内核未硬拦 `bash`/`ast_edit`/`eval` |
| **Vibe Mode** | 引擎 `vibe/runtime.ts`（无 UI，未导出 `./vibe/*`）；工具切换与进出在 `InteractiveMode` + `AgentSession` | 冲突：`tool-policy.ts` 拒 `vibe_*`；**与现有 `executor.ts:557` patch 直接冲突** | 现有 patch 写死 `keepAlive = !host && ...`，会导致 Vibe 持久化子 worker 首轮后即被判死 (`vibe/runtime.ts:1536`)；且 Vibe worker 绕过 `structured-subagent.ts` 的 `host.prepare`/`host.run` |
| **Precise Mode** | **100% SDK 原生**（`AgentSession` + `TurnRecovery.#handlePreciseModeStop` `turn-recovery.ts:1580-1751`） | 无影响（不改工具表） | 依赖 `resolveJudge`（`@judge`→`@tiny`→当前模型）+ `runEphemeralTurn`，单轮最多纠偏 3 次 |
| **Goal / Guided Goal** | 记账/状态在 `AgentSession.goalRuntime`；续跑防空转在 `InteractiveMode` 及无 UI `modes/rpc/rpc-goal.ts` | **三重阻断**：`tools/registry.ts:852`、`sdk.ts:4496,4599`、`rpc-goal.ts:240,359` 均禁 `goal`；未导出 `./goals/*` | Guided Goal 非独立持久化模式，仅临时启 `goal` 注入访谈提示，由模型调 `goal({op:"create"})` 切入正式 Goal；`cfgGoalContinuationModes` 默认仅含 `["interactive"]` |
| **Loop Mode** | **纯宿主层内存编排**（`AgentSession` 零感知）；无 UI 工具库 `modes/loop-{limit,condition}.ts`（已导出） | 无影响 | 结算后 800ms 复检预算及 `--while`/`--until` 条件命令（`executeBash`，0=真/1=假/>1=条件损坏停循环）；条件命令须走桌面审批策略 |
| **BTW (`/btw`)** | **100% 无 UI 模块**（`session/btw-*.ts` + `modes/rpc/rpc-btw.ts` 均已导出） | 无影响（`runEphemeralTurn`，无工具） | 共享主会话 Prompt Cache 不污染主 JSONL；历史落盘 `<artifactsDir>/btw-history/`；支持 `<inject>` 纠偏与分支；活跃态/未落盘写队列须纳入 `trySleepIfIdle` |
| **Tan (`/tan`)** | **仅在 TUI** `modes/controllers/tan-command-controller.ts`（无 SDK/RPC 封装） | 上游 `:284` 裸建克隆未设 `restrictToolNames:true` 且 `hasUI:false` | 热分叉持久化会话为后台 `task` 作业，复用 `wireTools` 保缓存，成品发至 `agent://<cloneId>`；桌面复刻时**必须**补齐 `restrictToolNames:true` + `SessionToolPolicy` + 子代理审批桥 |
| **OMFG (`/omfg`)** | 解析/历史回溯验证纯函数 `modes/controllers/omfg-rule.ts`（已导出）；交互流在 `omfg-controller.ts` | 无影响（`runEphemeralTurn` + `TtsrToolInspector` + `ruleJudge`） | 最多 3 轮自动修订并校验历史违规命中，用户确认后写 `.omp/rules/` 或 `~/.omp/agent/rules/` 并热注 `session.ttsrManager`；须校验写盘目录边界 |
| **Cleanse (`/cleanse`)** | 引擎 `cleanse/*`（`CleanseRunUi` 抽象，未导出 `./cleanse/*`） | `cleanse/agent.ts:73-115` 硬编码 `getProjectDir()` 且自建无受限/无审批 `toolSession` | 若纳入 M3，须补 `./cleanse/*` 导出并在 Worker 重写 `CleanseAgentRuntime` 注入桌面 `cwd`/`agentDir`/`SessionToolPolicy`/审批 |
| **Pause (`/pause`)** | **内核原生无 UI 单例** `@oh-my-pi/pi-agent-core` `agentPauseGate`（顶层已导出） | 无影响 | 在模型调用前与工具调用前安全挂起（流与已启工具跑完）；因 1 活跃会话 = 1 Worker，天然作用域精确到当前会话及其子代理；暂停态须阻睡，`dispose()` 兜底释放 |
| **Schedule (`/schedule`)** | **SDK 原生无 UI** `session.scheduledPrompts` (`session/scheduled-prompts.ts`，已导出) | 无工具依赖，但有**休眠与录制双冲突** | 默认惰性需调 `.start()`；支持相对时间、钟点与 `reset`/`limit`（+30s 宽限）。① Worker 休眠会丢内存定时器，须由 `host-core` 托管闹钟或阻睡；② `#deliverScheduledPrompt` 直调内部 `session.prompt` 绕过 `OmpSdkAdapter.prompt()` 的 `DesktopRecording` 与权限绑定，须经适配器统一派发 |

- **模式互斥矩阵**：`plan` / `vibe` / `precise` / `goal` 四模式严格互斥；`loop` 可正交叠加，但禁止与 `goal` 自动续跑同时触发（`interactive-mode.ts:3081`），且 `reset` 型 loop 禁止与 `vibe` 并存（`:3175`）。
- **`@plan` 专用模型**：OMP `config/model-roles.ts:61` 已内置 `plan` 角色；`plan-mode/model-transition.ts` 与 `plan-mode/journal.ts` 提供无 UI 切换决策与 `mode_change` 持久化；本仓 `86d1177` 已将 `AgentModelRole` 改为动态加载 OMP `/model` 全部可见角色（`visibleRoles()`），**冷配置侧已原生覆盖 `@plan`**，M3-S2 只需在运行时接入临时切模、延迟恢复与 `mode_change` 落盘。

### 2.2 `openDesktopSession` 四项关闭策略的 M3 评估结论

| 选项 | `19.7.1` 实际行为定位 | M3 决策 |
|---|---|---|
| `disableModelFallback: true` | 关闭 4 条客户端自动切模：重试回退链、额度预检回退、缺凭据回退、上下文自动升档（`turn-recovery.ts:2557,2609,3461,3639`、`session-maintenance.ts:4686`）；不影响同供应商多凭据轮换 | **默认维持 `true`**（守住显式选模、不静默扣费契约）；后续若开用户显式开关，须向 UI 投影真实 `ServingModel`/`isFallback` |
| `disableServerSideFallback: true` | 清空 Anthropic `fallbacks` 与 Factory Droid `refusalFallbacks` 并校验实际返回模型（`settings-stream-fn.ts:82,125-131`） | **默认维持 `true`**（远端静默换模透明度最低） |
| `cacheWarming: "off"` | 与 `providers.cacheWarming` 取低值（`off < streaming < idle`）；`"streaming"` 仅在活跃长工具/审批/子代理等待期保活 Prompt Cache 并在超窗时桥接压缩，轮次结束立即停止；`"idle"` 空闲期每 30 分钟内发保活请求（`session/cache-warmer.ts`） | **严禁开 `"idle"`**；**M3 建议评估将上限放开至 `"streaming"`**（由用户配置决定开关，并向前端投影 `cache_warming_start/end`） |
| `PI_NOTIFICATIONS=off` | 拦截 `pi-tui` `notifyTerminal()` 写 stdout 控制序列与 Linux `notify-send`；**注意 `tools/ask.ts:520-531` 在 `hasUI:true` 时会在 Worker 内直调 `notifyTerminal()`** | **Worker 侧永久保留 `PI_NOTIFICATIONS=off`**；桌面系统级通知统一由 Electron 主进程基于协议事件与失焦状态原生触发，严禁与工具 `notify` 混用 |

---

## 3. 域 2 实证：交互式 Bash PTY 与命名服务高级控制

### 3.1 交互式 Bash PTY 关键事实与隔离方案

- **`PI_NO_PTY` 全仓仅 5 处引用**：普通非交互 `bash` 与用户 `!`/`!!` 均不设 `useUserShell`/`pty`。`bash.ts:1192-1195` 在 `launch.enabled` 为真时已向模型暴露 `pty` 参数，目前在执行期被 `PI_NO_PTY=1` 降级。
- **子代理权限防泄漏方案**：因根会话与子代理均设 `hasUI:true`，直接删除 `process.env.PI_NO_PTY = "1"` 会让所有子代理意外获得 `pty` 能力。采用 **`interactivePtyRunners` WeakMap 仅绑定根会话 + 永久保留 `PI_NO_PTY=1`**，零漂移隔离非交互 Bash、`!`/`!!` 与所有子代理。
- **单文件 Worker 兼容性已就绪**：`bash.ts:1365-1413` 经 `shellProcessCommand()` 启动 `__omp_worker_shell_process`，本仓 `packages/worker/src/adapter/worker-host.ts:77-92` 已完整登记该选择器。
- **Windows x64 `pi-natives` `PtySession` 硬限制**（`pi-natives@19.7.1/native/index.d.ts:879-940`）：
  1. 无独立 `onExit` 回调（由 `startArgv()` Promise 结算）；`onChunk` 返回 UTF-8 `string`；
  2. `awaitsInput()` 在 Windows 恒返回 `null`、`pauseOutput()` 为 no-op（背压须在 JS 侧做 16ms/32–64 KiB 节流与有界队列）；
  3. **退出清理关键陷阱**：`SessionRuntime.close()` 调用的 `listLeftoverProcesses()` 底层 `listProcessesWithEnvPrefix()` 在 Windows 上**恒返回空数组**（`index.d.ts:3884,4726`）！交互 PTY 必须保存 `onStart(pid)`，在 `abort`/`dispose` 显式调用 `ptySession.kill()` + `killTree`；
  4. **防死锁与休眠保护**：`terminal.write`/`resize`/`signal`/`kill`/`close` 必须加入 `packages/worker/src/bridge/dispatcher.ts:181-202` 非串行直通集（否则被挂起中的 `session.prompt` 死锁）；`SessionRuntime` 须新增活跃终端计数并扩充 `SleepBusyReason`（`"active_terminals"`），防止 `persist` 服务 `attach` 期间被空闲休眠断线。

### 3.2 命名服务高级控制原语、术语消歧与实证 Bug

- **术语消歧（避免前后端语义混用）**：
  1. **终端流接管 / 断开接管**：`daemon.attach(unit.id)` / `tunnel.close()`（实时看输出+敲输入，断开不停服）；
  2. **外部进程收编 / 解除收编**：`open({ adopt: pid })` / `op: "detach"`（仅对 `adopted: true` 生效，移出面板不杀进程；注：Windows 非开发者模式普通账户下 `#adoptProc` `fsp.symlink` 日志可能报 `EPERM`）；
  3. **脱管持久化模式**：`op: "mode" { mode: "detached" }`（Windows 下强置 `pty:false` 并重启，`attach` 降级为 250ms 轮询 `output.log` 只读流，且不可切回 `session`）。
- **原生原语与本仓现状**：`daemon/protocol.ts` + `units.ts` + `launch/services.ts`（已导出）已原生具备 `send`、`attach`、`adopt`、`detach`、`restart`（保 `unit.id`/`leases` 刷 `generation`）、`mode`（`persist`/`session`/`detached`）、`logs`；当前 `proc-policy.ts:67-107` 仅放行 `write proc://<id>/kill`，拒绝服务 stdin 与 `/mode` 写入。
- **实证必现 Bug（须在 M3-S3 修复，0 上游补丁）**：`packages/worker/src/adapter/service-leases.ts:178-181` 在 `open` 拦截中见 `hold !== "leases"` 立刻调用 `client.release(result.lease)`；当执行 `persist → session` 切换时（`launch/services.ts:629` 先 `open` 再 `mode`），租约会被秒退导致服务被 daemon 空闲逻辑瞬间强杀，且 `refresh():211` 会因缺少 `label` 误释租约。
- **双模式复用同一 `xterm.js` 抽屉协议**：`bash(pty:true)` 与命名服务 `attach` 可统一走 `terminal.*` 命令 + `terminal_*` 事件，通过显式 `capabilities` 区分 6 项差异：首屏历史（服务须先 `attach` 缓冲再拉 `logs` 去重衔接）、可写性（`detached`/`adopted` 禁写仅发信号）、动态 resize、关闭抽屉语义（PTY 最小化保活 vs 服务断开隧道不停服）与输出消费管线（PTY 须走 `TerminalGraphicsDecoder`+`OutputSink` 回传模型）。

---

## 4. 域 3 实证：本仓零补丁适配微缺口清单

1. **并发审批 `toolCallId` 透传缺口**（`packages/worker/src/adapter/ui-bridge.ts:94-96`、`tool-approval.ts:64`）：`ui.approve` 当前未把 `opts?.toolCallId`/`opts?.parentToolCallId` 传入 `approveTool`，导致 Eval prelude 触发审批时 ALS 外层为 `"eval"` 而匹配不到 prelude 身份；`ask` 调 `formDialog` 也可直接读 `approvalInvocation("ask", ui)?.id` 补齐 `toolCallId`。前端 `apps/desktop/src/renderer/runtime/session.ts:304,310` 解除 `chat.requests[0]` 串行约束即可并发展示与答复。
2. **嵌套子工具透视路径**：在 `ApprovalScope` 回调区分 `call.parentId !== undefined`（覆盖 Eval `tool.*` / Bash 挂载）+ 包装 `session.getEvalPreludes()`（覆盖 prelude）+ `preloadedPreparedExtensions` 监听 `tool_call`/`tool_result`（覆盖 Advisor）+ 消费 `bash` 原生 `details.toolCommands`（覆盖特殊挂载命令）。注：`eval` 内部直调辅助 `__shell__`/`__write__` 绕过 `wrapper.ts`，若需实时进行中事件需挂 `eval/js/tool-bridge.ts`，当前仅先消费其 `statusEvents`/`changes`。

---

## 5. 域 4 实证：输入增强与现有桌面前端基线

### 5.1 Python Eval 快捷输入（`$` / `$$`）
- **语法差异**（`modes/controllers/input-controller.ts:218-299`）：`$`/`$$` 必须**紧跟空白**（防 `$HOME` 误触发），单 `$` 过滤粘贴的终端提示符（`looksLikePastedShellPrompt`），折叠粘贴开头不触发。
- **执行与状态共享**（`session/eval-runner.ts:39-276`）：`$` 注入上下文（`role:"pythonExecution"`），`$$` 排除；默认 `python.kernelMode:"session"` 与模型 `eval` 工具**共享同一常驻 IPython 内核**（Worker 休眠会销毁内核）。
- **必须先定契约的 3 处边界**：① 复用 M2-S2 `!`/`!!` 链路（扩展 `LocalShellFact.kind?: "bash" | "python"`）；② `local-shell.ts` 与 `evaluateSleepIfIdle` 补齐 `session.isEvalRunning`/`hasPendingPythonMessages` 互斥与休眠守卫；③ **高危暗坑**：`EvalRunner` 会向 Python 内核 loopback 透传 `evalToolSession`，而 `sdk-adapter.ts:97` 无 `this.primary` 时自动取消阻塞 `ui_request`——M3-S6 Spec 须明确本地 `$`/`$$` 是隔离工具桥还是在运行期放行审批。

### 5.2 热态 7 域 `@` Mention 与冷热分级

入口 `autocomplete/mentions/{scopes,engine,arbiter}.ts`（Frame-0 同步 + 16ms 可中止并行异步 + 意图仲裁，混合最多 10 条）：

| # | 域 (`scopeId`) | 触发语法 | 插入结果 | 冷态可用性 / 风险边界 |
|---|---|---|---|---|
| 1 | `files` | `@`、`@"..."`、`@./`、`@file:line` | `@path[:line]` | **可冷态**（已有 `input-search.ts` 安全扫描）；热态切 Rust `fuzzyFind` + `dirty`/`recent` |
| 2 | `models` | `@m:`、`^model[:effort][:speed]`、`provider/model` | `^provider/id[:effort][:speed]` | **可冷态降级**（离线模型目录）；提交注册 `m<N>` 子代理伪名及在线重试需热态 |
| 3 | `chat` | `@chat:` | `agent://<pid>` / `session://<id>` | **拆半**：History 可冷态（`host-core` 索引）；Peers (`agentMesh`) 需热态/宿主层 |
| 4 | `vcs` (`git`) | `@git:`、`@#`、`#<N>`、`pr #N`、`issue #N`、SHA | `git://...`、`pr://<N>`、`issue://<N>` | **冷态禁出站**：`pi-natives/vcs` 本地读需 Worker；`gh` CLI 会出站联网，冷态严禁触发 |
| 5 | `integrations` | `@int:` | `help://eval/computer\|browser`、`mcp://...` | **仅热态**；须按桌面当前策略裁剪未启用项（如 MCP、`browser`） |
| 6 | `ssh` | `@ssh:` | `ssh://<host>/` | **补全可冷态**（仅读 `ssh.json`/`~/.ssh/config`，不建连）；读取内容需热态 |
| 7 | `secrets` | `@s:` | `@s:<id>` + `secretAtom` | **仅热态且强隔离**（`engine.ts:337` 锁定 `secrets` 时不查其他域防机密 ID 泄露，仅返回 ID 不含值） |

> 另含 4 辅助通道：`scheme://`（12 个实现 `complete()` 的内置协议）、`#action`、`:emoji:`、句中 `/skill:<name>`。冷态下输入 `@` 严禁启动 Worker 或触发出站请求。

### 5.3 Slash 动态参数补全与 M3 命令现状
- 现有 `apps/desktop/src/renderer/composer/actions/catalog.ts` 已同步 OMP `19.7.1` 全部 **96 条**内置命令，启用 25 条映射；补全正则仅匹配首个空格前且 `routing.ts:18` 一刀切拒绝所有 `/` 带附件。
- **M3 全部 12 个工作流/编排命令**（`/plan`、`/plan-review`、`/vibe`、`/precise`、`/goal`、`/guided-goal`、`/loop`、`/btw`、`/tan`、`/omfg`、`/cleanse`、`/pause`、`/schedule`）在 `19.7.1` 中均为 `handleTui`（无 ACP `handle`），必须经由 `packages/worker/src/orchestrator/` 编排而非透传 `executeBuiltinSlashCommand`。
- 附件策略须按 `input-controller.ts:224-235`（`DETACHED_DRAFT_COMMANDS`）细化：模式类与 `/btw`/`/tan` 允许携带图片草稿，`/omfg`/`/cleanse`/`/handoff`/`/schedule` 拒绝图片。
- 动态补全签名以 `SlashCommand.{getArgumentCompletions, getInlineArgumentCompletions, getInlineHint, getAutocompleteDescription}` 为准，含 8 类原生动态补全器（通用 subcommands、`/mcp`、`/effort`、`/compact`、`/reload`、`/move`、`/local`、`/model`&`/switch`）与非内置命令源（`/skill:` 等）。

### 5.4 桌面前端 4 大可扩展承接面（用于划定各切片原型门禁）
1. **统一右侧抽屉与概览（`overview/`、`subagents/workspace.tsx`）**：当前互斥抽屉枚举 `WorkspaceDrawer = 'subagent' | 'jobs' | 'review'`（`< 830px` 自动覆盖、`FilePane` 置顶），可扩展承载 `terminal`（PTY/服务接管）、`plan`（计划审阅）、`btw` 等单抽屉视图。
2. **停驻交互区（`dock/`）**：当前仅支持 `#dockRequest`（写保护 + 队首串行阻塞 `ui_request`）与 `#dockQueue`（本地待发队列）；尚无非阻塞常驻业务槽位（承载模式状态条、BTW/OMFG/Cleanse 等），须在对应切片原型阶段明确堆叠顺序、折叠规则与 Esc 优先级。
3. **对话流工具行与卡片（`stream/`）**：`TurnView` 已有 `localShell`、`ToolGroup`、`SpecializedRecord`（7 类）、`ComputerRecord`、`TurnDiffCard`、`BatchCard`；可扩展支持并发内嵌审批、嵌套子工具行、本地 Python 卡及模式/旁支回执。
4. **输入器与壳层（`composer/`、`shell/`、`panels/`）**：当前编辑器为纯 `<textarea>` + `MagicTextarea`，尚无内联原子芯片与光标后 ghost hint；`PickerKind` 与 5 页 `settingsPages` 可平滑扩展 `@plan` 角色与模式/工作流配置。
