# 全量规格文档（Spec）

> `omp-bot` 全量功能规格与数据模型基线。随着 `docs/codespec/changes/` 中特性完成验收并归档，按修订式方式持续合入本文件。

## 1. 产品定位

- **项目名称**：`omp-bot`
- **产品形态**：TypeScript 桌面端应用（OMP 开发工作台）
- **当前版本阶段**：已完成 **`S1-M0`（Monorepo 脚手架、静态边界守卫与三端跨进程契约）** 开发与退出验证并归档，准备进入 **`S1-M1`（双层运行时、会话隔离与内存闭环）**。

## 2. 已实现能力清单

| 里程碑 | 能力域 | 实现位置 | 验证状态 |
|---|---|---|---|
| **S1-M0** | Monorepo 五包单向拓扑与受管 Bun 轨权威清单 | `pnpm-workspace.yaml`、`packages/*`、`apps/*`、`runtime/bun-worker/package.json` | ✅ 已通过 `pnpm verify` |
| **S1-M0** | 基于 `typescript@6.0.3` Compiler API 的 5 类静态架构守卫 | `scripts/check-boundaries.mjs`、`scripts/boundary-ast.mjs` | ✅ 已通过 17 项守卫与编译隔离测试 |
| **S1-M0** | `@omp-bot/contracts` 三端跨进程契约与纯函数校验器 | `packages/contracts/src/**`（对照永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json`） | ✅ 已通过 77 项契约与黄金差集测试 |
| **S1-M0** | 受管运行时清单自检与规范化路径分桶守卫纯函数 | `packages/worker/src/{runtime-manifest,session-dir-guard}.ts` | ✅ 已通过 57 项清单与 9 组黄金向量测试 |

## 3. 已合入业务与契约规格（S1-M0 基线）

### 3.1 工作区模块边界、受管清单与编码红线

1. **SDK 单一防腐层与双轨隔离**：全部 `@oh-my-pi/*` 依赖唯一声明于独立受管 Bun 清单 `runtime/bun-worker/package.json`（脱离 `pnpm-workspace.yaml`），主包 `@oh-my-pi/pi-coding-agent`、11 个同版本子包及平台 `.node` 叶子包均精确锁定 `"19.6.0"`（禁 `^`/`~`/`*`/`latest`）；根及全部工作区 `package.json` 严禁声明任何 `@oh-my-pi/*`；源码仅 `packages/worker/src/**` 允许导入 `@oh-my-pi/*`。
2. **Preload 沙箱与宿主无关包零 Node 内置/全局红线**：`packages/contracts/src/**`、`apps/web/src/**` 与 `apps/desktop/src/preload/**` 严禁导入任何 Node 内置模块；从 `apps/desktop/src/preload/**` 出发的完整可达静态依赖闭包严禁出现 Node 内置模块、非字面量动态 `import(expr)` 或 `@oh-my-pi/*`；`apps/desktop/src/preload/**` 与 `packages/contracts/src/**` 生产编译环境排除测试、走窄桥接边界，并经静态 AST 禁止 Node 全局自由标识符（`Buffer`/`process`/`global`/`setImmediate`/`__dirname`/`__filename`/`require`/`module`/`exports`），锁定 `typescript@6.0.3` 下触发 `TS2591`。
3. **单向依赖、单文件 400 行上限与中文 TSDoc**：包依赖严格收敛至 `@omp-bot/contracts`；非测试（排除 `*.test.ts`/`*.test.tsx`/`__tests__/**`）且非 `*.d.ts` 源码单文件不超过 400 行；`@omp-bot/contracts` 全部导出接口与对象类型成员须附带中文 TSDoc。

### 3.2 三端跨进程协议与 `v19.6.0` 全量事件契约

1. **定向租约帧头与断连新租约规则**：会话作用域帧携带 `SessionLeaseHeader`（`sessionId`、`leaseEpoch >= 1`、`workerInstanceId`、`direction: "daemon_to_worker" | "worker_to_daemon"`、`seq` 严格从 `0` 起步按 `+1` 递增）。任意 Worker IPC 断连禁止同租约续传，必须以持久化递增的新 `leaseEpoch` 与新 `workerInstanceId` 归 `0` 重建连接；业务幂等键（`clientRequestId` / `operationId`）与传输序号分离。
2. **`v19.6.0` 永久真值快照对齐**：严格对齐 [`docs/codespec/specs/v19.6.0-golden-snapshot.json`](./v19.6.0-golden-snapshot.json)（溯源 `can1357/oh-my-pi@v19.6.0` `f8e5b80a`）：
   - **36 顶层事件**（`AgentEvent` 11 项 + `AgentSessionEvent` 扩展 25 项）+ **13 增量 `AssistantMessageEvent` 子事件**；
   - `message_update` 线上投影仅发增量子事件与消息标识（禁止重复传完整 `partial`）；`agent_pause` 保留 `{ messages?, messagesRef?, yielded, awaiting, wakeSources? }`；`auto_compaction_end.result` 与 `thinking_level_changed.thinkingLevel` 线上允许 `null` 或 JSON 缺省省略；`retry_fallback_applied` 与 `retry_fallback_succeeded` 严格拆分；`queue_update` 强制 `0 <= liveSteered <= steering.length`。
3. **`ExtensionUIContext` 四分类建模与授权范围校验**：
   - **8 类阻塞交互原语**（支持 `extension_ui_cancel` 撤销与重连待处理快照）：`select`、`confirm`、`input`（`secret?: boolean`）、`askDialog`（`submit(answers, timedOut?) | chat | cancelled`，`chat` 无载荷）、`formDialog`（`submit(data, notes?, images?, timedOut?) | cancelled`）、`declinableFormDialog`（增加 `declined`）、`approve`（必须对照当前有效请求 `ExtensionApprovalPrompt` 核验 `session`/`grants` 允许范围与单次消费，越权或取消按 `"deny"`）、`editor`；
   - **8 类单向信号**（`extension_ui_signal`）：`notify`、`setStatus`、`setWorkingMessage`、`setTitle`、`setEditorText`、`pasteToEditor`、`setWidget`（仅纯文本行）、`setToolsExpanded`；
   - **2 类同步镜像状态**（`ui_state_sync`）：`getEditorText`、`getToolsExpanded`；
   - **S1 省略与划出**：可选 `openTerminal` 在 S1 省略；13 项纯终端方法（`custom`/`setFooter`/`setHeader`/`composer`/TUI `theme` 等）划出 GUI 验收。
4. **分级整帧 JSON UTF-8 预算与通用 6 通道外置**：`ARTIFACT_SPILL_THRESHOLD_BYTES = 262144`（256 KiB 工具原始触发落盘阈值）；落盘工具帧最终 `JSON.stringify` UTF-8 ≤ `4096 B`（预览按最终 JSON 字节动态缩减，防控制字符转义膨胀与 UTF-16 代理对拆破）；常规控制/非工具投影帧最终 JSON UTF-8 ≤ `65536 B`，超限经通用 `ArtifactRef`（`content | details | message_payload | queue_payload | ui_prompt | image_payload`，64 字符小写十六进制 `sha256` + `truncated`）外置。
5. **操作关联、`outcome_unknown` 失联裁决与四态生命周期**：副作用命令携带 `operationId` + `clientRequestId`；控制面派发前落盘 `dispatched` 意图，Worker 断连后由控制面裁定未决副作用为 `outcome_unknown`（强制 `autoRetryForbidden: true` 与目标说明），迟到回执不静默覆盖；Worker 主状态保持 `cold | starting | hot | draining`，配合 10 项完整钉住原因与独立 `exitConfirmed` / `isolationState: "normal" | "readonly_quarantined"`（未确认退出与释锁禁回 `cold`）。
6. **控制面 ↔ 界面判别联合协议**：`UiCommandEnvelope { clientRequestId, sessionId, command: UiCommand }`、`UiEventEnvelope { eventCursor, sessionId, emittedAt, payload: UiProjectedEvent }`、`UiErrorEnvelope` 与 `UiReconnectSnapshot`，全面禁止 `payload: unknown`。

### 3.3 独立 GUI 会话根规范化分桶与导入边界

1. 规范化分桶纯函数接收已规范化 `canonicalCwd`/`canonicalHomeDir`/`canonicalTempDir` 与**必填** `guiSessionsRoot` / `defaultTuiSessionsRoot`，逐字节对齐 `session-paths.ts:96–175` 9 组 Windows/POSIX 黄金向量，并拒绝双根重合/包含或 `..` 路径穿越（真实 FS `realpath`/junction 守卫在 `S1-M1` 写入前叠加执行）。
2. 会话元数据区分 `gui_native | imported_from_tui | forked_from_gui`；外部终端导入与历史分叉默认 `inheritedSchedulesPolicy = "disabled_until_reconfirmed"`（严禁自动激活继承定时任务）；导入边界之前节点确定性返回 `{ allowed: false, reason: "pre_import_no_snapshot" }`。

## 4. 待续里程碑基线索引

- **全周期路线图**：[docs/roadmap.md](../../roadmap.md)（下一步：`S1-M1` 双层运行时、非 OMP 独立 OS 锁、`/schedule` 单调度源与内存闭环）
- **S1 业务边界与 Q1–Q5 原型定稿**：[docs/s1-workbench-boundaries.md](../../s1-workbench-boundaries.md)
- **能力靠齐与排期清单**：[docs/research/v19.6.0-sdk-parity-and-scope.md](../../research/v19.6.0-sdk-parity-and-scope.md)
- **领域共同语言**：[docs/CONTEXT.md](../../CONTEXT.md)

## 5. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立 `omp-bot` 初始规格基线，确认项目定位为 TypeScript 桌面端应用 |
| 2026-12-14 | S1 原型定稿 & 路线图建立 | 索引已锁定的 S1 业务边界、Q1–Q5 原型定稿与路线图 |
| 2026-12-14 | `S1-M0` 验收归档（`2026-12-14-s1-m0-workspace-scaffold`） | 合入五包边界、AST 静态守卫、`v19.6.0` 36+13+8 三端契约、分级整帧预算、操作裁决、四态机与规范化分桶守卫已实现规格 |
