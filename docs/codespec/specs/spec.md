# 全量规格文档（Spec）

> `omp-bot` 全量功能规格与数据模型基线。随着 `docs/codespec/changes/` 中特性完成验收并归档，按修订式方式持续合入本文件。

## 1. 产品定位

- **项目名称**：`omp-bot`
- **产品形态**：TypeScript 桌面端应用（OMP 开发工作台）
- **当前版本阶段**：`S1-M2` 主工作台已验收归档。阶段放行状态以[开发路线图](../../roadmap.md)为准。

## 2. 已实现能力清单

| 里程碑 | 能力域 | 实现位置 | 验证状态 |
|---|---|---|---|
| **S1-M0** | Monorepo 五包单向拓扑与受管 Bun 轨权威清单 | `pnpm-workspace.yaml`、`packages/*`、`apps/*`、`runtime/bun-worker/package.json` | ✅ 已通过 `pnpm verify` |
| **S1-M0** | 基于 `typescript@6.0.3` Compiler API 的 5 类静态架构守卫 | `scripts/check-boundaries.mjs`、`scripts/boundary-ast.mjs` | ✅ 已通过守卫与编译隔离测试 |
| **S1-M0** | `@omp-bot/contracts` 三端跨进程契约与纯函数校验器 | `packages/contracts/src/**`（对照永久快照 `docs/codespec/specs/v19.6.0-golden-snapshot.json`） | ✅ 已通过契约与黄金差集测试 |
| **S1-M0** | 受管运行时清单自检与规范化路径分桶守卫纯函数 | `packages/worker/src/{runtime-manifest,session-dir-guard}.ts` | ✅ 已通过清单测试与 9 组路径黄金向量 |
| **S1-M1** | 共享配置预检、独立会话写入、真实 SDK 对话与工具投影 | `packages/worker/src`、`runtime/bun-worker` | 已通过隔离进程验证 |
| **S1-M1** | 本机 HTTP/SSE、租约、操作与投递账本、按需唤醒 | `packages/daemon/src`、`packages/contracts/src/managed-runtime.ts` | 已通过重启、故障与并发验证 |
| **S1-M2** | 桌面会话、实时交互、只读历史、原生核对、托盘与进程恢复 | `apps/desktop`、`apps/web`、`packages/daemon/src/desktop` | Windows x64 实景验收通过 |
| **S1-M2** | 工作区逐次审批、轮次身份、文件前后像与独立回执 | `packages/worker/src`、`packages/contracts/src/turn-evidence.ts`、`packages/daemon/src` | 真实主子任务、撤权与断联验证通过 |

## 3. 已合入业务与契约规格（至 S1-M2）

### 3.1 工作区模块边界、受管清单与编码红线

1. **SDK 单一防腐层与双轨隔离**：全部 `@oh-my-pi/*` 依赖唯一声明于独立受管 Bun 清单 `runtime/bun-worker/package.json`（脱离 `pnpm-workspace.yaml`），主包 `@oh-my-pi/pi-coding-agent`、11 个同版本子包及平台 `.node` 叶子包均精确锁定 `"19.6.1"`（禁 `^`/`~`/`*`/`latest`）；根及全部工作区 `package.json` 严禁声明任何 `@oh-my-pi/*`；源码仅 `packages/worker/src/**` 允许导入 `@oh-my-pi/*`。
2. **Preload 沙箱与宿主无关包零 Node 内置/全局红线**：`packages/contracts/src/**`、`apps/web/src/**` 与 `apps/desktop/src/preload/**` 严禁导入任何 Node 内置模块；从 `apps/desktop/src/preload/**` 出发的完整可达静态依赖闭包严禁出现 Node 内置模块、非字面量动态 `import(expr)` 或 `@oh-my-pi/*`；`apps/desktop/src/preload/**` 与 `packages/contracts/src/**` 生产编译环境排除测试、走窄桥接边界，并经静态 AST 禁止 Node 全局自由标识符（`Buffer`/`process`/`global`/`setImmediate`/`__dirname`/`__filename`/`require`/`module`/`exports`），锁定 `typescript@6.0.3` 下触发 `TS2591`。
3. **单向依赖、单文件 400 行上限与中文 TSDoc**：包依赖严格收敛至 `@omp-bot/contracts`；非测试（排除 `*.test.ts`/`*.test.tsx`/`__tests__/**`）且非 `*.d.ts` 源码单文件不超过 400 行；`@omp-bot/contracts` 全部导出接口与对象类型成员须附带中文 TSDoc。

### 3.2 三端跨进程协议与 `v19.6.1` 全量事件契约

1. **定向租约帧头与断连新租约规则**：会话作用域帧携带 `SessionLeaseHeader`（`sessionId`、`leaseEpoch >= 1`、`workerInstanceId`、`direction: "daemon_to_worker" | "worker_to_daemon"`、`seq` 严格从 `0` 起步按 `+1` 递增）。Worker IPC 断连或控制面重启时，保留历史水位但作废旧租约；必须以递增的 `leaseEpoch` 与新 `workerInstanceId` 归 `0` 重建连接。业务幂等键（`clientRequestId` / `operationId`）与传输序号分离。
2. **当前受管真值**：严格对齐 [`v19.6.1-golden-snapshot.json`](./v19.6.1-golden-snapshot.json)（溯源 `can1357/oh-my-pi@v19.6.1` `5ab17fa1`）。M0 验收引用的旧快照保持不变：
   - **36 顶层事件**（`AgentEvent` 11 项 + `AgentSessionEvent` 扩展 25 项）+ **13 增量 `AssistantMessageEvent` 子事件**；
   - 校验已知事件及其字段，允许会话扩展事件追加可选字段。`message_update` 只发增量与消息标识，不重复传完整 `partial`；`agent_pause` 必须提供 `messages` 或 `messagesRef`。`auto_compaction_end.result` 与 `thinking_level_changed.thinkingLevel` 允许 `null` 或省略；区分 `retry_fallback_applied` 与 `retry_fallback_succeeded`。
   - `queue_update.liveSteered` 为非负整数，未外置时不得超过 `steering.length`。截断时必须附带 `queue_payload` 引用；只要有引用，内联数组就按预览处理，计数以完整队列为准。
3. **`ExtensionUIContext` 四分类建模与授权范围校验**：
   - **8 类阻塞交互原语**（支持 `extension_ui_cancel` 撤销与重连待处理快照）：`select`、`confirm`、`input`（`secret?: boolean`）、`askDialog`（`submit(answers, timedOut?) | chat | cancelled`，`chat` 无载荷）、`formDialog`（`submit(data, notes?, images?, timedOut?) | cancelled`）、`declinableFormDialog`（增加 `declined`）、`approve`（必须对照当前有效请求 `ExtensionApprovalPrompt` 核验 `session`/`grants` 允许范围与单次消费，越权或取消按 `"deny"`）、`editor`；
   - **8 类单向信号**（`extension_ui_signal`）：`notify`、`setStatus`、`setWorkingMessage`、`setTitle`、`setEditorText`、`pasteToEditor`、`setWidget`（仅纯文本行）、`setToolsExpanded`；
   - **2 类同步镜像状态**（`ui_state_sync`）：`getEditorText`、`getToolsExpanded`。镜像、`setEditorText` 和 `pasteToEditor` 携带非负整数 `revision`，仅应用更高修订号；
   - **S1 省略与划出**：省略可选 `openTerminal` 和原生 `searchSelect`，支持选择与输入的宿主通过上游助手降级，不新增阻塞原语。13 项纯终端方法（`custom`/`setFooter`/`setHeader`/`composer`/TUI `theme` 等）划出 GUI 验收。
4. **分级整帧 JSON UTF-8 预算与通用 6 通道外置**：`ARTIFACT_SPILL_THRESHOLD_BYTES = 262144`（256 KiB 工具原始触发落盘阈值）；落盘工具帧最终 `JSON.stringify` UTF-8 ≤ `4096 B`（预览按最终 JSON 字节动态缩减，防控制字符转义膨胀与 UTF-16 代理对拆破）；常规控制/非工具投影帧最终 JSON UTF-8 ≤ `65536 B`，超限经通用 `ArtifactRef`（`content | details | message_payload | queue_payload | ui_prompt | image_payload`，64 字符小写十六进制 `sha256` + `truncated`）外置。
5. **操作关联、`outcome_unknown` 失联裁决与四态生命周期**：副作用命令携带 `operationId` + `clientRequestId`；控制面派发前落盘 `dispatched` 意图，Worker 断连后由控制面裁定未决副作用为 `outcome_unknown`（强制 `autoRetryForbidden: true` 与目标说明），迟到回执不静默覆盖；Worker 主状态保持 `cold | starting | hot | draining`，配合 10 项完整钉住原因与独立 `exitConfirmed` / `isolationState: "normal" | "readonly_quarantined"`（未确认退出与释锁禁回 `cold`）。
   - 默认只拦截同会话、同 `operationId` 的未知副作用重派，不阻塞其他会话、新提示或中止。人工对账必须匹配该会话的未知记录；采纳迟到回执还须匹配原操作和租约纪元。终态只取可信的 `lateReceipt.status`，不得从客户端 `receiptSummary` 推断。
6. **控制面 ↔ 界面判别联合协议**：`UiCommandEnvelope { clientRequestId, sessionId, command: UiCommand }`、`UiEventEnvelope { eventCursor, sessionId, emittedAt, payload: UiProjectedEvent }`、`UiErrorEnvelope` 与 `UiReconnectSnapshot`，全面禁止 `payload: unknown`。
   - M0 界面命令仅含发送、插话、追问、中止、交互响应、镜像同步和人工对账。`deliver_scheduled_prompt` 仅控制面可发；`fork`、`rewind`、`switch_branch` 留到 M3 定义并验收。
   - Loopback 入口和 Worker 下行帧均须核对审批原请求、租约和消费记录，包括单次批准。没有查询结果不能按空集合处理，缺失或取消一律拒绝。实际请求的原子消费由运行时负责。

### 3.3 独立 GUI 会话根规范化分桶与导入边界

1. 规范化分桶纯函数接收已规范化 `canonicalCwd`/`canonicalHomeDir`/`canonicalTempDir` 与**必填** `guiSessionsRoot` / `defaultTuiSessionsRoot`，逐字节对齐 `session-paths.ts:96–175` 9 组 Windows/POSIX 黄金向量，并拒绝双根重合/包含或 `..` 路径穿越（真实 FS `realpath`/junction 守卫在 `S1-M1` 写入前叠加执行）。
2. 会话元数据记录 `canonicalCwd`、`encodedDirName`、`modelId` 与来源 `gui_native | imported_from_tui | forked_from_gui`。导入与历史分叉默认 `inheritedSchedulesPolicy = "disabled_until_reconfirmed"`，只有用户重新确认并持久化有效的 `schedulesReconfirmedAt` 才能激活继承任务。导入边界节点及之前无桌面快照，禁止还原文件（`pre_import_no_snapshot`）。

### 3.4 受管运行时与写入裁决

- `last-changelog-version` 和配置内 `lastChangelogVersion` 只用作版本上限检查，19.6.1 及此前合法标记可通过，不能代替数据库模式检查。新会话从默认预设解析有效角色；未指定的角色继承基础配置，`null` 取消，项目预设只路由不授权。当前分支未记录预设才跟随默认，显式清除不重新采用默认；预设编辑不写回共享配置。恢复不以其他模型或路由代替原身份。
- 配置、认证数据库或模型格式不兼容时，在导入 SDK 前拒绝启动，不允许自动迁移。GUI 会话使用独立物理根；恢复必须匹配原会话、项目和模型路由，无法证明时不另建会话。原生工具限 `read`、`grep`、`glob`、`ask`，受管写删及子任务见 §3.6。审批限定当前活请求的一次答复，拒绝、取消或断线不能升级权限。
- 只有控制面能授予写租约。应用锁、会话锁与写者存活证明分离；锁后端失效、旧进程未确认退出时不可写。默认最多 3 个活动槽，含启动中和遗留进程；按可用物理内存及 Windows 提交余量同时准入。只保留一个安全空闲热槽，30 秒回收。冷历史、轮次差异和单纯等待定时均不要求驻留 Worker。
- 副作用先记意图再发命令。重复请求不重复执行；断联时在途操作记 `outcome_unknown`，后到证据不覆盖裁决，须可信宿主核对。事件断档或重启时客户端重新取得完整快照，按水位续接。工具结果的 `content`、`details` 同时纳入 4 KiB 整帧上限，禁止以内层字段大小代替最终 JSON 字节数。
- 原生定时定义仅由 Worker 添加或取消。控制面按会话、定时 ID 与投递代次唯一记账；忙则等待，每条单独投递。成功且账本落地才清理定义，崩溃不重投、不连带丢弃后续到期项。导入或分叉继承的定义须显式重新确认，不能和原会话同时触发。

### 3.5 主工作台、会话与人工干预

1. **窗口与目录**：Windows x64 从源码启动。关窗留托盘，彻底退出停止控制面和写者。窗口、控制面异常退出后分别恢复，不自动重新提交。项目只取已授权目录与已验证工作树。新建登记只用于当次发送；同物理目录有执行中或启动中的会话必须提示，冲突集合变化重新确认。插话、追问只加入活跃用户回合，不可借空闲队列启动新轮；加入失败保留草稿。
2. **呈现**：简体中文，深色粒子弧浪与浅色静光晕、π 欢迎页、置顶与项目会话、单主舞台、概览和可收折详情。编辑器支持输入法选词、命令菜单、发送模式、打断及上下文和费用明细。36 类会话事件和 13 类消息增量进入虚拟时间线；区分暂停原因、后备选择与后备成功，已实时采纳的插话不可取消。
3. **恢复**：按会话隔离草稿、展开状态与待处理请求。快照从同一水位恢复待答、未知、队列和暂停，缺口重新取快照，不等待新事件才展示。冷历史限页，同消息续片按身份拼接，失效游标从首页重读。正文与详情独立查看完整工件，按会话、通道、长度和摘要验证。
4. **人工交互**：八类阻塞卡固定在编辑器上方，另支持八类信号和两类同步镜像。搜索通过选择和输入卡翻页、筛选或取消；超长候选以短标签提交，描述展示完整原文，结果仍对应原候选。问答超时采用推荐项，表单超时返回当前值，拒绝与取消分开。主动撤销和租约更换使旧卡失效；审批只允许本次、拒绝或取消，超时不批准。含密码控件的普通表单整表拒绝，独立密文输入不进入草稿或历史。后台通知不抢焦点，点击只定位。
5. **人工核对**：界面只能请求宿主打开原生核对窗口。用户可保留未知，只有经同会话、同操作匹配的服务端回执才可采纳。禁止由渲染端填终态、凭据或重发悬挂操作。

### 3.6 已投递轮次与文件证据

- `workspace_write` 在既有目录中新建或完整覆盖普通文件，`workspace_delete` 删除普通文件，`workspace_task` 仅允许同工作区、同模型的单层受限委托。子任务不是用户，不能自行引入密钥授权。写删路径、正文和委托提示严禁携带已展开的秘密。即使配置允许自动审批，写删仍须先向用户展示真实范围并逐次批准。
- 轮次以真正投递且唯一可定位的原生用户消息为界，而非 `turn_start`。只入队未落节点不改归属；已采纳但归属不明的写入拒绝。子任务保留派发时的模型、路由、本轮已解析的有效思考等级、用户轮次、父调用与独立作者，不顶替或注销父会话。原生拒绝、审批期间撤权、基线变化、证据受损或权限不可核验时不写。
- 单份镜像至多 16 MiB。每笔写入单独记录 `writeId`、会话、轮次、用户定位、调用、作者、相对路径、前后像和完成证据。新增的前像、删除的后像明确记为缺失。只有控制面已持久化操作意图并许可，才可变更。落笔后无法确认则记文件操作未知，不能用提示或队列回执代替。
- 只归并同会话、同轮、同路径且证据连续的已确认改动；外写、断链、未决和凭据不全不得冒充真实净改动。冷读不补写工作区，不把文件前后像采集等同于已开放撤回。

## 4. 待续里程碑基线索引

- **全周期路线图**：[docs/roadmap.md](../../roadmap.md)（下一步：`S1-M2.5` 指令中心、上下文、账户额度与基础会话控制）
- **指令范围与交互**：[OMP 内置指令与桌面交互决策表](./omp-command-parity.md)（目标范围与验收归属，不代表已实现）
- **S1 业务边界与 Q1–Q5 原型定稿**：[docs/s1-workbench-boundaries.md](../../s1-workbench-boundaries.md)
- **SDK 接点与原始调研**：[docs/research/v19.6.0-sdk-parity-and-scope.md](../../research/v19.6.0-sdk-parity-and-scope.md)
- **领域共同语言**：[docs/CONTEXT.md](../../CONTEXT.md)

## 5. 修订记录

| 日期 | 变更来源 | 说明 |
|---|---|---|
| 2026-12-13 | 仓库初始化（`dev`） | 建立 `omp-bot` 初始规格基线，确认项目定位为 TypeScript 桌面端应用 |
| 2026-12-14 | S1 原型定稿 & 路线图建立 | 索引已锁定的 S1 业务边界、Q1–Q5 原型定稿与路线图 |
| 2026-12-14 | `S1-M0` 验收归档（`2026-12-14-s1-m0-workspace-scaffold`） | 合入五包边界、AST 静态守卫、`v19.6.0` 36+13+8 三端契约、分级整帧预算、操作裁决、四态机与规范化分桶守卫已实现规格 |
| 2026-12-14 | `S1-M1` 验收归档 | 受管会话、单写者、回环重连、定时投递与资源准入 |
| 2026-12-15 | `S1-M2` 验收归档 | 桌面会话、锁定交互、故障恢复与轮次文件证据，见[验收记录](../changes/archives/2026-12-15-s1-m2-workbench/validation.md) |
| 2026-12-15 | 受管 SDK 19.6.1 | 预设选模、存储与搜索选择联验；用户例外放行，两个恢复风险见[裁决记录](../changes/issue-1-sdk-1961/tasks.md) |
