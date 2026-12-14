# [S1-M0] Spec 增量设计

> 本文档描述 `S1-M0` 对 [`docs/codespec/specs/spec.md`](../../specs/spec.md) 的增量变更，使用 `ADDED` / `MODIFIED` / `REMOVED` 标记。
> **合入位置约定**：本文件不预占 `spec.md` 的固定章号（避免与现行 `spec.md` §4 修订记录冲突）；待 `S1-M0` 退出验证全部通过后，按目标小节标题合入 `spec.md`「核心业务规格与契约基线」章节并重排修订记录章号。

---

## ADDED Requirements

### [目标合入章节] 工作区模块边界、受管清单与编码红线

#### 业务规则

1. **SDK 单一防腐层与双轨隔离**：
   - 全部 `@oh-my-pi/*` 运行时依赖必须唯一声明于独立受管 Bun 清单文件 `runtime/bun-worker/package.json`；根 `package.json` 与全部工作区子包（含 `packages/worker/package.json`、`packages/contracts`、`packages/daemon`、`apps/web`、`apps/desktop`）均禁止在 `dependencies`、`devDependencies`、`peerDependencies` 或 `optionalDependencies` 中声明任何 `@oh-my-pi/*` 包；
   - 源码层面仅 `packages/worker/src/**` 允许导入 `@oh-my-pi/*`（在 `S1-M0` 离线脚手架阶段不产生实际 `@oh-my-pi/*` 运行时导入；真实 SDK 导入门禁归属 `S1-M1` 首项任务）。
   - **验收条件**：在 `packages/daemon` 或 `apps/web` 源码中以静态 `import`、动态 `import()`、`export ... from` 或 `require()` 引入 `@oh-my-pi/*` → 静态边界守卫退出非零并定位文件与行号。
   - **验收条件**：在 `packages/worker/package.json` 或根 `package.json` 中写入 `@oh-my-pi/*` → 静态边界守卫退出非零。

2. **精确验收基线版本锁定**：
   - `runtime/bun-worker/package.json` 必须精确锁定主包 `@oh-my-pi/pi-coding-agent`、全部 11 个同版本子包及平台原生叶子包（含主首发平台 `@oh-my-pi/pi-natives-win32-x64`）为精确版本 `"19.6.0"`，严禁出现 `^`、`~`、`*`、`latest` 或范围表达式。
   - **验收条件**：将 `runtime/bun-worker/package.json` 中任意 `@oh-my-pi/*` 包版本改为 `"^19.6.0"`，或删去任意必需子包 / `@oh-my-pi/pi-natives-win32-x64` → 静态边界守卫退出非零并指出违规包名。
   - **验收条件**：全部主包、11 子包与平台叶子包均精确锁定 `"19.6.0"` → 静态边界守卫通过。

3. **Electron Preload 沙箱与宿主无关包零 Node 内置/全局红线**：
   - `apps/desktop/src/preload/**`、`packages/contracts/src/**` 与 `apps/web/src/**` 均严禁导入任何 Node 内置模块（含 `node:*` 与无前缀内置模块名），且从 `apps/desktop/src/preload/**` 出发的**完整可达静态依赖闭包**（含工作区内共享模块与 `@omp-bot/contracts`）严禁出现任何 Node 内置模块、不可静态解析的动态 `import(expr)` 或 `@oh-my-pi/*`；
   - 生产编译配置均排除测试目录；针对 Electron 声明文件显式引用 `@types/node` 的现实风险，Preload 桥接须经窄类型边界封装，并由静态 AST 守卫双重禁止在 `apps/desktop/src/preload/**` 与 `packages/contracts/src/**` 中出现对 Node 全局自由标识符（`Buffer`、`process`、`global`、`setImmediate`、`__dirname`、`__filename`、`require`、`module`、`exports`）的任何引用。
   - **验收条件**：Preload 直接导入 `node:child_process`，或通过同包辅助文件 / `@omp-bot/contracts` 传递导入 `node:fs` → 静态边界守卫退出非零并打印可达路径链。
   - **验收条件**：在导入了真实窄 `contextBridge` 桥接声明的 Preload 或 `packages/contracts` 生产源码中引用 `Buffer` 或 `process` → 对应宿主 `typecheck` 编译报错且 AST 守卫拦截（核验具体诊断原因，不仅看退出码）。

4. **单向包依赖、单文件 400 行上限与中文 TSDoc 契约**：
   - 工作区包依赖必须严格遵循单向有向无环图（`contracts` 零内部依赖；`worker`/`daemon`/`web`/`desktop` 仅可单向依赖 `contracts`），严禁跨包相对路径或路径别名绕过包出口；
   - `packages/*/src/**/*.{ts,tsx,mts,cts}` 与 `apps/*/src/**/*.{ts,tsx,mts,cts}` 下所有非测试（排除 `*.test.ts`、`*.test.tsx`、`__tests__/**`）且非纯类型声明（排除 `*.d.ts`）源码文件不得超过 **400 行**；
   - `@omp-bot/contracts` 全部导出的接口字段与公开对象类型成员必须附带中文 TSDoc（`/** 中文说明 */`），并在代码规范与守卫检查中被核验。
   - **验收条件**：新增超过 400 行的非测试 `.ts`/`.tsx`/`.mts`/`.cts` 源码文件 → 静态边界守卫退出非零并报告实际行数；测试文件（`*.test.ts` / `*.test.tsx`）超过 400 行时不误报失败。
   - **验收条件**：`packages/contracts` 尝试依赖其他内部包或使用相对路径跨包导入 → 静态边界守卫退出非零。

#### 异常场景

1. **场景：受管运行时清单与环境版本不匹配**
   - **触发条件**：受管运行时清单校验纯函数收到 Bun 版本低于 `1.4.4`、OMP 版本不等于 `19.6.0`、或缺失必需子包/原生叶子包的输入。
   - **系统行为**：返回结构化失败对象（含错误码、期望值、实测值与中文诊断消息），绝不静默降级至系统 PATH 未知版本。
   - **触发边界**：`S1-M0` 通过静态守卫（校验清单文件完整性）与单元测试验证该诊断契约；真实本机受管 Bun 启动拦截在 `S1-M1` 接线落地。

---

### [目标合入章节] 三端跨进程协议与 `v19.6.0` 全量事件契约

#### 业务规则

1. **定向租约帧头与序号单调性**：
   - 控制面与受管 Worker 之间所有会话作用域帧必须携带租约帧头：`sessionId`（非空字符串）、`leaseEpoch`（正整数 `>= 1`）、`workerInstanceId`（非空字符串）、`direction`（`"daemon_to_worker" | "worker_to_daemon"`）与传输序号 `seq`（非负整数）；
   - `seq` 在同一四元组 `(sessionId, leaseEpoch, workerInstanceId, direction)` 内**严格从 `0` 起步并按 `+1` 单调递增**（`0, 1, 2, ...`）；**任意 Worker IPC 断连后禁止同租约半途续传，必须以持久化递增的新 `leaseEpoch` 与新 `workerInstanceId` 重建连接且 `seq` 重新归 `0`**（在途未决副作用由控制面裁定 `outcome_unknown`，界面侧按 `eventCursor` + `UiReconnectSnapshot` 无损恢复）；传输序号与业务命令幂等键（`clientRequestId` / `operationId`）彻底分离；
   - 控制面必须持久化分配单调递增的 `leaseEpoch`；任何带有过期 `leaseEpoch` 或不匹配 `workerInstanceId` 的迟到帧必须被状态跟踪校验器确定性拒绝，首帧非 `0` 视作丢帧缺口，序号重复或跳号返回明确异常类型（`duplicate_seq` / `seq_gap` / `stale_lease`）。
   - **验收条件**：合法双向并发帧分别在各自 `direction` 通道独立递增 → 状态校验器全部放行。
   - **验收条件**：缺少 `leaseEpoch`、`leaseEpoch <= 0`、同一方向出现重复或倒退 `seq`、或旧 `leaseEpoch` 迟到帧 → 校验器返回对应错误码并拒绝。

2. **`v19.6.0` 永久真值快照对齐（36 顶层 + 13 增量子事件 + JSON 往返语义）**：
   - 事件常量表与纯函数校验器必须与永久受控基线快照 [`docs/codespec/specs/v19.6.0-golden-snapshot.json`](../../specs/v19.6.0-golden-snapshot.json)（溯源至 `can1357/oh-my-pi@v19.6.0` 提交 `f8e5b80af1229795be26731e0904864a0090f3de`，归档本变更后位置保持永久不变）逐项零差集对齐：
     - **`AgentEvent` 核心 11 项**（`packages/agent/src/types.ts:1303–1332`）：`agent_start`、`agent_end`、`turn_start`、`turn_end`、`message_start`、`message_update`、`message_end`、`tool_execution_start`、`tool_execution_update`、`tool_stream_update`、`tool_execution_end`；
     - **`AgentSessionEvent` 扩展 25 项**（`packages/coding-agent/src/session/agent-session-events.ts:25–128`）：`agent_pause`、`auto_compaction_start`、`auto_compaction_end`、`manual_compaction_start`、`manual_compaction_end`、`auto_retry_start`、`auto_retry_end`、`cache_warming_start`、`cache_warming_end`、`retry_fallback_applied`、`retry_fallback_succeeded`、`model_changed`、`config_warnings_changed`、`advisor_cost_changed`、`advisor_yielded`、`advisor_catchup_start`、`advisor_catchup_end`、`ttsr_triggered`、`todo_reminder`、`todo_auto_clear`、`irc_message`、`notice`、`thinking_level_changed`、`goal_updated`、`queue_update`；
     - **`message_update` 内 13 种 `AssistantMessageEvent` 子事件**（`packages/ai/src/types.ts:2176–2199`）：`start`、`text_start`、`text_delta`、`text_end`、`thinking_start`、`thinking_delta`、`thinking_end`、`image_end`、`toolcall_start`、`toolcall_delta`、`toolcall_end`、`done`、`error`；
   - **关键载荷语义不可篡改**：
     - `agent_pause` 必须保留上游原始字段 `{ messages, yielded: boolean, awaiting: boolean }`，允许附加可选派生 `wakeSources?: { jobs: string[]; agents: string[]; queued: boolean }`，**严禁**强行替换为必填三选一枚举而拒收 `awaiting: false` 的重试/压缩/提醒/Hook 续跑暂停；
     - `retry_fallback_applied` 必须要求 `{ from, to, role, reason? }`，与 `retry_fallback_succeeded { model, role }` 严格区分；
     - `queue_update` 必须要求 `{ steering: string[], followUp: string[], liveSteered: number }`，且 `0 <= liveSteered <= steering.length`（前 `liveSteered` 项为已采纳插话，不可被删除指令触达）；
     - `cache_warming_start` 要求 `{ phase, method, provider, model }`，`cache_warming_end` 额外要求 `outcome: "hit" | "miss" | "error" | "aborted"`；
     - `message_update` 线上投影 DTO 与 SDK 原始事件严格分层：**线上仅发增量子事件与消息标识（禁止每帧重复附带完整 `partial` 消息对象）**，其中除 `start`/`done`/`error` 外的 10 种子事件必须要求非负整数 `contentIndex`；
     - **JSON 线上 `undefined` 转换规则**：`auto_compaction_end.result` 与 `thinking_level_changed.thinkingLevel` 在上游 SDK 中可为 `undefined`（经 `JSON.stringify` 会被省略）；线上契约显式接受 `null` 或缺省省略，严禁按对象必含键误拒合法 JSON 帧。
   - **验收条件**：契约测试对 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 执行双向差集断言，并对上述全部关键事件执行合法/非法与 `JSON.parse(JSON.stringify(evt))` 往返夹具校验。

3. **`ExtensionUIContext` 四分类建模、审批范围校验与真实原语语义**：
   - 严格按 `v19.6.0` `extensions/types.ts:422–587` 与 `ask-dialog.ts:47–58` 将接口方法拆分为四类，绝不把有返回值方法塞进单向信号：
     1. **8 类阻塞交互原语**（双向请求/响应 + `extension_ui_cancel` 撤销 + 重连待处理快照）：
        - `select` / `input`（支持 `secret?: boolean`）/ `editor`：`submit(value)` | `cancelled`；
        - `confirm`：`submit(confirmed: boolean)` | `cancelled`（映射 `false`）；
        - `askDialog`：`submit(answers, timedOut?)`（超时带推荐答案提交）| **`chat`**（无载荷分支，表示退出弹窗转入常规对话，后续输入独立走 `send_prompt`）| `cancelled`；
        - `formDialog`：`submit(data, notes?, images?, timedOut?)`（支持强类型 `OptionNote[]` 与按字段名组织的 JSON 安全图片引用表 `Record<string, readonly ArtifactRef[]>`，Worker 还原为 SDK `Map`；超时带当前表单值提交）| `cancelled`；
        - `declinableFormDialog`：`submit(data, notes?, images?, timedOut?)` | `declined` | `cancelled`；
        - `approve`：`submit(answer)` | `cancelled`（映射 `"deny"`）；**响应校验器必须结合当前有效请求 `ExtensionApprovalPrompt` 核验授权范围与单次消费态**：仅当请求提供 `session` 时才允许 `"session"`，仅当请求 `grants` 明确列出对应 `scope` 时才允许 `{ grant, always }`，任何越权、过期、已消费或非明确批准一律拒绝并按 `"deny"` 处理；
     2. **8 类真正单向信号**（`extension_ui_signal`）：`notify`、`setStatus`、`setWorkingMessage`、`setTitle`、`setEditorText`、`pasteToEditor`、`setWidget`（仅纯文本行）、`setToolsExpanded`；
     3. **2 类同步读取镜像**（UI → Worker `ui_state_sync` 主动镜像草稿与折叠态，Worker 本地同步直读零阻塞）：`getEditorText(): string`、`getToolsExpanded(): boolean`；
     4. **可选省略与划出项**：`openTerminal`（上游可选方法，S1 桌面不暴露，若后续开放须走独立请求/响应与副作用账本）与 13 项纯终端方法（`custom`/`setFooter`/`setHeader`/`onTerminalInput`/`composer`/TUI `theme` 等）显式划出 GUI 验收。
   - **验收条件**：四分类清单与 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 零差集对齐；越权审批响应（例如仅允许单次批准的请求返回 `"session"` 或未列入 `grants` 的目录授权）、`askDialog` 的 `chat` 分支、以及 `askDialog`/`formDialog` 带答案的 `timedOut: true` 均通过正/反例校验。

4. **分级整帧 JSON UTF-8 预算与通用外置工件引用**：
   - 严格区分 SDK 原始载荷与线上投影 DTO，并将**所有通道的通用外置**纳入 `ArtifactRef`（`channel: "content" | "details" | "message_payload" | "queue_payload" | "ui_prompt" | "image_payload"`），彻底消除非工具长载荷触发拒帧或 `seq_gap` 的死角：
     - **工具原始大载荷触发落盘阈值**：`ARTIFACT_SPILL_THRESHOLD_BYTES = 262144`（256 KiB）；
     - **落盘工具结果帧预算**：`IPC_MAX_TOOL_SPILLED_FRAME_BYTES = 4096`（4 KiB，按最终 `JSON.stringify(frame)` 的 UTF-8 字节数计量；包含 `40,037 B` 残余截断正文或双 30 MiB 落盘均须满足整帧 JSON ≤ 4096 B）；
     - **常规控制/非工具投影帧预算**：`IPC_MAX_CONTROL_FRAME_BYTES = 65536`（64 KiB 最终 JSON UTF-8 字节）；单条 `queue_update` 长文本、长回复、`agent_end` 消息集、大审批详情或图片超过该预算时通过通用 `ArtifactRef` 外置，确保线上永不因大文本拒帧断序；
     - **JSON 转义安全动态缩减**：预览裁剪器必须按**最终 `JSON.stringify(frame)` 的 UTF-8 字节长度**（而非未转义原始字符串长度）动态缩减 `previewText`，防止 1536 个控制字符经 JSON `\u00xx` 转义膨胀至 9216 B 撑破 4 KiB 上限。
   - **验收条件**：双 30 MiB 工具载荷、`40,037 B` 残余正文、1536 个控制字符预览、5 KiB 排队文本、超长回复/图片与审批详情经帧构造与预算校验纯函数检验，全部生成合法在线帧且不触发 `seq_gap`，任何构造后超预算帧均被校验器拒绝。

5. **操作标识、`outcome_unknown` 失联裁决与迟到回执对账**：
   - 所有副作用命令必须携带稳定关联键 `operationId`（全局唯一）与 `clientRequestId`（界面幂等键）、`operationKind` 与 `targetSummary`；
   - 终态枚举严格分为 `completed | failed | cancelled | outcome_unknown`；凡处于 `outcome_unknown` 终态，必须同时满足 `autoRetryForbidden: true`、非空 `operationId`、非空 `targetSummary` 与非空 `reason`；
   - 协议与账本契约必须明确：控制面在向 Worker 派发副作用命令**之前**先记录 `dispatched` 意图；当 Worker 崩溃、强杀或断连导致在途操作未收到终态回执时，**由控制面主动将全部未决副作用操作裁定为 `outcome_unknown`**（不依赖已崩溃的 Worker 自报），且迟到回执不得静默覆盖，必须进入人工对账流程。
   - **验收条件**：构造缺 `operationId`、缺 `targetSummary` 或 `autoRetryForbidden: false` 的 `outcome_unknown` 对象 → 校验器拒绝；模拟「派发后回执前 Worker 断连」→ 失联裁决纯函数输出对应 `operationId` 的 `outcome_unknown` 记录并保留迟到回执对账入口。

6. **Worker 四态生命周期、完整钉住条件与异常隔离**：
   - 受管 Worker 主状态严格保持四态：`cold | starting | hot | draining`，并外挂独立状态字段 `exitConfirmed: boolean` 与 `isolationState: "normal" | "readonly_quarantined"`；
   - 完整禁止休眠钉住原因集合（与 Q4 内存闭环文档一致）：`streaming`、`queued_input`、`active_subagent`、`parked_subagent`（停靠子代理）、`active_async_job`、`awaiting_human_ui`、`paused_session`（`/pause` 暂停态）、`active_loop_controller`、`retry_backoff`、`ephemeral_state`；
   - **状态迁移规则**：
     - 常规路径：`cold → starting`、`starting → hot`、`starting → draining`、`hot → draining`（仅当 `pinReasons` 为空，或显式标注强制退出/崩溃回收）、`draining → cold`（**必须同时满足 `exitConfirmed === true` 且写锁已安全释放**）；
     - 异常路径：当 `hot` 或 `draining` 发生进程强杀/异常断连且尚未确认退出，或 `flush/dispose` 失败时，禁止进入 `cold` 重授写权，必须置 `isolationState = "readonly_quarantined"` 直至退出与锁状态确认完毕。
   - **验收条件**：存在 `parked_subagent` 或 `paused_session` 时触发空闲回收 `hot → draining` → 状态机拒绝；`exitConfirmed: false` 时尝试 `draining → cold` → 状态机拒绝并维持只读隔离。

7. **控制面 ↔ 界面 Loopback HTTP/WS 判别联合契约**：
   - 统一线上字段名与判别联合结构（严禁 `payload: unknown`）：
     - 界面命令信封 `UiCommandEnvelope`：`{ clientRequestId, sessionId, command: UiCommand }`，其中 `UiCommand` 为强类型判别联合（`send_prompt`、`steer`、`follow_up`、`abort`、`respond_ui`、`sync_ui_state`、`reconcile_outcome`、`switch_branch`、`rewind`、`fork` 等，各自校验必需载荷字段）；
     - 控制面投影事件信封 `UiEventEnvelope`：`{ eventCursor, sessionId, emittedAt, payload: UiProjectedEvent }`，其中 `UiProjectedEvent` 为强类型判别联合（`session_event`、`ui_request`、`ui_cancel`、`ui_signal`、`operation_ledger`、`worker_state`）；
     - 标准化错误信封 `UiErrorEnvelope`（`code` 覆盖 `unauthorized_token`、`invalid_origin`、`duplicate_client_request`、`lease_conflict`、`invalid_payload`、`outcome_unknown_blocked`、`session_readonly_quarantined` 与简体中文 `message`）；
     - 断线重连快照 `UiReconnectSnapshot`（含 `latestCursor`、`isolationState`、`pendingUiRequests` 与 `pendingOutcomeUnknown`）。
   - **验收条件**：缺认证令牌、非法 `Origin`、重复 `clientRequestId`、非法游标、或 `UiCommand`/`UiProjectedEvent` 内部载荷缺字段/错类型 → 校验器返回对应标准错误码并拒绝。

#### 可观察交互边界

```mermaid
sequenceDiagram
  participant Client as 界面客户端
  participant Control as 本地控制面
  participant Exec as 受管执行器

  Client->>Control: 命令请求 (clientRequestId, sessionId, payload)
  Note over Control: 校验令牌/Origin/幂等，派发副作用前落盘 operationId 意图
  Control->>Exec: 定向命令帧 (sessionId, leaseEpoch, workerInstanceId, direction=d2w, seq, operationId)
  Exec-->>Control: 定向事件/交互帧 (direction=w2d, seq, 常规 ≤64 KiB / 落盘工具帧 ≤4 KiB JSON 预算)
  Note over Control: 若 Exec 断连且 operationId 未结，控制面裁定 outcome_unknown；迟到回执走对账
  Control-->>Client: 投影事件帧 (eventCursor) / 阻塞交互请求与撤销 / 断线重连快照
```

---

### [目标合入章节] 独立 GUI 会话根规范化分桶与导入边界规则

#### 业务规则

1. **规范化路径分桶与必填双根守卫（`S1-M0` 静态基线）**：
   - 桌面分桶纯函数接收**已由调用方规范化的** `{ canonicalCwd, canonicalHomeDir, canonicalTempDir, guiSessionsRoot, defaultTuiSessionsRoot, platform }`（`guiSessionsRoot` 与 `defaultTuiSessionsRoot` 均**必填**，不允许省略），严格复现 `v19.6.0` `session-paths.ts:96–175` 编码逻辑（Windows 扩展前缀剥离、`tempDir` 优先于 `homeDir`、相对路径 `-tmp-*` / `-*`、绝对路径 `--*--`）；
   - 纯函数必须检验输出目录严格作为 `guiSessionsRoot` 的单层直接子目录（防御 `..` 路径穿越），且校验 `guiSessionsRoot` 与 `defaultTuiSessionsRoot` 彼此不包含、不重合（Windows 按大小写不敏感比较）。
   - **验收条件**：输入 `docs/codespec/specs/v19.6.0-golden-snapshot.json` 全部 9 组 Windows/POSIX 向量 → 输出 `scope` 与 `encodedDirName` 逐字节完全一致。
   - **验收条件**：`guiSessionsRoot` 与 `defaultTuiSessionsRoot` 相同、互为父子目录、或拼接目标发生 `..` 越界逃逸 → 抛出结构化越界错误并拒绝返回路径。
   - **工程分工声明**：真实文件系统的 `realpathSync`、Windows 8.3 长路径展开、junction 符号链接解析与不存在路径的最近已存在祖先校验，在 `S1-M1` 接入真实受管 Bun Worker 与原生 `sessionDirForCwd` 时于每次磁盘写入前强制执行。

2. **外部终端导入、历史分叉定时隔离与撤回文件还原资格判定**：
   - 会话元数据契约必须记录 `sourceKind: "gui_native" | "imported_from_tui" | "forked_from_gui"`、导入边界字段（`sourceKind === "imported_from_tui"` 时 `importBoundaryEntryId` 必填）与继承定时任务激活策略字段 `inheritedSchedulesPolicy: "disabled_until_reconfirmed"`（导入与分叉默认停用继承自原会话的 `scheduled_prompts`，严禁与原 TUI 或原会话重复执行）；
   - 「是否允许同时还原文件」判定纯函数在以下任一情况必须返回 `{ allowed: false, reason }`：目标节点位于导入边界之前或之上（`pre_import_no_snapshot`）、目标节点缺失桌面快照（`missing_snapshot`）、会话处于只读隔离态（`session_readonly_quarantined`）。
   - **验收条件**：导入边界前节点调用判定函数 → 返回 `{ allowed: false, reason: "pre_import_no_snapshot" }`；导入或分叉会话默认判定继承定时任务是否自动激活 → 返回 `false`（须用户显式重新确认）。

---

## MODIFIED Requirements

无（当前 `spec.md` §2 尚无已实现业务功能）。

---

## REMOVED Requirements

无。

---

## 数据约束变更

### ADDED

#### `SessionLeaseHeader`（定向跨进程租约帧头）

1. `sessionId`：非空字符串，唯一标识一条 GUI 独立会话。
2. `leaseEpoch`：正整数（`>= 1`），由控制面持久化单调递增分配。
3. `workerInstanceId`：非空字符串，标识单次受管 Bun Worker 进程实例。
4. `direction`：枚举 `"daemon_to_worker" | "worker_to_daemon"`。
5. `seq`：非负整数，在同一 `(sessionId, leaseEpoch, workerInstanceId, direction)` 四元组内严格单调递增。

#### `ArtifactRef`（前置大结果工件引用）

1. `artifactId`：非空唯一工件标识。
2. `sha256`：64 个小写十六进制字符（对应 256 位 SHA-256 摘要，正则 `/^[0-9a-f]{64}$/`）。
3. `byteLength`：原始未截断载荷字节数（正整数）。
4. `channel`：枚举 `"content" | "details" | "message_payload" | "queue_payload" | "ui_prompt" | "image_payload"`，标识被工件化的原始通道。
5. `truncated`：布尔值，指示 `previewText` 相比原始载荷是否经过截断。
6. `previewText`：按最终 `JSON.stringify(frame)` UTF-8 字节动态缩减后的有界只读预览摘要（确保落盘工具帧整帧 JSON UTF-8 ≤ `4096` 字节、常规投影帧整帧 JSON UTF-8 ≤ `65536` 字节，且截断绝不破坏 UTF-16 代理对）。

#### `OperationLedgerRecord`（操作关联与失联裁决记录）

1. `operationId`：非空字符串，跨命令派发、回执与失联裁决的唯一关联键。
2. `clientRequestId`：非空字符串，界面发起幂等键。
3. `sessionId`、`leaseEpoch`：关联所属会话与派发租约。
4. `operationKind`：操作分类（含是否具外部/磁盘副作用标记 `hasSideEffect: boolean`）。
5. `targetSummary`：非空受影响目标摘要。
6. `status`：`"dispatched" | "completed" | "failed" | "cancelled" | "outcome_unknown"`；当 `status === "outcome_unknown"` 时必须满足 `autoRetryForbidden: true` 且附非空 `reason`。

---

## 术语变更

本变更全部术语复用 [`docs/CONTEXT.md`](../../../CONTEXT.md) 既定规范，不新增或修改领域术语。

---

## 合并检查清单

- [ ] `S1-M0` 全部退出验证通过（`verify` 全绿且冷跑 ≤15 秒）
- [ ] `ADDED` 内容按目标小节标题合入 `docs/codespec/specs/spec.md`（不破坏既有修订记录章节）
- [ ] `S1-M0` 变更目录已归档至 `docs/codespec/changes/archives/`
