# M3-S4 切片规格：自主模式与全局控制（Precise / Goal & Guided Goal / Pause / Schedule）

> **状态：已完成验收（2026-12-18）**。原型经用户终版确认后已交付；补丁累计数字见交付计划当时记录。现行补丁变更为 574 行。  
> **关联文档**：[M3 总规格](m3-orchestration-and-pty.md) · [M3-S0 源码实证](../research/m3-s0-omp-1971-audit.md) · [M3 交付计划](../plans/m3-delivery.md) · [M3-S4 交互原型](../../prototypes/m3-s4-review/index.html)

---

## 1. 本期范围与裁剪结论

M3-S4 在 M3-S2（Plan Mode 与 `WorkflowModeGuard`）和 M3-S3（交互终端与概览体系）基础上，补齐四项自主运行与全局控制能力，以及统一的斜杠指令内联展示体验：

1. **Precise 精准模式（`/precise`）**：接入 OMP `19.7.1` 原生 `AgentSession.setPreciseModeState` 与 `TurnRecovery.handlePreciseModeStop`（裁判模型自动复核并最多自动纠偏 3 次），支持 `mode_change` 持久化与冷读恢复。
2. **Goal / Guided Goal 目标自治模式（`/goal`、`/guided-goal`）**：接入 OMP 原生 `GoalRuntime` 与隐藏内置工具 `goal`，支持目标创建、引导访谈后自动建目标、自动续跑与防空转检测（`goalContinuationActivity`）、暂停/继续/放弃、词元预算与轮次计数，支持 `mode_change` 持久化与冷读恢复。
3. **Pause 全局暂停闸门（`/pause` + 独立底栏按钮）**：接入 `@oh-my-pi/pi-agent-core` `agentPauseGate`，精确冻结当前会话（主会话及全部子代理/Advisor）的下一次模型调用与工具调用，已启动流与工具自然完成；暂停期间阻止空闲休眠，会话销毁兜底释放。
4. **Schedule 跨休眠定时任务（`/schedule`）**：基于 OMP `session.scheduledPrompts`（`scheduled_prompts` JSONL 持久化）与 `host-core` 跨休眠唤醒闹钟，支持相对时长、钟点、`reset`/`limit`（+30s 宽限）排程、取消与立即执行；到期经 `OmpSdkAdapter.prompt()` 统一录制与绑权派发，支持冷读与跨休眠自动唤醒。
5. **斜杠指令内联样式**：输入框与对话流用户气泡统一将已知斜杠指令（`/goal`、`/guided-goal`、`/precise`、`/plan`、`/schedule`）渲染为「图标 + 加粗中文指令名」内联徽标，复制与持久化文本仍保持标准命令语义。

**明确裁剪（非本期遗留）**：
- **Loop 循环模式**（`/loop`、`--while`、`--until`）经用户确认本期暂缓，不纳入 M3-S4 范围，留待后续按需评估。

---

## 2. OMP `19.7.1` 极薄补丁边界

当时记录：在既有的 `patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch`（M3-S3 收口基准 359 / 600 行）基础上，仅新增 **~9 行**纯 TypeScript 与导出补丁（0 Rust，当时累计 ~368 / 600 行）。现行补丁变更为 574 行 / 35 文件：

1. `package.json`：导出 `"./goals/*"`（映射 `./dist/types/goals/*.d.ts` 与 `./src/goals/*.ts`）；
2. `src/tools/registry.ts`（2 处）：在 `restrictToolNames: true` 下允许 `session.allowedSpecialTools?.includes("goal")` 放行 `goalModeActive` 与 `isToolAllowed("goal")`；
3. `src/sdk.ts`（2 处）：在 `restrictToolNames: true` 下允许 `options.allowedSpecialTools?.includes("goal")` 进行 `goal` 工具的初始化与按需惰性注册（`ensureGoalRegistered`）。

`Precise`、`agentPauseGate` 与 `session.scheduledPrompts` 均为 **0 补丁** 原生复用。

---

## 3. 状态所有者与运行时不变量

| 状态 / 能力 | 唯一所有者 | 核心不变量 |
|---|---|---|
| 模式互斥状态机（`plan` / `precise` / `goal` / `vibe`） | `packages/worker/src/orchestrator/mode-guard.ts` + `workflow-modes.ts` + 前端 `runtime/{plan,workflow}.ts` | `WorkflowModeGuard` 提升至 `OmpSdkAdapter` 层由 Plan、Precise、Goal（含 Guided Goal 与暂停中 Goal）与 Vibe 槽位共享；`orchestrator/` 零 `@oh-my-pi/*` 导入；任一时刻至多激活一种互斥模式，切换新模式（含进入前端 `/goal` 撰写态）时先有序彻底退出旧模式（含已暂停的 Goal 置为 `dropped` 并清除活跃态）、恢复工具与临时模型、同步清除旧模式胶囊与失效的右侧计划标签 |
| `goal` 工具准入与审批绑定 | `packages/worker/src/adapter/{session-tools,tool-policy,workflow-port}.ts` | `allowedSpecialTools: ["propose", "goal"]`；`validateToolCatalog` 白名单放行 `<builtin:goal>`；仅在 `goal` / `guided` 激活期间将 `"goal"` 加入活跃工具集，退出/完成/放弃时仅撤回 `"goal"` 并重建 `ApprovalScope` |
| Goal 自动续跑与防空转 | OMP `GoalRuntime` 持有运行资格和提示，Worker 工作流宿主负责受管派发 | 普通轮（含已交付的用户介入）重置防空转基线，首轮没有工具活动仍可续一次。只有实际交付内部提示而未被用户介入的续跑轮，才用 `agent_end` 的本轮消息计算原生 `goalContinuationActivity`；首次续跑为空或连续续跑摘要相同即停止，摘要变化可继续。未开始的投递不能当作续跑轮。宿主主动停止立即取消续跑；派发前重新核对活跃状态、暂停、预算及原生运行和排队状态，不抢已排队轮次。创建/恢复时复用 `sendGoalModeContext()`；访谈和续跑经受管入口以隐藏 `developer` 消息派发。访谈越界调用非 `goal` 工具时自动退出；重开按 `goalRuntime.onThreadResumed()` 默认策略暂停。 |
| Pause 全局冻结闸门 | `packages/worker/src/adapter/workflow-port.ts` + `agentPauseGate` | 单 Worker = 单活跃会话，天然精确隔离至当前会话及子代理；暂停态向 `SleepBusyReason` 汇报 `"agent_paused"` 禁止空闲休眠；`dispose()` 兜底调用 `resume()` 防止进程退出挂起 |
| Schedule 持久化与跨休眠唤醒 | `session.scheduledPrompts`（持久化）+ `Worker ScheduleHost`（热态计时与统一派发）+ `packages/host-core/src/pool-schedule.ts`（跨休眠闹钟） | 不调用 SDK `scheduledPrompts.start()`，杜绝绕过 `OmpSdkAdapter.prompt()`；待触发定时项**不阻塞空闲休眠**，休眠后由 `host-core` 托管最早触发闹钟，到期自动唤醒 Worker 并在初始化后经 `OmpSdkAdapter.prompt()` 派发；会话处于全局暂停态时暂缓派发直至恢复 |
| 历史冷读（0 Worker） | `packages/host-core/src/cold-transcript.ts` | 冷读 `mode_change`（`precise`、`goal`、`goal_paused`）及活跃路径目标轮次计数，冷读全文件最新 `scheduled_prompts` 快照；未激活会话零 Worker 启动 |

---

## 4. 协议增量契约（`@omp-bot/protocol`）

- **能力位**：`WORKFLOW_MODES_CAPABILITY = "workflow.modes"`，在 `hello_ack.capabilities` 声明；`host-core` 调用前校验能力位，缺失时报 `VERSION_MISMATCH`。
- **休眠阻断原因**：`SleepBusyReason` 新增 `"goal_active" | "agent_paused"`。
- **非串行直通命令**（`packages/worker/src/bridge/dispatcher.ts` 绕过 `serialQueue`，确保流式与暂停期间可用）：
  - `session.precise_toggle`：`{ enabled?: boolean } -> PreciseModeSnapshot`
  - `session.goal_action`：`{ op: "get" | "create" | "guided" | "resume" | "pause" | "drop" | "budget"; objective?: string; tokenBudget?: number | null; initialPrompt?: string; attachments?: PromptAttachment[] } -> GoalModeSnapshot`（其中 `attachments` 仅限主进程经凭据核定后下发，前端通过 `assets` 传参）
  - `session.pause_set`：`{ paused: boolean } -> PauseModeSnapshot`
  - `session.schedule_list`：`{} -> ScheduleSnapshot`
  - `session.schedule_add`：`{ when: string; text: string } -> { item: ScheduledPromptItem; snapshot: ScheduleSnapshot }`
  - `session.schedule_cancel`：`{ id: number } | { all: true } -> { cancelled: number; snapshot: ScheduleSnapshot }`。二选一，编号须为正安全整数；混传、缺参或非法参数在 Worker 入口拒绝，不触碰原生列表。概览按钮只传对应的 `id`。
  - `session.schedule_run_now`：`{ id: number } -> { fired: boolean; snapshot: ScheduleSnapshot }`。`fired` 不代表模型成功；未接纳、重复点击或无此项不能报已触发。窗口不凭命令回执预建轮次或回填迟到快照。
- **下行事件**（`EventBody`）：`precise_state`、`goal_state`、`pause_state`、`schedule_state`、`schedule_fired`；同步扩展 `SessionStateSnapshot` 携带 `precise?`、`goal?`、`pause?`、`schedule?`。

### 4.1 定时投递与休眠交接（F2a / F2b）

- 热态到期和「立即」对同一项只允许一次在途投递；以 OMP 19.7.1 `session.scheduledPrompts` 为唯一持久化列表，变更只从原生订阅发 `schedule_state`。复用 `runPrompt` 的模型校验、工具绑权、预处理、用户消息与 `DesktopRecording`，不另起调度器。宿主安装且模式恢复完成后才补发，结算钩子不能反等本轮释放。暂停、压缩及临时忙保留原项，恢复或有界延时再尝试；取消、销毁、换代不重复派发或清除新项。
- `onPromptAdmitted` 是唯一接纳依据。空闲时在首个可见轮次事件前通知 `schedule_fired`，不能把接纳当成预检通过。流中 `onPromptQueued` 后的接纳只表示入队（`scheduleFired.queued: true`），真实用户消息决定显示位置，不能抢主轮、清插话或再建一轮。已接纳的空闲轮须恰有一个 `agent_end`，失败须明确展示；若没有原生结算，可用同一结束事件的 `isError`、`message` 说明，不得重复结算。
- 接纳前确切拒绝或原生 `setPromptDropped` 退回时，经已有按会话与纪元回源的 `ui_request`（`method: schedule_return`，`scheduleReturn` 为原项，`message` 为中文原因）交还原文。窗口将其追加到原会话待发队列并暂停，不覆盖已有草稿、附件和排队项，不需活动轮或新增弹窗；收下后回复 `{ cancelled: false, value: true }`。未确认退回不删除原项，不能自动重投结果未知的请求。模型已收到后的工具或模型失败不回填待发；不承诺跨崩溃恰好一次。
- `message_end:user` 的 `payload.scheduleId` 只标识原生队列实际交付的定时后续消息，不按正文匹配或领取普通插话的附件。退回回执不依附主轮，仍受窗口、会话、纪元和请求编号约束。退回未确认或结果未知的原项在当前内核中阻止自动重投和自动休眠（`pending_delivery`），用户可核对原文再处理。显式关闭或崩溃后只恢复原生列表，不持久化第二份投递状态。
- Host 只为未关闭、未暂停且已休眠的会话选择最早到期项，状态变更和列表变化都要重新选取。唤醒失败保留可恢复快照，不以相同逾期头零延迟重试，不影响其他槽。热态权威空列表清除旧缓存；关闭、重复激活和换代不能复活旧列表，冷读不得启动 Worker。
- 尚无首轮回答的会话也可只添加定时项后立即退出。结束会话前须等待 OMP 自己的延迟建档与写入完成，再交给原生销毁；不能把“列表已变”当成“首份会话文件已可重开”。
- 验收：真实适配器回环覆盖接纳前模型不可用、接纳后预检拒绝、工具或模型失败、立即双击撞到期、流中排队、暂停到期再恢复、取消撞投递和销毁重开；对照列表、事件顺序、请求与历史。双槽验证热槽逾期、休眠槽唤醒、单槽失败及空快照。离屏核对原会话队列与草稿、主轮归属、实际回包和回收。

---

#### C3.1 热调度对照边界

- 仅隔离实验允许对另一份受限会话调用原生 `scheduledPrompts.start()`。两路各用独立进程、临时目录、回环端点和会话文件；同一会话只运行一套时钟，生产仍走受管投递。
- 用相同的乱序到期、暂停跨过到期点再恢复、费用预检拒绝输入，对照列表、原文回源、模型实收、首个可见事件、用户消息和桌面结算落盘。窗口未确认接收时不得丢弃原项；只有能保留派发前绑权、录制、暂停与交接语义才能替换。无直接入口时，任何正式 SDK 改动另走补丁准入。

#### C3.2 / C3.3 同实例试验的退出条件

仅在独立安装根给 `scheduledPrompts.start` 加可选投递函数，不传时仍走原生宿主。逐项复核暂停、销毁和换代；不能改动 `busy/done` 或手工搬移队列。除 F2 验收外，同毫秒两项中首项退回未获确认时，应保留原文且不自动重发，第二项仍能执行。若原生重试阻塞后项或移除未确认项，撤回实验，不接入生产。

### 4.2 目标分支历史与重开（F5）

- Host 仅读当前叶的父链，不启动 Worker；Worker 取原生 `getBranch()`。两端共用无写入的历史投影，按目标标识归并，时间与统计取记录原值。定时仍读全文件最新快照。冷读、搜索、分支预览不得改写源文件。
- 运行资格只看当前分支最末模式。热态复用 OMP 19.7.1 `goalFromModeData` 与 `goalRuntime.onThreadResumed()`；冷态按相同嵌套结构和必填字段识别有效目标。活跃目标热恢复默认暂停，保留标识、累计轮次和互斥槽，不自动续跑。Plan、Precise、退出或残缺记录均不得借旧历史恢复目标或开启工具。
- `GoalHistoryItem.status` 增加仅供历史展示的 `history`，不扩展 `GoalModeStatus`。扁平旧数据、缺时间等可读但不可恢复的目标，或结束原因无依据时，在概览和全貌显示「仅历史」，保留正文、统计与复制，不显示活动标志或控制入口。明确终态照常显示；放弃、替换按实际原生日志判定，不能把所有 `none` 当成放弃，`goal-completed` 保留完成态。
- 验收：用真实 SDK 生成同份日志对照冷热、重开、放弃、替换、完成、切换模式、多目标、分叉和切叶；单列旧格式。用已执行两轮的目标核对实际暂停回调、目标标识、轮数及互斥，另验最终模式是 Plan 或 Precise 的反例。冷态对照文件摘要与零 Worker，离屏核对双主题和只读入口。
- 续跑验收：对照受限会话回环的实际模型请求和内部提示。覆盖普通空轮后续一次、空续轮、工具后空续轮、相同或变化摘要、用户介入、已排队输入、主动停止、暂停和达预算；准备失败而未实际开轮不计数。不得使用拒绝受限工具会话的 RPC Goal 控制器替代桌面宿主。

## 5. 前端交互与视觉契约（用户终版确认口径）

1. **零额外卡片与零输入器上方横条**：对话流不插入目标进度、暂停说明或定时回执自定义卡片；输入器上方不叠加目标或暂停横条，保持纯粹对话视口与零 CLS。
2. **底栏唯一互斥模式胶囊**：在权限选择器右侧提供单一互斥模式胶囊槽位：
   - Goal 起草/运行/暂停/达预算态（对标 Codex UI）：目标图标、状态标签（`目标` / `目标中 · N轮 · XXk` / `目标暂停 · N轮 · XXk` / `目标达预算 · N轮 · XXk` / `引导目标 · 访谈中`）与紧凑圆形退出 `×` 按钮一体化收束在同一颗固定高度紧凑胶囊内（严禁使用 `flex-1` 拉宽关闭按钮）；运行态点击主体区域弹出详情浮层展示目标全文、已执行轮次、词元消耗/预算进度条，以及 `查看全貌`（在右侧抽屉打开目标 Tab）、`暂停目标 / 继续目标`、`调整预算`（点击就地展开数字输入 + `50k / 100k / 200k / 不限` 快捷档位 + 确定/取消，零额外弹窗；`budget-limited` 调高预算后自动恢复运行）、`放弃目标`（内联二次确认）；
   - `/goal` 子命令完整路由：支持 `/goal`（撰写态）、`/goal pause`、`/goal resume`、`/goal drop|cancel|stop|exit`、`/goal budget <数值|50k|off|不限>`、`/goal show`（在右侧抽屉打开当前目标全貌标签）、`/goal set <目标>`、`/goal <目标>`；`/guided-goal` 支持多行正文并允许携带当前草稿图片/文件附件进入访谈首轮；
   - `goal` 工具对话流行：严守零大卡片与零 CLS 契约，复用现有轻量 `ToolRow` 折叠行，按 `op` 呈现中文语义标题（`设定目标` / `完成目标` / `暂停目标` / `恢复目标` / `放弃目标` / `查看目标`），展开展示结构化目标摘要、消耗/剩余词元与完成报告；
   - Precise 激活态：复用同一胶囊槽位展示 `精准`，点击弹出说明浮层并支持 `切至目标模式` / `退出精准`；
   - Plan 激活态：复用同一胶囊槽位展示 `计划`（完整保留 M3-S2 打开审阅/退出交互）。
3. **全局暂停独立按钮 + 会话顶部单行 NoticeBar**：
   - 运行中或暂停态，在底栏停止按钮旁显示独立 `⏸ / ▶` 圆形按钮（暂停态翻转为琥珀色 `▶`）；同步支持 `/pause` 命令；
   - 仅当处于全局暂停态时，在会话视口顶部渲染单行琥珀色 NoticeBar（`⏸ 已全局暂停 · 主会话与子代理将在当前步骤完成后冻结，已阻止空闲休眠；点击底栏停止旁的「▶」按钮即可继续运行`），不占据对话流，不挤压输入器。
4. **斜杠指令内联样式**：
   - 输入框首部键入或补全 `/goal `、`/guided-goal `、`/precise `、`/plan `、`/schedule ` 后，以「图标 + 加粗中文指令名 + ×」内联芯片展示，退格键在位置 0 可一键清除；
   - 发送后的用户气泡（含冷读历史气泡）同步将前导指令渲染为「图标 + 加粗中文指令名」内联样式，复制按钮仍复制原始纯文本。
5. **右侧概览「目标」分组与全貌详情**：
   - `/goal show` 与胶囊「查看全貌」从当前会话快照选择当前目标（仅有历史时取首条），直接打开或激活该目标的右侧抽屉标签。概览收起、展开均应一次生效；重复打开同一目标不新增标签，不派发模型请求。无目标时只提示。选中标签与开合态仅由已有会话抽屉管理，不依赖概览挂载或额外的打开序号。
   - 在 `SessionOverview` 内挂载可折叠「目标」分组（`目标 · N ⌄`，0 项时自动隐藏，不占空间），按最新优先展示当前会话内设置过的全部目标（含运行中、引导中、已暂停、已达预算、已完成、已放弃；冷读历史会话 0 Worker 同样完整还原）；
   - 状态与动效区分：运行中展示旋转轨道环 + 脉冲核心动效（遵循 `prefers-reduced-motion`），引导中展示紫罗兰呼吸动效，暂停/达预算展示静态琥珀色暂停图标，已完成展示勾选圆标，已放弃展示柔和终止圆标；
   - 点击任意目标行或执行 `/goal show` 在**统一右侧抽屉**内新增或激活对应「目标全貌」标签页（不再弹出独立居中模态框），完整展示目标全文与验收条件（支持一键复制）、状态、已执行轮次、词元消耗/预算进度条、耗时与更新时间；若点击的是当前活跃、暂停或达预算目标，支持直接执行暂停/继续、就地「调整预算」（数字输入 + `50k / 100k / 200k / 不限` 快捷档位）与二次确认放弃，零布局偏移（CLS = 0）。
6. **右侧概览「定时任务」分组**：
   - 在 `SessionOverview` 内挂载「定时任务」分组（0 项时自动隐藏，不占空间）；
   - 每条定时项展示触发时间、`跨休眠` 徽标、倒计时、提示词两行截断预览及 `立即` / `取消` 操作按钮；执行 `/schedule` 无参命令时自动打开概览并定位至定时任务分组。
   - `/schedule cancel 3` 与 `/schedule cancel #3` 只取消该编号，只有显式 `/schedule cancel all` 可清空。沿用 OMP 19.7.1 `scheduleCancelReply` 的目标语义；该处理器仅限 TUI，桌面路由负责校验单个十进制编号或 `all`，Worker 仍只调用 `session.scheduledPrompts.cancel` / `cancelAll`。缺参、错号格式、多目标、跨行取消均给出中文提示，保留草稿，不入队、不调用模型、不改列表。定时命令中只有新增的提示词正文允许多行。

---

## 6. 验收清单

- **静态与补丁门禁**：`bun run arch:guard`（0 违规，全部业务文件 ≤ 400 行，`orchestrator/` 零 `@oh-my-pi/*` 导入）、`bun run typecheck`（0 错误）、OMP 补丁增量 ≤ 15 行（当时总计 < 400 / 600 行，0 Rust；现行补丁变更为 574 行）、`scripts/verify-s15-upgrade.test.mjs` 全通过。
- **单元与集成测试**：模式互斥守卫、Goal 生命周期/自动续跑/防空转/轮次统计、Precise 开关与冷读、Pause 阻睡与退出释放、Schedule 解析/统一派发/跨休眠唤醒、斜杠内联解析与组件测试全通过。
- **离屏 Electron 全链路 E2E & 真实模型验收**：
  - 复用专项 V0 / F1：目标概览和 `/goal show` 均须选中右侧「目标全貌」标签，核对正文、暂停、预算编辑及取消、继续、关闭、放弃；实际续跑请求中的内部提示不进用户气泡。退出计划须等计划胶囊移除。联用 `mode-exclusion-overview.mjs`，验证互斥、全局暂停再恢复、两条定时项上的无效取消与单项/全部/按钮取消；2 秒定时须观察休眠、唤醒后的真实请求、回包、列表清空与进程回收。
  - `apps/desktop/e2e/m3-s4.mjs`：覆盖模式互斥切换（Plan ↔ Precise ↔ Goal）、Goal 胶囊实时轮次/词元与浮层暂停/放弃、全局 Pause 顶部 NoticeBar + 独立 `⏸/▶` 按钮、Schedule 概览管理与跨休眠自动唤醒、输入框与用户气泡 `/指令` 内联样式、暗/亮双主题实景截图、CLS ≤ 0.05、0 页面错误、100% 进程回收；
  - `apps/desktop/e2e/m3-s4-real-model.mjs`：使用本地 `7863` 端口真实模型完成 Goal（真实调用 `goal` 工具）与 Precise 真实对话闭环验收；
  - 回归既有 `m3-s3.mjs`、`m3-s2.mjs`、`m3-s1.mjs`、`permission.mjs`、`stream.mjs`。
