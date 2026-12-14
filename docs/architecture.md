# omp-bot 技术架构与实现

[项目首页](../README.md) · [接入协议](#接入协议) · [一次提示的执行路径](#一次提示的执行路径) · [数据与写入权](#数据与写入权) · [故障与恢复](#故障与恢复) · [按问题定位源码](#按问题定位源码)

本文描述 **S1-M2 已交付的桌面工作台与双层运行时**。运行方式见 [README](../README.md#快速开始)，选型见 [ADR-001](./adr/0001-core-tech-stack.md)，实景与故障验收见 [M2 验收记录](./codespec/changes/archives/2026-12-15-s1-m2-workbench/validation.md)。

## 技术分层

[![技术分层图：本机宿主及客户端接入 Node 控制面，控制面管理账本和按需启动的 Bun Worker，Worker 独占会话写入](./assets/runtime-layers.svg)](./assets/runtime-layers.svg)

分层的关键是**谁决定执行、谁实际写入**。`omp-botd` 管理整个数据根的请求、资源和执行结果。一个活跃 Worker 只持有一个会话的写入授权。关闭 Worker 后，控制面仍能读历史、查已保存的轮次差异、等待提醒到期；这三件事都不需要恢复模型会话。

### 包边界与进程边界

| 代码位置 | 运行位置与职责 | 不由它负责 |
|---|---|---|
| [apps/desktop](../apps/desktop) · [apps/web](../apps/web) | Electron 45.7.0 窗口、托盘、原生核对、沙箱桥和 React 19 工作台 | 渲染层不能指定任意路径、构造核对结果或选择 Worker 入口 |
| [packages/daemon](../packages/daemon/src/control.ts) | Node 24；`ControlPlane` 管理会话登记、回环服务、进程、账本和时钟 | 不导入 OMP SDK，不改写原生会话历史 |
| [packages/worker](../packages/worker/src/worker-host.ts) | Bun 子进程；预检、创建或恢复 `AgentSession`、工具审批、原生落盘、事件投影 | 不决定何时唤醒，不擅自改判失联操作 |
| [packages/contracts](../packages/contracts/src/index.ts) | 各端直接引用的 TypeScript 类型与运行时校验函数，无宿主依赖 | 不是第四个进程；类型声明不能代替认证、锁或去重 |
| [runtime/bun-worker](../runtime/bun-worker) | 独立安装的 SDK 依赖树、`bun.lock` 和模块解析配置 | 不是第六个 pnpm 工作区包，也不是 Worker 源码目录 |

仓库内部依赖只从四个消费包指向 `@omp-bot/contracts`。图中的控制面与执行层之间是**进程通信**，不是跨包导入。根 [pnpm 工作区](../pnpm-workspace.yaml) 与 [Bun 清单](../runtime/bun-worker/package.json) 分别锁定依赖；`@oh-my-pi/*` 只在受管轨声明，只有 Worker 源码可导入。边界由 [TypeScript AST 守卫](../scripts/check-boundaries.mjs) 检查。

## 接入协议

### 桌面如何接入

`pnpm desktop` 构建并启动 Electron Main。窗口只加载本地页面，开启沙箱和上下文隔离。Main 校验来源窗口、顶层文档及请求类型，只将允许的操作送往 [UtilityProcess 内的桌面宿主](../packages/daemon/src/desktop/host.ts)。令牌留在控制面进程，普通命令经认证回环接口提交；事件来自同一发布点，不让网页直接连接守护进程。

[工作台连接](../apps/web/src/connection.ts)先订阅，再从同一水位的快照恢复待答、未知、暂停及队列，按会话去重并按帧更新。历史只读分页，正文过长时跨页拼接，锚点变化则回到首页重读。崩溃时重建渲染器；已就绪的控制面退出后，Main 确认旧进程退出再重建，旧确认失效。两条路径都不重放命令。关窗隐藏，托盘退出才等待完整停机。

### 可信宿主如何启动

[进程入口](../packages/daemon/src/main.ts)从 `OMP_BOT_BUN` 读取可执行文件绝对路径，取得主锁、恢复账本、监听 `127.0.0.1` 的随机端口，并为指定工作目录登记**新会话**。不传目录时使用当前工作目录。登记只写索引；首次需要执行时才创建原生 JSONL。

宿主通过 Node IPC 或私有标准流取得 `{ sessionId, origin, token }`。IPC 断开或标准输入结束会触发关闭。`pnpm daemon` 不是供人直接运行的聊天终端，握手内容不能写进普通日志。需要管理多个会话的宿主可直接使用 [`ControlPlane`](../packages/daemon/src/index.ts)：

- `register` 登记新会话；`registerCopy` 接收已完成复制的文件并标记继承边界，不负责复制本身。
- `history` 和 `turnDiffs` 读取已有数据；后者不运行 Git，也不采集新的文件前镜像。
- `schedule` 增删一次性提醒，`reconfirm` 显式启用继承定义；不通过普通聊天命令开放这些能力。
- `listen()` 返回本次监听句柄。退出时先关闭监听，再 `await plane.close()`，让写者退役、账本关闭，最后释放主锁。

### 已认证客户端能做什么

所有业务请求都核对 `Host`、允许列表中的精确 `Origin` 和 `Authorization: Bearer …`。令牌不能放在 URL 中。SSE 也需要认证头，因此客户端应使用可设置请求头的流式 HTTP 实现。具体路由见 [loopback.ts](../packages/daemon/src/loopback.ts)，请求类型见 [ui-protocol.ts](../packages/contracts/src/ui-protocol.ts)。

| 方法与路径 | 输入 | 返回与约束 |
|---|---|---|
| `POST /commands` | JSON：`clientRequestId`、`sessionId`、`command` | `200 {"ok":true}` 表示命令已受理。普通提示的执行结果另看 `operation_ledger` 事件 |
| `GET /snapshot` | `sessionId` | NDJSON，每行一页；同一 `latestCursor` 下的隔离状态、待答请求、未知操作，不包含完整聊天历史 |
| `GET /events` | `sessionId`、`cursor` | SSE，重放该游标之后的事件并继续订阅；无法连续重放时返回 `409` |
| `GET /receipt` | `sessionId`、`operationId` | 同会话、仍待核对的迟到终态证据；没有匹配记录返回 `404`，不是通用操作查询 |

**回环协议不等于桌面桥接。** [Preload](../apps/desktop/src/preload/index.ts) 只暴露 `window.ompDesktop.request` 和 `subscribe`，支持授权目录、会话登记、只读查询、普通聊天、非特权答复及镜像同步。桌面 `review` 只请求宿主核对，Main 从原账本获取目标并显示原生对话框。`reconcile_outcome` 不向渲染器开放；采纳还须有同一操作的匹配回执。控制面私有的 `initialize`、`schedule_mutation` 和 `deliver_scheduled_prompt` 不能由回环客户端发起。

## 一次提示的执行路径

以下以已订阅事件的客户端首次发送 `send_prompt` 为例。热会话复用当前租约，跳过冷启动段。HTTP 响应和事件流是两条连接，不能假定响应先于第一条事件到达。

```mermaid
sequenceDiagram
    participant C as 本机客户端
    participant D as Node 控制面
    participant L as SQLite 账本
    participant W as Bun Worker
    C->>D: POST /commands · send_prompt
    D->>D: 校验来源、身份、请求编号与会话占用
    opt 冷会话
        D->>D: 检查资源、取得会话锁、启动进程
        D->>L: 登记写者 PID 和新租约
        D->>W: initialize
        W->>W: 预检配置、加载 SDK、打开会话
        W-->>D: ready
    end
    D->>L: 同一事务消费请求并写入 dispatched
    D->>W: session_command
    D-->>C: HTTP 200 · 已受理
    W-->>D: session_event / ui_request
    D-->>C: SSE · 增量事件或待答请求
    alt 收到有效终态
        W-->>D: operation_outcome
        D->>L: 提交终态
    else 在途副作用失联
        D->>L: 标为 outcome_unknown
    end
    D-->>C: SSE · operation_ledger
```

### 如何关联一次执行

| 标识 | 范围 | 解决的问题 |
|---|---|---|
| `clientRequestId` | 数据库内全局唯一，由客户端生成 | 同一提交不能被执行两次。重复提交会被拒绝，不是返回上次响应 |
| `operationId` | 一次由控制面登记的操作 | 将 `dispatched`、终态和迟到证据关联起来。并非每种 UI 消息都产生操作 |
| `sessionId`、`leaseEpoch`、`workerInstanceId` | 一次会话写授权 | 同一会话重启后旧进程的消息不能冒充新写者 |
| `direction`、`seq` | 租约内的两个独立方向，分别从 0 开始 | 拒绝管道上的重复帧或跳号；不是 UI 的重连游标 |
| `eventCursor` | 单个会话的客户端事件流 | 断线后从最后已处理事件继续，不用于判断 Worker 是否存活 |

[调度器](../packages/daemon/src/scheduler.ts)先决定本轮能否执行。[操作层](../packages/daemon/src/operations.ts)在真正派发时再次检查幂等键，[存储事务](../packages/daemon/src/store-operations.ts)校验活租约并提交意图，之后才能写入管道。终态为 `completed`、`failed` 或 `cancelled`；证据不足的在途副作用由控制面裁为 `outcome_unknown`。插话、追问可以表示 SDK 已接纳排队，不能据此推断整个模型回合已结束。

### Worker 如何打开会话

1. [启动参数](../packages/daemon/src/runtime-paths.ts)固定 `--smol`、`--no-install`、`--no-env-file`、Bun 和 TypeScript 配置路径。启动目录是会话工作目录，不是依赖树所在目录。
2. [配置预检](../packages/worker/src/preflight.ts)先检查版本与格式，再由 [SDK 环境初始化](../packages/worker/src/sdk-environment.ts)固定原生库位置，避免项目 `.env` 改写受管启动路径。预检失败不能让 SDK 先执行迁移。
3. [会话存储](../packages/worker/src/managed-storage.ts)绑定独立分桶，写入前核对物理路径和写者身份。[模型恢复](../packages/worker/src/sdk-session-options.ts)核对原模型与上游路由，恢复失败不静默切换模型或创建同名替代会话。
4. [工具策略](../packages/worker/src/sdk-tool-policy.ts)允许本地 `read`、`grep`、`glob`、`ask` 和[受管写删及委托](../packages/worker/src/sdk-workspace-tools.ts)，不接受远程 URI 或 UNC 路径。需要审批时，[待答表](../packages/daemon/src/pending-ui.ts)核验活租约及请求；一个客户端答复后，其他订阅者也会收到 `ui_cancel`。独立进程和工具白名单不等于操作系统沙箱。

## 数据与写入权

默认应用根为 `~/.omp-bot`，可用 `OMP_BOT_DATA_DIR` 指定；个人 OMP 根为 `~/.omp/agent`，可用 `PI_CODING_AGENT_DIR` 指定。两者不能重合或互相包含，物理路径检查也覆盖连接点。下表路径相对于应用根。

| 路径 | 谁写入 | 用途 |
|---|---|---|
| `sessions/<分桶>/*.jsonl` | 持有有效租约的 Worker | 原生会话历史、模型变化和定时定义。控制面只读扫描 |
| `omp-bot.sqlite` | 控制面 | `node:sqlite` + Drizzle，WAL 模式；保存索引、操作、投递、回执和轮次差异 |
| `locks/` | 控制面 | 独立回滚日志数据库上的排他事务；主实例和各会话分开加锁，不用业务库的 WAL 替代 |
| `artifacts/<sessionId>/` | Worker 写外置结果；控制面也可写超长提示 | 以通道和随机 ID 定位原文，通过字节数与 SHA-256 核验 |
| `artifacts/<sessionId>/turn-evidence/<writeId>/` | Worker | 逐笔意图、原始前后像和完成摘要；不作为普通界面工件分发 |
| `natives/` | 受管 SDK | 与 SDK 版本对应的原生库目录，不从工作项目选择 |

个人 OMP 根中的配置、认证、自定义会话路径登记和 `blobs/` 仍由 SDK 使用。隔离保证针对终端 `sessions/`，不是整个个人配置根只读。外部工具可以发现已登记路径，不要在写者运行时从外部移动或改写桌面会话。

### 哪份记录是依据

[业务库表结构](../packages/daemon/src/store-schema.ts)按用途划分。排查时先找对应事实，不要把一份会话正文同步写入两处。

- **会话位置与写者**：`runtime_sessions` 记录路径、来源、模型、游标及当前写者；`runtime_leases` 保存历次实例及双向序号。
- **是否执行过**：`runtime_requests` 负责去重，`runtime_operations` 保存意图与裁决，`runtime_late_receipts` 保存迟到证据。是否成功以账本为准，不以对话中出现了某段文字为准。
- **是否应唤醒**：`runtime_wakeups` 保存到期时间和指纹，正文来自 JSONL；`runtime_deliveries` 关联单次投递与操作。清理前崩溃时，已成功的投递记录仍然阻止重复发送。
- **已采集的文件变化**：`runtime_turn_diffs` 只索引可证明的净变化与补丁。原始字节以单次写入证据为准，不能从补丁、Git 或目录扫描推断作者。

### 文件改动什么时候算完成

[写执行器](../packages/worker/src/workspace-writes.ts)绑定已经投递并持久化的用户节点和真实调用。插话、追问入队不改变归属。子任务使用独立内存会话并继承发起轮次，不递归委托。写删路径、正文和委托说明若出现已展开的命名密钥，在生成受管审批前拒绝。

原生策略允许仍需本次人审。批准后按物理目标跨进程加锁，备妥镜像和意图；控制面独立登记 `file_write` 后签发本租约许可。Worker 再核实配置、租约、取消、基线和证据，用本地 NTFS 事务和持有的句柄变更、核验并封存。每份镜像最多 16 MiB。无法证明落笔结果则断联记未知；即使提示已结束或追问已入队也不能据此补记写入成功。同轮外部插写造成的断链不合并。

### 大结果怎样跨进程传输

[投影器](../packages/worker/src/projection-tools.ts)分别处理工具的 `content` 与 `details`，原始载荷达到 256 KiB 时外置；低于这个阈值也要核对最终帧。比如一侧已外置，另一侧还剩 40,037 字节，就不能把剩余正文直接塞进事件。

[工件引用](../packages/worker/src/artifact-store.ts)携带通道、标识、字节数、摘要和受限预览，不传任意文件路径。[预算校验](../packages/contracts/src/artifacts.ts)计算最终 JSON 信封的 UTF-8 字节数，包括转义、租约头或 UI 外层字段。带工件的工具更新和结束帧上限为 **4 KiB**，常规帧上限为 **64 KiB**。投影或写工件失败时 Worker 停止派发，不能继续回报成功。

## 故障与恢复

### 写者退出与资源回收

正常路径为 `cold → starting → hot → draining → cold`。`hot` 表示可服务，不代表正在执行。流式输出、排队输入、等待审批等状态会阻止空闲回收。**管道断开不是进程退出证明**；只读隔离也不是可重新授权的冷态。

- [准入](../packages/daemon/src/worker-admission.ts)：默认最多 3 个槽，启动中和未确认退出的写者也计入。每个新增和正在启动的进程预留 512 MiB 可用物理内存，Windows 还需 1,280 MiB 可用提交额度。采样失败不新增进程。这些是准入门槛，不是单进程实测占用。
- [回收](../packages/daemon/src/supervisor.ts)：最多保留一个安全空闲的热会话，空闲 30 秒后回收。只为未来提醒保活没有必要，完成定时定义操作后可直接释放。
- [失联](../packages/daemon/src/worker-process.ts)：热进程连续 15 秒没有有效应答时停止派发。控制面异常退出后，Worker 通过管道和心跳自行停止；继任控制面必须等到[确认原 PID 退出](../packages/daemon/src/writer-lock.ts)再重扫并授予新租约。权限不足或 PID 仍存在时维持隔离，不能靠删除锁文件强行恢复。

### 一条定时提醒只自动投递一次

Worker 用原生 `scheduledPrompts.add` / `cancel` 保存定义，不启动 `scheduledPrompts.start()`。控制面独占到期触发权，在[唤醒索引](../packages/daemon/src/store-schedules.ts)找到候选后，按会话串行复核最新定义、租约及到期时间。插话先占用会话时，提醒等待且不落投递意图；提醒先占用时，冲突的插话或追问返回暂忙，中止仍可提交。

每条提醒分别提交 `(sessionId, nativeId, deliveryEpoch)` 与操作意图，然后发送 `deliver_scheduled_prompt`。[SDK 适配器](../packages/worker/src/sdk-adapter.ts)要求原生接纳、对应回合正常结束及落盘，只有入队不算投递成功。控制面提交成功后才请求清理定义。导入和分叉副本默认不激活继承提醒。

例如 A、B、C 同时到期，A 已完成，B 发出后进程崩溃：A 不重发，B 保留为未知并等待核对，尚无意图的 C 可以继续。这里保证的是**不自动重投已派发的提醒**，不是保证每条提醒都成功送达。

### 客户端重连与人工对账

1. 正常断线，用最后处理完的 `eventCursor` 订阅 `/events`。[事件窗口](../packages/daemon/src/event-feed.ts)每会话最多保留 256 条、总计不超过 1 MiB，先触及任一上限即淘汰旧事件。
2. 游标过旧、超前或重启后收到 `409`，重新获取 `/snapshot`。读完[全部 NDJSON 页](../packages/daemon/src/snapshot-pages.ts)，合并 `pendingUiRequests` 和 `pendingOutcomeUnknown`，从统一的 `latestCursor` 续接；需要历史正文时由宿主另读 `history()`。
3. 对未知操作查询 `/receipt`。匹配的迟到回执只作证据，不能自动覆盖 `outcome_unknown`。人工决定保留未知或采纳证据；没有证据不能声称成功，也不要换一个请求 ID 盲目再发。

## 按问题定位源码

| 现象 | 优先检查 | 可复现的测试 |
|---|---|---|
| Worker 启动时拒绝共享配置 | [预检格式](../packages/worker/src/preflight-format.ts)、[认证数据库](../packages/worker/src/preflight-sqlite.ts) | [配置拒绝矩阵](../packages/worker/src/__tests__/preflight.test.ts) |
| 换工作目录后无法恢复，或外部会话目录受影响 | [物理路径检查](../packages/worker/src/managed-storage-paths.ts)、[写入保护](../packages/worker/src/managed-storage-fence.ts) | [独立会话存储](../packages/worker/src/__tests__/managed-storage.test.ts) |
| 订阅断档、审批已过期 | [回环校验](../packages/daemon/src/loopback-http.ts)、[待答管理](../packages/daemon/src/pending-ui.ts) | [重连与分页](../packages/daemon/src/__tests__/loopback-reconnect.test.ts)、[回环权限](../packages/daemon/src/__tests__/loopback.test.ts) |
| 强杀后会话只读、定时执行中断 | [控制面恢复](../packages/daemon/src/control.ts)、[操作事务](../packages/daemon/src/store-operations.ts) | [真实多进程测试](../packages/daemon/src/__tests__/control.test.ts)、[账本与定时](../packages/daemon/src/__tests__/store.test.ts) |
| 工具大结果丢失或帧超限 | [投影预算](../packages/worker/src/projection-budget.ts)、[消息投影](../packages/worker/src/projection-messages.ts) | [大载荷与回读](../packages/worker/src/__tests__/projection.test.ts) |

运行方法见 [README 快速开始](../README.md#快速开始)。[M1 验收记录](./codespec/changes/archives/2026-12-14-s1-m1-managed-runtime/validation.md)包含进程故障场景、SDK 版本差集、内存样本及启动方式选择依据。测试使用真实进程和 SDK，但模型流为离线测试输入，不能据此判断外部供应商是否可用。
