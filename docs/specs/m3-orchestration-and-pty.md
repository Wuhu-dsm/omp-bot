# M3 技术规格：Worker 工作流编排、交互式 Bash PTY 与底座契约

> **状态：M3-S0 底座契约已冻结（2026-12-17），各切片前端交互细节按「用到多少采访多少」门禁在进入对应切片前单独确认并补入切片规格。**  
> **锁定基线**：Windows x64 · OMP `19.7.1` · 本地 `dev` `86d1177`  
> **关联文档**：[路线图](../plans/desktop-architecture-and-roadmap-v1.md) · [M3-S0 源码实证报告](../research/m3-s0-omp-1971-audit.md) · [M3 交付计划](../plans/m3-delivery.md) · [升级自动化规格](omp-upgrade-automation.md)

---

## 1. 范围与研发硬门禁

M3 在 Phase 1（M0–M2-S2）已验证的进程隔离、工具准入、后台作业、子代理与输入基线上，补齐对标满血 `omp tui`（显式剔除纯终端 TUI 专属特性）的核心工作流编排、交互式 Bash PTY、命名服务高级控制、并发工具审批与输入增强能力。

- **前端原型与交互先行（硬门禁）**：本规格冻结的是底座状态所有者、安全/隔离不变量、协议增量边界与补丁红线；**任何切片涉及前端界面的视觉布局、控件形态与交互细节，必须在该切片即将启动时先结合现有桌面基线与原型开展当期增量采访并获用户明确放行，严禁提前跨切片采访或在未放行时编写前端代码。**
- **架构边界守卫（由 `scripts/arch-guard.ts` 强制校验）**：
  - `@omp-bot/protocol`：唯一线协议真相源，纯类型与编解码，禁止依赖 `@oh-my-pi/*` 或其他业务包；
  - `packages/worker/src/adapter/`：**全仓唯一允许导入 `@oh-my-pi/*` 的业务防腐层**，负责封装 SDK 原语、模式准入、PTY 运行器、守护进程客户端及无 UI 工具库；
  - `packages/worker/src/orchestrator/`：**禁止直接导入 `@oh-my-pi/*`**，仅依赖 `adapter/` 暴露的窄 TS 端口与 `@omp-bot/protocol` 类型，承接工作流状态机编排（Plan / Vibe / Precise / Goal / Loop / BTW / Tan / OMFG / Cleanse / Pause / Schedule）；
  - `packages/worker/src/bridge/`：仅消费协议与编排/适配器接口，负责串行队列与非串行直通命令分流；
  - `@omp-bot/host-core`：平台无关控制面，负责进程池、活跃终端/暂停/定时任务感知的休眠与唤醒闹钟、冷态只读路由与纪元校验；
  - `apps/desktop/src/{main,preload,renderer}`：主进程持有系统原生通知、冷态本地搜索与 IPC 授权；预加载只暴露具名接口；渲染层零 Node/Electron 特权。
- **单文件上限**：所有新增或重构业务/编排/UI 文件 ≤ **400 行**（推荐 150–300 行），完整使用中文注释与接口字段中文 TSDoc。

---

## 2. 补丁治理红线与批准清单

按 `scripts/upgrade-omp-lib.ts` 与 `scripts/verify-s15-upgrade-static.mjs` 统一口径：**`changed = totalAdded + totalRemoved < 600` 行、零 Rust、单文件 ≥ 40 行瘦身提醒**（不再以文件数量阻断）。

- **M3 内部软上限**：全仓补丁总量控制在 **≤ 430 行**（当前 `19.7.1` 基线 **311 行 / 23 文件**，M3 总新增预算 **~77–109 行**；触发软上限时优先执行 M3-S0 实证的 **21 行**纯类型/冗余声明机械回收），为 M4/M5 预留 ≥ 170 行安全垫。
- **经 M3-S0 源码实证批准的极薄补丁范围（仅限以下 3 类，其余一律零补丁）**：
  1. **交互式 Bash PTY 注入点（M3-S3，~35–42 行）**：`src/tools/bash-interactive.ts` + `src/tools/bash.ts` 导出 `BashInteractiveOptions`、`terminalEnv` 与 `interactivePtyRunners` WeakMap，保留原 TUI 路径零改动。
  2. **受限模式工具白名单与子路径导出（按切片分批引入，合计 ~26–37 行）**：
     - M3-S2（Plan Mode，~8–10 行）：`src/sdk.ts` + `src/tools/registry.ts:1019` 新增 `allowedSpecialTools?: readonly string[]`，在 `restrictToolNames:true` 下按白名单注册 `propose`（仅 `planModeEnabled === true` 呈现）；
     - M3-S4（Goal Mode，~10–15 行）：`src/tools/registry.ts:852` + `src/sdk.ts:4496,4599` 按白名单放行隐藏内置工具 `goal`，`package.json` 补 `./goals/*` 导出；
     - M3-S5（Vibe / Cleanse，~8–12 行）：`package.json` 补 `./vibe/*` 与 `./cleanse/*` 导出；调整现有 `src/task/executor.ts:557` patch 仅允许宿主显式放行的 Vibe worker 保留 `keepAlive`（常规子代理仍禁 `keepAlive`）。
  3. **守护进程命名服务 PTY 接管（M3-S3，16–30 行，复用既有补丁文件）**：
     - **必打（1 行）**：`src/daemon/units.ts:1888` 仅当 `entry.tunnels.size === 0` 时回写 `TerminalQueryResponder` 应答，防止与前端 `xterm.js` 产生双份 CSI 应答乱码；
     - **建议（~15 行）**：`src/daemon/{protocol,server,units}.ts` 新增 `{ op: "resize"; unit; cols; rows }` 解除服务 PTY 120×40 固定尺寸；
     - **可选（~14 行）**：为 `restart`/`mode`/`send`/`detach`/`attach` 增加可选 `generation` 原子守卫（若安全验收要求消除 `describe`→执行竞态窗）。
- **明确禁止打补丁的 4 项零补丁域**：并发 `toolCallId` 审批与结果观察（`19.7.1` 原生 `presentApproval` + `ApprovalBroker` + `ApprovalScope` ALS）、嵌套子工具透视（`ApprovalScope` + `preloadedPreparedExtensions` + `getEvalPreludes()`）、非破坏性 `cloneBranch` / 队列 UUID / 限额确认 / `backgroundLifecycle:"desktop"`、Chat 截断与 `renderBlocks`。

---

## 3. 状态所有者总表

| 域 / 状态 | 唯一所有者 | 核心约束 |
|---|---|---|
| 模式互斥状态机与工作流编排（Plan / Vibe / Precise / Goal / Loop / BTW / Tan / OMFG / Cleanse / Pause） | `packages/worker/src/orchestrator/` | 通过 `adapter/` 端口读写 SDK 状态；`plan`/`vibe`/`precise`/`goal` 严格互斥；不直接依赖 `@oh-my-pi/*` |
| 模式工具准入、审批实例绑定、嵌套子工具观测、`@plan` 角色读写 | `packages/worker/src/adapter/` | `SessionToolPolicy` 按当前模式动态核验；每次模式切工具后重建 `ApprovalScope` 绑定；角色配置复用 OMP 原生 `config.yml` |
| 交互式 Bash PTY 句柄与服务 `attach` 隧道 | `packages/worker/src/adapter/`（运行态）+ `SessionRuntime`（休眠/回收登记） | `terminal.*` 命令经 `bridge/dispatcher.ts` 非串行直通；Windows 必存 `onStart(pid)` 退出时 `killTree` |
| 命名服务租约与模式切换一致性 | `packages/worker/src/adapter/service-leases.ts` + OMP 守护进程 | 修复 `persist → session` 切换时的租约误释与 `label` 校验；区分接管隧道、收编进程、脱管持久化三类语义 |
| 定时提示调度与跨休眠唤醒 | SDK `session.scheduledPrompts`（持久化真相源）+ `@omp-bot/host-core`（跨休眠闹钟） | 到期投递必须经 `OmpSdkAdapter.prompt()` 统一录制与绑权，不得经内部 `session.prompt` 绕过 |
| 本地 `$`/`$$` 执行态与 IPython 内核归属 | `packages/worker/src/adapter/local-shell.ts` + SDK `EvalRunner` | 严格空白分隔与提示符过滤；纳入 `isEvalRunning` 互斥与休眠保护；明确定界工具桥权限 |
| 冷热态 `@` Mention 与 Slash 目录/动态补全 | 冷态：`apps/desktop/src/main/` + `host-core`；热态：`Worker` `UnifiedMentionEngine` / `SlashCommand` | 冷态严格 0 Worker、0 出站（禁止触发 `gh`）；`@s:` 强隔离不泄露机密 ID 与密文 |
| 系统级桌面通知 | `apps/desktop/src/main/`（Electron 原生 `Notification`） | Worker 永久保留 `PI_NOTIFICATIONS=off`；通知按协议事件与窗口失焦状态触发，不与工具 `notify` 混用 |

---

## 4. 核心运行时契约与防踩雷规则

### 4.1 工作流编排、模式工具矩阵与专用模型

1. **互斥与叠加规则**：
   - `plan`、`vibe`、`precise`、`goal` 四者任一时刻至多激活一种；切换前须显式退出或拒绝冲突激活，并恢复切入前保存的工具呈现与临时模型。
   - `loop` 为正交叠加层，但禁止与 `goal` 自动续跑同时触发，且 `reset` 型 `loop` 禁止与 `vibe` 共存；`--while`/`--until` 条件命令须经桌面命令审批策略确认后执行。
2. **模式感知工具准入矩阵**：
   - **默认态**：维持 M2-S2 准入集合；`propose`、`goal`、`vibe_*` 均处于禁用态。
   - **Plan Mode**：注册并激活 `propose`（满足 `ask` + `propose` 同时存在以启用 `AgentSession.#enforcePlanModeDecisionAtSettle` 强收敛门禁）；内核对 `write`/`edit`/`task` 提供硬写保护。**桌面补强契约**：鉴于 `19.7.1` 内核对 `bash`、`ast_edit`、`eval` 缺少 `enforcePlanModeWrite` 硬拦截，Plan Mode 期间桌面须在 `SessionToolPolicy` 显式收紧——默认在 Plan Mode 禁用 `ast_edit`，对 `bash` 与 `eval` 强制走逐次确认（即使处于 `yolo` 档）或只读显式放行，具体交互提示在 M3-S2 切片确认。
   - **Goal / Guided Goal**：仅动态添加隐藏内置工具 `goal`；退出/暂停/丢弃时仅撤回本模式添加的 `goal`。自动续跑控制器对齐 `DesktopRecording` 与防空转哈希检查。
   - **Vibe Mode**：收缩主会话工具至 `read`（及可选 `todo`）+ `vibe_{spawn,send,wait,kill,list}`；持久化 Vibe worker 仍必须受桌面目录、角色与审批边界约束，退出时通过 `withQueueDrainPaused` 停止并回收全部 Vibe worker。
   - **Tan / Cleanse 安全修补（硬要求）**：禁止复用上游未受限构造路径。Tan 克隆会话与 Cleanse 修复子代理**必须**注入桌面 `cwd`、`agentDir`、`restrictToolNames: true`、`SessionToolPolicy` 与子代理审批桥接，绝不允许以 `hasUI: false` 裸跑无审批工具。
3. **`@plan` 与工作流专用模型**：
   - `86d1177` 已通过动态 `visibleRoles()` 在冷设置页原生覆盖 `@plan` 等全部可见角色（直连 OMP 原生 `modelRoles.plan`），无需再硬编码扩展枚举。
   - 进入 Plan Mode 按 `resolvePlanModelTransition` 切临时模型（流式中延迟至 `agent_pause`/`agent_end` 执行），批准压缩执行（`compact`）时延后至压缩结束后再恢复/切执行模型，防止破坏规划期 Prompt Cache。退出或异常回滚必须还原进入前的模型与思考档位，**绝不覆盖主会话与子代理持久化默认配置**。

### 4.2 并发审批与嵌套子工具透视（零补丁）

1. **审批身份完整透传**：
   - `packages/worker/src/adapter/ui-bridge.ts` 必须将 `opts?.toolCallId`、`opts?.parentToolCallId` 透传至 `approveTool`；`tool-approval.ts` 兼容外层为 `eval` 而内层为 prelude 的调用身份匹配；`ask` 的 `formDialog` 经 `approvalInvocation("ask", ui)?.id` 补齐 `toolCallId`。
   - 渲染层解除 `chat.requests[0]` 强制串行限制后，宿主与前端按 `(tabId, runtimeEpoch, requestId, toolCallId)` 独立路由每条审批与提问；单条拒绝仅作用于对应 `toolCallId`，不误杀同批并发工具。
2. **嵌套子工具透视**：
   - 在 `ApprovalScope` 回调按 `parentId !== undefined` 捕获 Eval `tool.*` 与 Bash 挂载命令的实时 `start`/`update`/`end`/`error`/`deny`；
   - 经 `session.getEvalPreludes()` 包装捕获 prelude 调用；经 `preloadedPreparedExtensions`（受限模式下仍绑定钩子且不泄露工具）监听 Advisor 的 `tool_call`/`tool_result`；消费 `bash` 原生 `details.toolCommands` 捕获特殊挂载命令。
   - 所有嵌套事件必须携带 `parentToolCallId`，仅归属对应父工具展开视图，**不得**重复计入主工具组计数或破坏单轮结算。

### 4.3 交互式 Bash PTY、本机多标签终端与后台服务只读输出（M3-S3 最终拍板口径）

> **M3-S3 最终定稿修订（2026-12-18，详见 [m3-s3-terminal-and-services.md](m3-s3-terminal-and-services.md)）**：经用户原型评审拍板，将**本机多标签自用终端**（零内核外设、0 Worker、按会话隔离、关标签与退出即清理）纳入 M3-S3 统一右侧 `xterm.js` 多标签抽屉；同时将后台项目服务交互精简为**只读实时输出 + 确认停止 + 桌面退出即停**（不做服务输入、重启、`persist`/`detached` 切换与外源进程收编），从而彻底免除全部守护进程补丁（0 行 daemon patch）。

1. **非交互与子代理硬隔离**：
   - 永久保留 `process.env.PI_NO_PTY = "1"`；仅在桌面根会话向 `interactivePtyRunners` 注册 Runner，子代理绝不注册。非交互 `bash`、用户 `!`/`!!` 与所有子代理行为 100% 不变。
2. **统一终端流协议与防死锁**：
   - 协议新增非串行直通命令（`bridge/dispatcher.ts` 绕过 `serialQueue`）：`terminal.write`、`terminal.resize`、`terminal.kill`、`session.read_service_logs`；下行事件 `terminal_opened` / `terminal_data` / `terminal_closed`，按 16ms / 32–64 KiB 合批并施加有界队列，防止击穿 16 MiB 单帧红线。
   - 本机自用终端走 Electron 主进程零内核外设（独立 `--local-pty` 轻量进程，0 会话 Worker），与 Agent 交互 PTY、只读服务输出共享右侧多标签终端抽屉。
   - 交互 PTY 输出仍须同步经 `TerminalGraphicsDecoder` + `StreamNewlineNormalizer` + `OutputSink` 生成脱敏 `BashInteractiveResult` 回传模型。
3. **休眠保护与退出零残留**：
   - `SessionRuntime` 追踪在途交互 PTY，向 `SleepBusyReason` 新增 `"active_terminals"`，禁止在交互 PTY 运行期间触发空闲休眠。
   - 抽屉内「终止命令」仅调 `ptySession.kill()` 返回 `[aborted]` 工具错误，不中止整轮；整轮 `abort()` 与 `dispose()` 必须使用保存的 `onStart(pid)` 对交互 PTY 显式执行 `ptySession.kill()` + `killTree`（不依赖 Windows 下恒返回空的 `listLeftoverProcesses()`）。
   - 关闭本机终端标签或退出桌面端时，主进程立即清理对应本机终端进程树，并通过 `host.dispose()` 释放会话租约停止全部托管后台服务。

### 4.4 全局暂停、定时调度与运行策略

1. **Pause 全局暂停闸门**：基于 `@oh-my-pi/pi-agent-core` `agentPauseGate`，单会话精确冻结主会话/子代理/Advisor 的下次模型与工具调用，已启流与工具自然跑完；暂停态必须阻止空闲休眠，`dispose()` 兜底调用 `resume()` 防止进程退出挂起。
2. **Schedule 定时提示**：
   - 按 [S4 受管投递契约](m3-s4-autonomous-modes.md#4-协议增量契约omp-botprotocol)，OMP 19.7.1 的 `session.scheduledPrompts.start()` 绑定内核内部发送，不能注入现有受管入口，故不启动。定时列表与持久化由原生实例独占；热态到期和立即执行共用桌面受管投递、权限绑定、录制与接纳回执。
   - 定时列表不阻止休眠。`host-core` 只为可唤醒的休眠槽设闹钟，唤醒后由已恢复的 Worker 接管；热槽、暂停槽、关闭中或唤醒失败的槽不得阻塞其他会话。
3. **运行策略裁决（`openDesktopSession`）**：
   - `disableModelFallback: true` 与 `disableServerSideFallback: true`：**默认保持 `true`**，不静默换模型扣费；
   - `cacheWarming`：**严禁开启 `"idle"`**；M3-S1 评估放开上限至 `"streaming"`（受用户 `providers.cacheWarming` 开关约束，仅在活跃等待期保活，轮次结束即停，并向前端投影 `cache_warming_start/end`）；
   - `PI_NOTIFICATIONS=off`：**Worker 侧永久保留**（防止 `tools/ask.ts:520` 污染管道 stdout），系统级桌面通知统一由 Electron 主进程基于协议事件与失焦状态发送。

### 4.5 输入增强、热态 7 域 `@` Mention 与 Slash 动态补全

1. **Python Eval 快捷输入（`$` / `$$`）**：
   - 遵循原生词法：`$`/`$$` 后必须紧跟空白字符，单 `$` 过滤粘贴的终端提示符，折叠粘贴开头不触发；`$` 注入上下文（`role:"pythonExecution"`），`$$` 排除；复用 `LocalShellFact`（扩展可选 `kind?: "bash" | "python"`，兼容旧日志）。
   - `local-shell.ts` 与 `evaluateSleepIfIdle` 补齐 `session.isEvalRunning` 与 `hasPendingPythonMessages` 互斥与休眠守卫；缺失 Python 解释器时直接返回明确中文错误，不偷偷探测项目解释器。
   - **工具桥安全决策（M3-S6 编码前拍板）**：因 `EvalRunner` 透传 `evalToolSession` 至 loopback 工具桥，M3-S6 须二选一并写死单测——要么本地 `$`/`$$` 隔离屏蔽 `evalToolSession` 仅做纯本地 Python 计算，要么在本地 Python 运行期显式放行 `ui_request` 审批路由（绝不允许静默自动取消导致隐蔽错误）。
2. **热态 7 域 `@` Mention（`files` / `models` / `chat` / `vcs` / `integrations` / `ssh` / `secrets` + `scheme://`）**：
   - **冷态不变量**：未激活会话 / 欢迎页 / 休眠态下输入 `@` 严禁拉起 Worker 或触发 `gh` 等出站网络调用；仅提供本地冷源（`files`/`models`/`chat-history`/可选 `ssh`），对需热态或未启用域返回明确中文提示，绝不回退为文件搜索。
   - **热态查询**：协议新增可中止非串行命令 `session.query_mentions`（带 `queryId`、防迟到覆盖），由 Worker `UnifiedMentionEngine` 回答并按桌面实际策略裁剪未开放项（如 `MCP`、`browser`）；`@s:` 严格保持单域隔离，绝不跨源查询且只下发机密 ID、绝不下发密文。
3. **Slash 动态参数补全与附件边界**：
   - 所有 M3 工作流命令（12 条 `handleTui`）统一由桌面协议/编排器分发，绝不透传模型；
   - 按 `DETACHED_DRAFT_COMMANDS` 细化附件校验：模式类及 `/btw`/`/tan` 允许带图，`/omfg`/`/cleanse`/`/handoff`/`/schedule` 明确拒图；
   - 补全引擎接入 `getArgumentCompletions`、`getInlineHint`、`getAutocompleteDescription` 及 `/skill:` 句中补全。

---

### 会话登记与快照

- 普通发送、计划模式与自主模式共用按目标会话 ID 登记、按需初始化、分支来源传递与快照投影。只用现有 Host 的 `registerTab`、`initSession`；不缓存任务或另设就绪状态。已就绪且有文件的会话不重复初始化；结果只写回发起会话，不覆盖已到达的作业、服务与顾问事件。
- 欢迎页第一次进入模式保留标题、输入焦点与计划乐观态；计划失败撤回乐观态，不丢普通草稿。普通发送仍单独处理本地命令、迁移定位、热目录校验。验证欢迎页、睡眠恢复、分支、失败重试、会话切换期间的迟到快照。

## 5. 协议兼容与统一验收原则

1. **握手能力协商**：在 `hello_ack.capabilities` 按切片追加具名能力位（如 `workflow.plan`、`terminal.pty`、`workflow.modes`、`workflow.sidecar`、`input.mentions`），宿主调用前核对配对能力；旧 Worker 缺少能力时明确提示版本不匹配，不静默降级或丢失命令。
2. **每片统一验收门禁**：
   - 架构与静态检查：`bun run arch:guard`（含 `orchestrator/` 禁导 `@oh-my-pi/*` 与 400 行红线）、`bun run typecheck`、`bun run verify:s15:upgrade`（含补丁 `< 600` 行与白名单复核）；
   - 行为契约单测：覆盖模式互斥、权限收窄、休眠竞态、断连/中止清理与跨版本冷读（0 Worker、历史不改写）；
   - 真实桌面离屏验收：编译单文件 Worker + 从创建起隐藏的 Electron 窗口 + 真实模型/真实 PTY/真实守护进程，留存双主题、宽窄窗与关键状态实景截图，验证退出后零残留进程。
