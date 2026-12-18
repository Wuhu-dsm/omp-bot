# M3-S4 切片规格：自主模式与全局控制（Precise / Goal & Guided Goal / Pause / Schedule）

> **状态：已冻结（2026-12-18，原型经用户终版确认通过）**  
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

在既有的 `patches/@oh-my-pi%2Fpi-coding-agent@19.7.1.patch`（M3-S3 收口基准 359 / 600 行）基础上，仅新增 **~9 行**纯 TypeScript 与导出补丁（0 Rust，累计 ~368 / 600 行，远低于 M3 软上限 430 行）：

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
| Goal 自动续跑与防空转 | `packages/worker/src/orchestrator/workflow-modes.ts` | 每轮 `agent_end` 后仅针对**本轮增量消息**计算 `goalContinuationActivity` 摘要（连续两轮无进展或空活动则抑制自动续跑，等待用户介入）；宿主主动 `abort()` 置位 `hostStopped` 立即止续跑；创建/恢复目标时调用 `session.sendGoalModeContext()` 注入官方目标上下文；引导访谈与自动续跑提示词以 `synthetic: true` 经 `OmpSdkAdapter.prompt()` 派发（SDK 写为 `role: "developer"`，冷重开不泄漏原始英文指令）；访谈期间若模型调用非 `goal` 工具则自动退出 `guided` 访谈态并解除阻睡；会话重开恢复历史活跃目标时调用 `goalRuntime.onThreadResumed()` 按官方默认策略自动暂停（`paused`）并重置墙钟计数 |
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
  - `session.schedule_cancel`：`{ id?: number; all?: boolean } -> { cancelled: number; snapshot: ScheduleSnapshot }`
  - `session.schedule_run_now`：`{ id: number } -> { fired: boolean; snapshot: ScheduleSnapshot }`
- **下行事件**（`EventBody`）：`precise_state`、`goal_state`、`pause_state`、`schedule_state`、`schedule_fired`；同步扩展 `SessionStateSnapshot` 携带 `precise?`、`goal?`、`pause?`、`schedule?`。

---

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
   - 在 `SessionOverview` 内挂载可折叠「目标」分组（`目标 · N ⌄`，0 项时自动隐藏，不占空间），按最新优先展示当前会话内设置过的全部目标（含运行中、引导中、已暂停、已达预算、已完成、已放弃；冷读历史会话 0 Worker 同样完整还原）；
   - 状态与动效区分：运行中展示旋转轨道环 + 脉冲核心动效（遵循 `prefers-reduced-motion`），引导中展示紫罗兰呼吸动效，暂停/达预算展示静态琥珀色暂停图标，已完成展示勾选圆标，已放弃展示柔和终止圆标；
   - 点击任意目标行或执行 `/goal show` 在**统一右侧抽屉**内新增或激活对应「目标全貌」标签页（不再弹出独立居中模态框），完整展示目标全文与验收条件（支持一键复制）、状态、已执行轮次、词元消耗/预算进度条、耗时与更新时间；若点击的是当前活跃、暂停或达预算目标，支持直接执行暂停/继续、就地「调整预算」（数字输入 + `50k / 100k / 200k / 不限` 快捷档位）与二次确认放弃，零布局偏移（CLS = 0）。
6. **右侧概览「定时任务」分组**：
   - 在 `SessionOverview` 内挂载「定时任务」分组（0 项时自动隐藏，不占空间）；
   - 每条定时项展示触发时间、`跨休眠` 徽标、倒计时、提示词两行截断预览及 `立即` / `取消` 操作按钮；执行 `/schedule` 无参命令时自动打开概览并定位至定时任务分组。

---

## 6. 验收清单

- **静态与补丁门禁**：`bun run arch:guard`（0 违规，全部业务文件 ≤ 400 行，`orchestrator/` 零 `@oh-my-pi/*` 导入）、`bun run typecheck`（0 错误）、OMP 补丁增量 ≤ 15 行（总计 < 400 / 600 行，0 Rust）、`scripts/verify-s15-upgrade.test.mjs` 全通过。
- **单元与集成测试**：模式互斥守卫、Goal 生命周期/自动续跑/防空转/轮次统计、Precise 开关与冷读、Pause 阻睡与退出释放、Schedule 解析/统一派发/跨休眠唤醒、斜杠内联解析与组件测试全通过。
- **离屏 Electron 全链路 E2E & 真实模型验收**：
  - `apps/desktop/e2e/m3-s4.mjs`：覆盖模式互斥切换（Plan ↔ Precise ↔ Goal）、Goal 胶囊实时轮次/词元与浮层暂停/放弃、全局 Pause 顶部 NoticeBar + 独立 `⏸/▶` 按钮、Schedule 概览管理与跨休眠自动唤醒、输入框与用户气泡 `/指令` 内联样式、暗/亮双主题实景截图、CLS ≤ 0.05、0 页面错误、100% 进程回收；
  - `apps/desktop/e2e/m3-s4-real-model.mjs`：使用本地 `7863` 端口真实模型完成 Goal（真实调用 `goal` 工具）与 Precise 真实对话闭环验收；
  - 回归既有 `m3-s3.mjs`、`m3-s2.mjs`、`m3-s1.mjs`、`permission.mjs`、`stream.mjs`。
