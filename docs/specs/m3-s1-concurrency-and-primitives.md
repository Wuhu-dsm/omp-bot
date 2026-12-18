# M3-S1 技术与交互规格：并发审批、嵌套子工具透视与底座原语

> **状态**：**已实现并验收通过（2026-12-17，0 行新增补丁；已完成 15 项新增单测与离屏 Electron 全链路验收 `apps/desktop/e2e/m3-s1.mjs`）**。  
> **关联文档**：[M3 总技术规格](m3-orchestration-and-pty.md) · [M3 交付计划](../plans/m3-delivery.md) · [M3-S0 源码实证](../research/m3-s0-omp-1971-audit.md) · [双主题规范](ui-design-tokens.md) · [停驻交互基线](m2-s1-review/dock.md)  
> **评审原型**：[M3-S1 独立交互原型](../../prototypes/m3-s1-review/index.html)（离线样例，零网络、零内核调用）  
> **补丁预算**：**0 行新增补丁**（切片当时维持 `19.7.1` 基线 311 行 / 23 文件，零 Rust）。现行补丁变更为 574 行 / 35 文件。

---

## 1. 已确认的四项前端交互契约

沿用工作台已定尺寸与双主题 Token（顶栏 38px、左栏 268px、底栏 26px、对话主宽 840px、深色 `#070708` / 浅色 `#ffffff`、Dock 圆角 22px、全简体中文、等宽数字 `tabular-nums`）。

### 1.1 并发 `toolCallId` 审批（底部 Dock 多请求切换 + 工具行双向联动）

1. **单一承载区原则**：全部阻塞型请求（主工具并发审批、嵌套子工具审批、子代理审批、`ask` 提问、额度预留回退确认）均统一留在输入器正上方的 `#dockRequest`，确保单一键盘焦点与无歧义的数字键 `1–9` / `Esc` 语义，不破坏对话流垂直阅读稳定性。
2. **单条 vs 并发多条切换条**：
   - 仅 1 条阻塞请求时，视觉与现有 M2-S1/S2 停驻卡完全一致，不显示切换栏。
   - 同时存在 `≥ 2` 条阻塞请求时，在 `.qa-card` 顶部呈现紧凑**多请求切换条**（`.dk-switcher`）：
     - 左侧为可横向滚动的请求标签列表（展示图标 + 简洁脱敏动作与短目标，如 `命令 · npm test`、`写入 · config.json`、`Eval → Edit`、`子代理 · scout`、`额度回退`；已修改选态或填写拒绝草稿的标签带微弱状态点）；
     - 右侧为翻页控件（`←` `2 / 3` `→`），与多题问卷的卡内题目翻页器在视觉层级上严格分离（顶条切换请求，卡内标题栏右侧切换多题页码）；
     - 非编辑区内支持 `Alt+←` / `Alt+→` 切换请求，不与多题问卷的 `←` / `→` 冲突。
     - 窄窗（容器宽 `≤ 560px`）时，标签栏自动横向滚动并保持右侧翻页器与当前项始终可见，不挤压选项列表和提交区。
3. **工具行 / 嵌套子工具行「待审批」徽标双向联动**：
   - 当主工具行（`ToolRow`）或嵌套子工具行（`NestedToolRow`）存在对应 `toolCallId` 的未决审批时，在行尾状态位显示轻量琥珀色徽标按钮 **`待审批`**（含 7px `--status-attention` 指示灯）；当底部 Dock 正展示该条请求时，徽标切换为 **`审批中`** 柔紫强调态。
   - **正向联动**：点击工具行或嵌套行的「待审批」徽标，立即将底部 Dock 切至对应 `requestId`（若 Dock 折叠则自动展开）并将焦点移入卡片。
   - **反向联动**：Dock 卡片来源栏标明调用归属（如 `来自 Eval → Edit` 或 `子代理 · scout`），点击「定位调用」可将对话流平滑滚至对应工具行并临时高亮（若位于已收起的工具组或嵌套区则自动展开）。
4. **乱序审批与状态隔离**：
   - 用户可任意顺序切卡并答复，不再受队首串行限制。
   - 每条请求的选中项、拒绝替代说明草稿、多题页码与折叠状态按 `requestId` 独立持久化在内存中；切换请求绝不丢稿、不串选、不串事件。
   - 答复某一条后，仅移除该条并在对话流落下对应审批回执，Dock 自动切至相邻下一条未决请求；单条拒绝或跳过仅作用于对应 `toolCallId`，不影响同批并发执行的其他工具。
   - 点击停止本轮时，一次性撤回全部未决请求并分别落回「未作答」。

### 1.2 嵌套子工具行展示（Eval `tool.*` / Bash 挂载命令 / Eval prelude / Advisor）

1. **视觉承接（复用既有工具行样式，不另造独立样式）**：直接复用正式端 `ToolRow`（含 `ReadRow` 主题柔粉、`OperationRow` 图标/动词次级色/目标加重/行尾状态、`SpecializedRecord` 专项展示）作为嵌套子项的统一行样式，不引入独立的来源药丸或另起视觉体系；仅挂在父工具行下方并通过轻量缩进与左侧引导线表明层级归属。
2. **默认折叠与自动露出规则**：
   - 嵌套调用 ≥ 2 项时，顶部沿用现有透明浅灰折叠头样式展示总数（如 `内部调用 · 4 项` + 旋转箭头）；仅 1 项时可直接精简展示。
   - 常态默认收起，收起态仅展示**最新 1 条**嵌套调用；若存在**待审批**、**运行中**或**失败**的嵌套项，自动露出这些关键行（用户手动收起优先）。
   - 展开后按开始顺序逐行渲染真实工具行：待审项行尾挂 **`待审批` / `审批中`** 徽标联动底部 Dock；带有效快照的嵌套 `read`/`write`/`edit` 点击文件名直接复用现有右侧只读 `FilePane` 预览。
3. **严格计数边界**：
   - 嵌套子工具通过 `parentToolCallId` 归属父工具，**绝不计入**外层 `ToolGroup` 的分类计数（如父 `Eval` 内调 3 次 `tool.read` 和 1 次 `tool.edit`，组头仍只计 `执行了 1 段代码`）。
   - 冷重开仅恢复已落盘的脱敏嵌套摘要，不重跑工具、不伪造缺失快照或退出码。

### 1.3 缓存预热（`cacheWarming: "streaming"`）与额度预留回退确认（`UsageFallbackConfirmer`）

1. **缓存预热状态提示**：
   - 严禁启用 `"idle"`；仅在活跃轮次等待期且用户配置开启时运行 `"streaming"`，轮次结束立即停止。
   - 收到 `cache_warming_start` 时，在**活动工具组头计时右侧**与**底栏上下文区域**显示短暂轻量状态文字（`保活上下文缓存` + 微弱脉冲小点，开启减少动态时静止），不弹 toast、不生成气泡、不写入历史；收到 `cache_warming_end` 静默消退。
   - 触发桥接压缩（`bridgeCompaction`）时，在对话流原位插入一条极简只读发丝分割标记（`已自动压缩上下文` + 可选压缩前/后词元摘要），不进入复制正文，冷重开按真实压缩记录还原。
2. **额度预留回退确认**：
   - 直接复用底部 `#dockRequest` 编号确认卡（支持并入多请求切换条）：
     - 标题明确提示「当前模型额度已触及预留阈值，是否切换备用模型？」；
     - 卡内浅底信息块清晰展示：触发原因、当前模型、建议备用模型；
     - 提供明确编号选项：`1. 本轮切换到备用模型继续`、`2. 保持原模型继续`、`3. 停止本轮`；绝不静默换模；答复后在对话流落下轻量只读确认回执。

### 1.4 活会话非破坏性分支（`cloneBranch`）与侧栏会话菜单入口

1. **双入口交互时机**：
   - **对话流内入口**：已结束轮次的底部 **「从此处分支」** 按钮仍一键继承整轮。相邻的 **「从问答处分支」** 菜单仅列可继承的已答问答，按本轮问答顺序与题目区分；它沿用既有问答截止位置，不新增一层权限或状态。问答卡仍只读。当前会话运行中可操作较早的已结算轮次；尚未结算的当前轮不显示底部操作栏与分支按钮。
   - **左侧栏会话菜单入口**：在左侧栏每个会话行的更多菜单（`SessionRow` `DropdownMenu`）新增 **`创建分支`** 项（位于「置顶此会话」下方），支持对该会话最新已完成轮次一键创建独立分支（未曾点开的冷态历史会话按需冷读恢复，0 Worker；活跃运行中会话走非破坏性 `session.clone_branch`；无已完成轮次时温和提示）。
2. **行为边界**：
   - 空闲/冷态会话创建分支：沿用既有逻辑立即打开新分支会话（冷态 0 Worker）。
   - 活跃运行中会话创建分支：通过 `session.clone_branch` 在活会话 Worker 内非破坏性克隆出已落盘的独立分支会话并列在侧栏；若源会话正是当前前台正在运行的会话，不强行抢切视图，弹出非阻塞提示（含 `查看分支` 快捷入口），**原会话继续无缝运行（侧栏保持青色运行灯），流式正文、在途工具、待审批请求与原 JSONL 均不受打断或改写**。

---

## 2. 状态所有者与零补丁底座契约

| 状态 / 能力 | 唯一所有者 | 零补丁实现边界 |
|---|---|---|
| 审批调用身份（`toolCallId` / `parentToolCallId`）与命令 | OMP 执行器、`packages/worker/src/adapter/{ui-bridge,tool-approval,approval-scope}.ts` | 优先透传原生 ID；无 ID 的直接审批可取当前真实调用，无 broker 的 Eval prelude 仅保留外层关联，不把外层 ID 当成内层 ID。每条请求仍独立答复。命令优先用原生 `shellCommand`，缺失时用实际调用参数，展示再次脱敏，不从提示文案推断授权；`ask` 经 `approvalInvocation("ask", ui)?.id` 补齐 `toolCallId` |
| 嵌套子工具实时投影与历史摘要 | `packages/worker/src/adapter/{approval-scope,nested-tools,session-tools,session-events,desktop-history}.ts` | `ApprovalScope` 按 `parentId !== undefined` 捕获 Eval `tool.*` 与 Bash 挂载命令；包装 `session.getEvalPreludes()` 并沿用原生回调的 prelude 调用 ID，不另编号；`preloadedPreparedExtensions` 订阅 `tool_call`/`tool_result` 捕获 Advisor；落盘至 `omp-bot.turn.v1` 可选脱敏 `nested` 字段 |
| 扩展压缩 | OMP 当前会话 | 主、子会话的既有桌面 UI 绑定均用原生 `runExtensionCompact` 转接空参、指令字符串和选项对象，保留失败结果；重绑无需完整初始化扩展，也不重发启动事件 |
| 活会话非破坏性分支 | `packages/worker/src/adapter/sdk-adapter.ts` + `@omp-bot/host-core` | Worker 新增 `session.clone_branch`（非串行直通命令，不排在运行中 `prompt` 后），调用原生 `session.sessionManager.cloneCurrentSession()` + `createBranchedSession(leafId)` + `clone.close()`，对原活会话零破坏 |
| 额度预留回退确认 | `packages/worker/src/adapter/sdk-adapter.ts` | 注册原生 `session.setUsageFallbackConfirmer(...)`，映射为带 `meta.kind = 'usage_fallback'` 的 `ui_request` |
| 流式缓存预热 | `packages/worker/src/adapter/session-bootstrap.ts` + `session-events.ts` | 会话上限放开至 `"streaming"`（与 `providers.cacheWarming` 取低值，永不开启 `"idle"`），转发 `cache_warming_start`/`cache_warming_end` 与桥接压缩事件 |
| 并发请求队列与当前选中请求 | `apps/desktop/src/renderer/{runtime/session.ts,store.ts,dock/}` | 解除 `chat.requests[0] !== req` 限制；按 `requestId` 精确提交与移除，维护会话级 `activeRequestId` 与 `WeakMap<Request, PromptDraft>` |

### 协议增量契约（`@omp-bot/protocol`）

1. **握手能力位**：`hello_ack.capabilities` 新增 `session.clone_branch`（旧 Worker 缺此能力时，活会话运行中点击分支返回明确版本提示而非静默中断运行）。
2. **`UiRequestMeta` 增补**：
   - `toolCallId?: string`、`parentToolCallId?: string`（`19.7.1` 原生透传）；
   - `kind?: 'approval' | 'ask' | 'usage_fallback'`；
   - `sourceLabel?: string`（脱敏来源简述，如 `Eval → Edit`）；
   - `usageFallback?: { reason: string; currentModel: string; fallbackModel: string }`。
3. **`EventBody` 增补**：
   - `tool_start` / `tool_update` / `tool_end` 增加可选 `parentToolCallId?: string`（凡携带 `parentToolCallId` 的事件在前端归属对应父工具 `nested[]`，不进入顶层 `ToolGroup`）；
   - `cache_warming`：`{ type: 'cache_warming'; phase: 'start' | 'end'; bridged?: boolean; beforeTokens?: number; afterTokens?: number }`。

---

## 3. 验收标准

### 3.1 原型验收（编码放行门禁）
1. 在离线 Chrome 实测 [M3-S1 独立交互原型](../../prototypes/m3-s1-review/index.html) 的**深色 / 浅色双主题**与**宽窗（1280×800）/ 窄窗（420×760）**布局，留存实景截图并核查零横向溢出、字号与对比度符合双主题规范。
2. 交互自测覆盖：3 条并发审批（含主 Bash、主 Write、Eval 嵌套 Edit）+ 1 条子代理审批 + 1 条额度预留回退确认的乱序切换、各自保留草稿、工具行与嵌套行「待审批」徽标双向定位、单条拒绝不影响其余项、嵌套列表折叠与失败/待审自动露出、缓存预热短暂提示与桥接压缩分割线、运行中点击第 1 轮「从此处分支」生成新分支且原会话保持运行态。

### 3.2 正式端验收（原型确认后实施）
- **适配层复用验收**：在主、子执行器验证无参、字符串、选项和失败压缩；重绑不重复触发会话启动。并发同文审批分别核对原生调用标识、独立答复、缺失内层标识及命令脱敏。

1. `bun run arch:guard`（0 违规，单文件 ≤ 400 行）、`bun run typecheck`、`bun run verify:s15:upgrade`（**新增补丁 0 行**；当时仍 311 行）全绿。现行补丁变更为 574 行。
2. 契约单测与离屏 Electron 编译态实机 E2E：真实模型同轮触发双并发工具审批反序答复、Eval 内部 `tool.*` 嵌套透视与冷重开、运行中对历史轮次执行 `session.clone_branch` 验证原会话不中断且分支独立可续聊、`cacheWarming:"streaming"` 轮次结束 0 空闲请求、退出 0 残留 Worker。
