# M3-S2 技术与交互规格：Plan Mode 全闭环与 `@plan` 专用模型

> **状态**：**已完成验收（2026-12-17，当时记录）**。全栈实现、576 项仓库测试、OMP 19.7.1 补丁门禁（当时 321/600 行，零 Rust）与离屏 Electron 全链路验收（含 7 张实景截图）均已通过。现行补丁变更为 574 行。  
> **关联文档**：[M3 总技术规格](m3-orchestration-and-pty.md) · [M3 交付计划](../plans/m3-delivery.md) · [M3-S0 源码实证](../research/m3-s0-omp-1971-audit.md) · [双主题规范](ui-design-tokens.md)  
> **评审原型**：[M3-S2 独立交互原型](../../prototypes/m3-s2-review/index.html)（离线样例，零网络、零内核调用）  
> **补丁预算（当时规划）**：**~8–10 行极薄 TS 补丁**（`src/sdk.ts` + `src/tools/registry.ts` 新增 `allowedSpecialTools?: readonly string[]`，用于在 `restrictToolNames: true` 下仅按白名单注册 `propose`；当时总补丁维持 `~320 / 600` 行，零 Rust）。现行补丁变更为 574 行。

---

## 1. 产品与交互契约

沿用工作台已定双主题 Token 与布局尺寸（顶栏 38px、左栏 268px、底栏 26px、对话主宽 840px、深色 `#070708` / 浅色 `#ffffff`、右侧分栏抽屉与既有 `ReviewDrawer`/`FilePreview` 共享互斥与窄窗覆盖布局、全简体中文）。

### 1.1 `/plan` 斜杠命令与极简输入器交互

1. **清爽默认态与多入口切换**：
   - 未开启计划模式时，输入器底栏保持原有清爽结构，**不增加**常驻底栏按钮，也**不叠加**顶部计划横幅。
   - 输入 `/`、`/p` 或 `/plan` 弹出极简圆角指令浮层（无顶栏、无底栏、全宽贴合输入器），每行仅呈现「图标 + 不含 `/` 的指令名称 + 弱化中文简述」（如 `plan  开启计划模式` / `退出计划模式`），整行柔和灰底选中高亮，支持 `↑/↓/Tab/Enter/Esc` 键盘导航、`/plan <任务描述>` 带首句进入，以及输入器聚焦时的 `Shift+Tab` 快捷键切换。
   - 严格受模式互斥守卫约束（预埋于 `packages/worker/src/orchestrator/mode-guard.ts`，为后续 Vibe / Precise / Goal 互斥打底）。
2. **计划模式激活态（单层极简表现）**：
   - 输入器维持单层简洁卡片形态，不叠加额外顶条；
   - 输入框占位符自动切换为 **`描述你的任务以生成计划…`**；
   - 底栏权限选择器右侧以 `1px` 细竖线分隔展示无框内联状态 **`| 💡 计划`**（待审阅态附带柔和紫点提示）；点击展开轻量 Radix 浮层，展示「计划模式 · 只读规划」、当前 `@plan` 临时模型状态、一键「打开计划审阅 / 查看草案」与「退出计划模式」；
   - 若用户配置了 `@plan` 专用模型且与原模型不同，进入计划模式时自动临时切至 `@plan` 并在 `#modelTrigger` 上给出克制的 `计划` 临时标识（悬停说明退出或执行时自动还原原模型，不覆盖持久化默认配置）；若切入时会话正在流式输出，按 OMP 原生 `resolvePlanModelTransition` 延迟至轮次边界再切模，并同步通过 `steer` 注入规划上下文。
   - **计划期切模与调参（对齐 OMP TUI）**：进入计划模式后，`#modelTrigger` 按钮及其展开的模型/思考/速度浮层始终绑定**当前实际运行的规划模型**（含 `@plan` 临时模型或其思考等级/速度回显）；用户在计划模式内可随时调节当前模型的思考等级与响应速度，或切换至任意可用模型（包含切回进入前的原模型），该变更仅作用于当前计划会话且**不覆写全局持久化默认模型**，退出计划模式或批准执行时仍按原规则还原进入前原模型或切至所选执行档位。
   - 从欢迎页直接进入 `/plan` 时，新建会话首帧即携带计划激活态，避免工作区/概览与输入器底栏在 Worker 初始化返回后再发生二次布局跳变。

### 1.2 右侧计划审阅与编辑抽屉（精修设计）

1. **挂载与互斥**：
   - 纳入统一 `WorkspaceDrawer = 'subagent' | 'jobs' | 'review' | 'plan'` 导航体系，与子代理栏、作业栏、改动审阅栏、文件预览自动互斥占位；支持放大通栏、容器宽 `< 830px` 自动转为平滑覆盖层及 `Escape` 焦点回位。
   - 当模型调用 `propose` 提交计划时，自动展开右侧 `'plan'` 抽屉；对话流保留 `propose` 摘要卡片（含计划标题与一键「查看审阅」按钮），收起抽屉后可随时从卡片或输入器 `💡 计划` 浮层重新打开，不丢失审阅态与编辑内容。
2. **克制无框顶栏与按需目录浮层**：
   - 单行 `44px` 顶栏（对齐 `.rv-header`）：左侧图标 + 标题 + 无框柔色状态徽标（`待审阅` / `规划中` / `已批准`，复用 `.rv-badge`）；右侧无框 `预览 / 源码` 轻量切换、放大/还原与关闭图标按钮。
   - 顶栏下方提供极细 `30px` 辅助行展示只读 `local://<slug>.md` 路径、编辑同步态（`已同步`）以及按需 **`目录 · N 节 ⌄`** 浮层触发器（点击弹出轻量目录菜单，选中标题平滑跳转并自动收起，去掉常驻深色目录条）。
3. **正文排版与实时源码编辑**：
   - **预览模式**：复用正式 `<MarkdownBody>`，增大阅读留白（`22px 24px 28px`），标题层次清晰，行内代码采用轻浅底色与极细描边，避免厚重暗块。
   - **源码模式**：全宽等宽无框 Markdown 编辑区，实时防抖写回会话 `local://` 计划文件；所有批准执行、批注打回与另存操作均直接读取最新编辑稿。
4. **对话中的版本预览**：成功写入或编辑行的文件名打开该次操作保留的正文快照，增删数字打开该次操作的前后差异；两者都不跳到最新计划审阅。同一路径复用预览标签，但以最近点击的操作及视图为准；会话未落盘时也不从磁盘回读快照。「查看审阅」仍单独打开当前计划。
   - Markdown 正文、计划审阅、快照及文件查看器共用当前会话的文件授权和批量核验。未核验、无权限或不存在的引用保留为普通内容；切换会话时不沿用旧结果。

### 1.3 五种原生审阅动作与执行模型档位（极简双行底栏）

完全对齐 OMP `19.7.1` 原生 5 项审阅动作与执行模型档位选择，底栏去除边框堆砌，保持极简两行：

1. **上行（辅助行）**：
   - 左侧 **`执行模型`** 采用与 `#modelTrigger` 一致的**单行无框内联下拉触发器**（如 `默认 · claude-sonnet-4 ⌄`；基于 `session.getRoleModelCycle()`，仅 1 个档位时自动隐藏；点击向上展开 Radix 浮层选择角色档位并实时重算目标模型上下文窗口兼容性）。
   - 右侧弱化幽灵按钮 **`另存`**（`save`）：将最新计划文本写入用户选择路径或默认文件名，**保存后保持审阅打开**；兼容 OMP `plan.autosave`。
2. **按需批注输入区**：
   - 默认收起；点击 **`批注打回`** 后在底栏上方平滑展开圆角意见输入框，提交后留在 Plan Mode 将修改意见与源码编辑稿一并回传模型迭代（`refine`）。
3. **下行（主操作行）**：
   - 左侧轻量低对比按钮 **`批注打回`**；
   - 右侧圆角胶囊主按钮（`border-radius: 999px`，对齐 `.qa-commit`）默认 **`压缩上下文并执行`** + 无缝 `⌄` 向上策略菜单，提供 3 种执行策略：
     1. **`压缩上下文并执行`**（`compact`，默认推荐：用 OMP 原生 `planModeCompactInstructionsPrompt` 压缩对话，压缩结束后、释放原生输入队列前才应用选定执行模型或恢复原模型，保护规划期 Prompt Cache）；
     2. **`清空上下文并执行`**（`execute`：调用 OMP 原生 **`session.resetSessionContext()`** 清空模型上下文，保留同一会话文件、持久化 `sessionId` 与 `local://` 计划目录，仅携批准计划干净开始执行。供应商侧连接标识由内核重新生成，执行工具与审批作用域在此之后恢复。内核因会话正忙未清空时保留审阅与编辑，不派发执行）；
     3. **`保留上下文直接执行`**（`keep`：保留完整规划对话直接执行，附当前窗口占用估计如 `~42k / 200k`；超出目标执行模型阈值时置灰并标明中文原因）。
4. 同一审阅确认只能结算一次。压缩成功或原生明确无需压缩才自动派发；停止或压缩失败均保留已批准的最新稿及可重开的计划引用，但不标为已送出，也不自动派发。停止保留所选执行档位；压缩失败恢复进入前模型与思考档。模型切换或恢复失败时同样不自动派发，给出中文提示，可以核对后手动继续。使用既有停止入口取消**本次审批压缩**，不改变其他压缩的停止语义。

### 1.4 运行时工具策略与写保护（与 OMP TUI 100% 一致）

1. **严格对齐 TUI 行为**：
   - 进入 Plan Mode 时保存原非 MCP 工具呈现快照（`enabled` / `mounted` / `registered`），确保内置 `write` 启用（仅限写 `local://<plan>.md`），并通过 `setPlanModeState` + `allowedSpecialTools: ["propose"]` 激活 `propose`（与 `ask` 同在以启用 SDK 原生收敛门禁）。
   - 写保护遵循 OMP SDK 原生实现：`write`/`edit` 仅允许写入 `local://` 计划文件，`task` 遵循只读规划约束，`bash`/`eval`/`ast_edit` 沿用用户当前常规权限档位（`免审批` / `请求批准`）与审批策略，不叠加额外硬禁止或二次弹窗。
2. **退出、恢复与休眠保护**：
   - 退出或批准执行时恢复原非 MCP 工具呈现（执行态强制确保 `read` 可用以读计划）并重建 `ApprovalScope` 绑定；恢复原模型或切换至目标执行模型，绝不覆写持久化默认配置。
   - 计划审阅未决期间，Worker `trySleepIfIdle` 与 Host-Core 自动空闲巡检均阻止休眠，避免审阅态丢失。
   - 冷重开含 `mode_change`（`plan`）记录的历史会话时，在冷态展示计划指示并在唤醒 Worker 后自动还原运行态与 `local://` 路径。
   - 进入前的模型路由身份和思考档由适配层成对使用 OMP `prePlanJournalData` 与 `readPrePlanJournalData` 持久化和还原。无原模型时只记计划路径。原模型同档或只换思考档、计划期手动覆盖、重开再退出，都不得丢失原路由或误写全局默认值。
   - 立即及延迟 `@plan` 切换、执行或还原时由原生切模操作核验凭据；失败不记录未生效的切换，不显示原始异常或鉴权信息。

---

## 2. 分层架构落地边界

| 层级 | 新增 / 修改模块 | 职责边界 |
|---|---|---|
| **OMP SDK 极薄补丁** | `src/sdk.ts`、`src/tools/registry.ts`（~8–10 行） | 新增 `allowedSpecialTools?: readonly string[]`，允许在 `restrictToolNames: true` 下仅按白名单注册 `propose`（未入 Plan Mode 不暴露） |
| **`@omp-bot/protocol`** | `plan-types.ts`（新建）、`types.ts`、`guards.ts`、`index.ts` | 新增 `WORKFLOW_PLAN_CAPABILITY = "workflow.plan"`；5 条 `session.plan_*` 命令；3 条 `plan_*` 事件（保持 `types.ts` ≤ 400 行） |
| **`packages/worker/src/orchestrator/`**（新建目录） | `ports.ts`、`mode-guard.ts`、`plan-mode.ts` | **零 `@oh-my-pi/*` 导入**（由 `arch:guard` 守护）；模式互斥守卫、Plan Mode 状态机、延迟 `@plan` 切模与 `compact` 延迟恢复、`propose` 5 动作编排 |
| **`packages/worker/src/adapter/`** | `plan-port.ts`（新建）、`tool-policy.ts`、`session-tools.ts`、`session-bootstrap.ts`、`sdk-adapter.ts`、`bridge/dispatcher.ts` | 实现 `PlanSessionPort`，封装 OMP 原生 Plan API、`validateToolCatalog` 显式准入 `propose`、审阅防休眠、协议命令路由 |
| **`packages/host-core/`** | `pool-plan.ts`（新建）、`session-pool.ts`、`pool-lifecycle.ts`、`cold-read.ts` | 透传 `plan.*` 命令（冷态进入自动唤醒、审阅防自动休眠、冷读 `mode_change` 指示；保持 `session-pool.ts` ≤ 400 行） |
| **`apps/desktop/`** | `shared/ipc.ts`、`main/ipc-plan.ts`、`preload/index.ts`、`renderer/runtime/plan.ts`、`renderer/plan/`（新建）、`composer/`、`overview/navigation.ts`、`subagents/workspace.tsx`、`stream/turn.tsx` | 原生保存框 / 显式路径写盘、斜杠命令浮层升级、输入器 `\| 💡 计划` 极简激活态与 `Shift+Tab`、精修右侧 `PlanDrawer` 与对话流提案卡 |

---

## 3. 验收标准（DoD）

1. **架构与补丁门禁**：`arch:guard` 通过（单文件 ≤ 400 行、`orchestrator/` 零 `@oh-my-pi/*` 导入）；`typecheck` 0 错误；`verify:s15:upgrade` 通过。当时补丁总行数 ≤ 330 行（零 Rust）；现行补丁变更为 574 行。
2. **单测与集成测试**：覆盖编排层状态机、`@plan` 即时/延迟切模与恢复、真实 `createAgentSession` 下 `propose` 准入与只读保护、Host-Core 审阅防休眠、`/plan` 路由与 `WorkspaceDrawer` 互斥。
3. **离屏 Electron 全链路 E2E 与实景截图**：覆盖 `/p` 斜杠菜单、开启态 `| 💡 计划` 与占位符、暗/亮双主题精修右侧抽屉、目录/模型/策略浮层、源码编辑自动同步、另存不关抽屉、批注打回、`compact`/`execute` 批准执行与窄窗覆盖。
4. **编辑行预览回归**：连续编辑同一路径，正序与逆序分别打开正文和差异，核对当次独有文字。覆盖行内路径、显式文件链接、`local://` 引用、双主题、窄窗、重开历史与普通 Markdown 文件；关预览后仍可输入，不发生未处理异常或渲染进程退出。
