# 谁在控制 OMP

**源码审计 · 2026-12-26 · [改造方案](README.md) · [性能实测](results.md) · [验收清单](performance.md)**

> **冷启动定位** · [逐段归因与新构建对照](startup.md)。同一默认 Roam 插件下，OMP 同项目新 B 的首段由 1,850 降至 998 ms，原版 Pi 为 704 ms。独立新进程、按下发送后才启动 OMP。现有调度重启续问由 2,967 降至 684 ms。工作区保持原实现。

当前桌面端的调度、跨进程协议、冷热回收、显示投影均由本项目实现。模型请求和工具执行来自只读上游 OMP SDK。Pi Roam 的影响主要体现在按会话组织操作、宿主赋予事件代次、区分列表和会话运行态等设计上。依赖、进程模型、持久化和失败恢复都与原版有差异。

> **版本说明** · 下文源码审计固定在发布后的 `99807607`，实际运行的是 npm 1.12.0，对应官方发布标签 `145f6b3a`。插件文件核验及原版问答对照见[补充报告第 5 节](stock-comparison.md)。

## 1. 复核基线

| 对象 | 本次锁定 | 检查方式 |
| --- | --- | --- |
| omp-bot | `dev4.0@0bfb5e131d6f801dc0d54f1d9bb433663134a6cf` | 开工 fetch 后相对 `origin/dev4.0` 领先 7、落后 0。隔离导出该提交，排除用户本地主题修改、`.env.local` 和便携包数据。 |
| OMP SDK | [19.8.14 · 3766207](https://github.com/can1357/oh-my-pi/tree/3766207235cff9469925705895436938820722e6) | 子模块 HEAD 与仓库锁定一致，工作树干净。 |
| 目标执行层 | 本项目锁定的 OMP 源码和同代原生模块 | 单会话 Bun 宿主直接使用 `createAgentSession`，保留 SDK 完整访问权。 |
| 现有便携包 | `dist/catboy-dev4.0-wave1-win32-x64` | 以实际 `bun/bun.exe`、`runtime/omp-worker/cli.js`、`runtime/native/*.node` 为被测物，数据目录独立。 |
| Pi Roam | [earendil-works/pi · 99807607b652a36197568751315ed14405b5c9d4](https://github.com/earendil-works/pi/tree/99807607b652a36197568751315ed14405b5c9d4/apps/roam) | `apps/roam` 包版本 1.12.0。以下官方源码链接固定到这次审计的提交，便于后续跟踪上游变化。 |

[本仓决策记录](../../decisions.md)明确选择“吸收 Pi Roam 的会话中心调度思想”。核对 [Cargo 工作区](../../../Cargo.toml)、[Bun 工作区](../../../package.json)、[Worker 依赖](../../../runtime/omp-worker/package.json)及实际启动命令，未见运行时加载 `@earendil-works/pi-roam`、`@earendil-works/chord` 或 `@earendil-works/pi-durable`。本结论针对当前运行链路，无法据此判断作者曾借鉴过多少行代码。

## 2. 点一次发送，实际发生了什么

```mermaid
sequenceDiagram
    participant U as Rune 输入框
    participant S as Rust SupervisorActor
    participant W as Bun Worker
    participant O as OMP AgentSession
    participant M as 模型端点
    participant D as MTP 与 LiveStateCache
    U->>S: SendPrompt 全新会话为 FullRepo
    Note over U: 本地清空草稿，进入等待状态
    S->>D: 会话元数据、最近会话、活动状态
    opt 当前会话没有热实例
        opt 同仓复用且旧会话可驱逐
            S->>W: evict_cold 旧会话
            W->>O: dispose
            W-->>S: 回收结果
        end
        S->>W: 必要时启动 Bun，再 open_session
        W->>O: 设置、鉴权、模型目录、createAgentSession
        W-->>S: 热实例与 sessionFile
    end
    S->>W: send_prompt
    W->>O: session.prompt
    O->>M: HTTP 请求
    M-->>O: SSE
    loop 每次文本或思考更新
        O-->>W: message_update
        W-->>S: live_delta 携带当前段累计正文
        S->>D: 更新内存尾部
        S-->>U: SessionViewChanged
        U->>D: 按帧合并后读取列表和活动会话
    end
    O-->>W: message_end 等
    W-->>S: entry_committed 与 turn_completed
    S->>D: 按真实 entryId 写入投影
```

- **启动**。`main.rs` 从可执行文件目录或工作目录定位自带 Worker。`WorkerClient::spawn` 实际运行 `bun --no-env-file <cli.js 或 cli.ts> --stdio`，没有在这条路径上启动独立 `omp.exe`。[启动路径](../../../crates/app/src/main.rs#L14) · [启动命令](../../../crates/supervisor/src/worker_client.rs#L205) · [解析优先级](../../../crates/supervisor/src/worker_client.rs#L419)
- **首问**。欢迎页的鉴权探针与对话 Worker 分开。新建会话硬选 `FullRepo`。发送先入队，冷会话执行 `Hydrate → SendPrompt`，同仓复用时可能先等其他会话回收。界面出现用户消息仅证明本地已受理。[探针](../../../crates/app/src/shell.rs#L192) · [发送](../../../crates/app/src/shell/notifications.rs#L330) · [排队](../../../crates/supervisor/src/session_actor.rs#L309) · [调度](../../../crates/supervisor/src/actor.rs#L223)
- **SDK 初始化**。工作进程自行构造隔离设置、鉴权库、模型目录、SessionManager、作用域与扩展 UI。Batch 路径设置 `spawns: ""`、关闭扩展发现和上下文文件，能力不同。Full 模式在此处也显式关闭 SDK 自带 LSP，MCP 默认关。[构造选项](../../../runtime/omp-worker/src/worker.ts#L92) · [生命周期](../../../runtime/omp-compat/src/lifecycle.ts) · [发起提问](../../../runtime/omp-worker/src/worker.ts#L292)
- **登录与模型目录**。当前 [probeAuthFile](../../../runtime/omp-worker/src/auth_bridge.ts#L131) 查询本地模型和可用授权。实际打开会话时仍可能在 [SDK 初始化回退](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/sdk.ts#L4282)中等待 [ModelRegistry.refresh](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/config/model-registry.ts#L1298)。[实测 3.4](results.md)已将空配置中额外的约 10 秒定位到这一步。已配置用户若模型可用，不应默认归因于同一现象。
- **流式**。`text_delta` 和 `thinking_delta` 读取 `partial.content[index]` 的累计内容。超出阈值走 Blob 分块。Rust 收到后更新尾部，Rune 每次排空通知会合并同帧事件，但任意会话变更仍把列表置脏，活动会话还会再取最多 50 条并重建投影。只把协议字段命名为 `delta` 无法减少复制量。[Worker 发包](../../../runtime/omp-worker/src/turn_stream.ts#L368) · [读视图](../../../crates/supervisor/src/read_view.rs#L247) · [通知合并](../../../crates/app/src/shell/notifications.rs#L241) · [投影重建](../../../crates/app/src/shell/notifications.rs#L18)
- **提交**。Worker 在提交时取整个 `getBranch()`，通过已发 ID 集合滤重。进程内去重和持久化完成是两回事。命令与投影写入有忽略返回值的分支，异步超时日志只能在收到对应响应时产生。应补“命令已发但无响应”和“日志已提交但投影失败”的故障注入。[提交扫描](../../../runtime/omp-worker/src/turn_stream.ts#L321) · [异步等待](../../../crates/supervisor/src/worker_client.rs#L295) · [写入](../../../crates/supervisor/src/actor.rs#L336)

## 3. 逐项对照原版

| 领域 | Pi Roam 的实现 | 本仓现状 | 迁移判断 |
| --- | --- | --- | --- |
| 运行拓扑 | [本机 Server 与 Session Worker](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/README.md#L148)，Node 进程间用 Chord，页面作为客户端 | Rune 进程内 Rust Supervisor，外接 Bun stdio | 角色类似，通信实现独立 |
| 生命周期 | [LocalRunner](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/runner/local-runner.ts#L45) 每会话串行处理启停，旧进程退出结算后才允许继任者启动 | [WorkerPoolManager](../../../crates/supervisor/src/pool.rs#L128) 以仓或批次复用，繁忙时弹性扩容 | 首要差异。应消除同仓空闲会话互相驱逐及共享全局状态 |
| 启动条件 | [SessionAccess 与 AgentConversation](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/docs/sessions.md#L174) 分开。服务端查权限、列表与搜索可不启动 Worker。持有 Worker 上的对象可触发启动 | [侧栏](../../../crates/app/src/shell.rs#L206) 在当前线程读 MTP，发送才唤起运行态 | 保留本仓切换零唤醒要求。不能把原版“只看列表”外推到“读所有历史对象” |
| 共享视图 | [Followed](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/sessions/agent-conversation.ts#L46) 每个 conversation 一次跟随，读者共享。历史可分页，图片按引用获取 | 每个前端按失效通知自行读取列表及完整尾部 | 按会话维护一份有版本的视图，扇出变更，缺口才取快照 |
| 提交与排队 | [submit / withdraw / abort](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/sessions/agent-conversation.ts#L125) 区分发送者、请求 ID、忙时策略、撤回归属 | 前端流式中阻止再次发送，Rust 队列和 TS Worker 各有有限内存去重机制 | 统一操作记录与归属，重启后未知结果显式处理 |
| 权限与围栏 | [服务端准入](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/src/server.ts#L1284) 与 [报告围栏](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/docs/sessions.md#L229) 取可信调用上下文的身份和代次 | [宿主注入](../../../crates/supervisor/src/worker_client.rs#L178) `worker_id / incarnation / seq`，另有 SwitchGate 和审批 | 这里已经有实质借鉴。新协议应保留会话映射、可信来源和窗口可见性校验 |
| 空闲 | [Worker](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/runner/worker.ts#L15) 以引用、调用、作业、延迟释放和 busy 计数判断，默认 [5 分钟](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/src/server.ts#L318) | [180 秒会话、60 秒空 Worker、20 秒探针](../../../crates/supervisor/src/read_view.rs#L26)，另有同仓提前驱逐 | 复用忙碌判据，时间与内存预算须按 OMP 实测确定 |
| 故障恢复 | [Runner](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/runner/README.md) 区分退出、失联、崩溃和版本异常，退避按会话，后台任务按 pending 扫描 | [Actor](../../../crates/supervisor/src/actor.rs#L426) 在全局记录 60 秒内崩溃，达到两次可阻塞其他会话后续水合 | 将异常收敛到当前会话，后台扫描只恢复已明确可重入的工作 |
| 模型和工具 | [pi.harness](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/harness/worker.ts#L15) 接 [Pi Durable](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/packages/durable/README.md)，执行和恢复均依赖自身存储 | OMP SDK 执行，JSONL 保存，MTP 投影 | 必须适配。使用 OMP 日志时，要单独定义未完成工具、事务和断线恢复语义 |

## 4. 需要防止带到新版的问题

| 优先级 | 可核实事实 | 尚未证明的部分与验法 |
| --- | --- | --- |
| 高 | [旧会话回收](../../../crates/supervisor/src/actor.rs#L294) 可挡住新会话水合。回收成功分支调用 `pump_all_sessions`，失败分支仅结束旧操作。[处理结果](../../../crates/supervisor/src/actor.rs#L390) | 不能据此断定所有卡死都由它引起。注入 busy 拒绝和失联，要求等候方在预算内改派或明确失败。 |
| 高 | 冷读遇到外部变化会同步 [读取整个未同步尾部](../../../crates/supervisor/src/jsonl_sync.rs#L25)，再发 [同步提示](../../../crates/supervisor/src/read_view.rs#L283)，[Actor](../../../crates/supervisor/src/actor.rs#L208) 可随后 [写入数据库](../../../crates/supervisor/src/jsonl_sync.rs#L103)。 | `ReadView` 自身使用只读连接，但“切换因果链 0 写”须另测。新设计把索引更新移到独立文件订阅，覆盖截断、替换、半行与超大追加。 |
| 高 | [审批存储](../../../crates/supervisor/src/approval.rs#L120) 支持传入当前窗口 gate，实际 [Actor 调用](../../../crates/supervisor/src/actor.rs#L158) 传 `None`。UI 仍有本地守卫。 | 不能用这段代码推断已有越权。迁移时让可信窗口注册表提供 gate，验证旧卡、跨窗、切回 499/500 ms、崩溃和过期。 |
| 高 | [每次超限正文均生成新 ID](../../../runtime/omp-worker/src/turn_stream.ts#L192)。[BlobStore](../../../crates/supervisor/src/mtp_codec.rs#L96) 把拼完的内容放入 `completed`，读取会复制。[MTP](../../../crates/supervisor/src/mtp.rs#L227) 又将其转为文字写入正文表。OMP 另有独立的 [50 万码元截断](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/session-persistence.ts#L16)。 | 合成会话 8 轮后，转冷仍能取到 32 个完整块组。重启后这些 ID 消失，MTP 和 JSONL 长度差异仍在。应验收释放、跨代隔离、截断提示与恢复内容。不能从该测试推断所有场景的内存增长都由此造成。 |
| 中 | [Worker 上报](../../../runtime/omp-worker/src/turn_stream.ts#L175) 来自本进程 RSS。[Actor](../../../crates/supervisor/src/actor.rs#L344) 更新一个值，[底栏](../../../crates/app/src/shell/status_bar.rs#L24) 取两个值的较大者。 | 多 Worker 的总私有内存无法从底栏读出。按 PID 树单独计量，尤其要计入探针和辅助进程。 |
| 中 | [SDK 选项](../../../runtime/omp-worker/src/worker.ts#L110) 与 [LSP 基准](../../../scripts/bench/workloads_cd.py) 测的路径不同。该基准在一个 Worker 中运行 LSP 桩。 | 它证明桩进程的上限和回收。跨多个独立 OMP 的真实 LSP 全局上限仍待核验。 |

**证据边界**。能从源码确定的是控制权和分支行为。延迟以[本机实测](results.md)为准。未提供的故障场景、真实提供商拥塞、物理屏幕掉帧、用户个人历史库状态均不作归因。

## 5. 执行层能保留哪些能力

[OMP SDK](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/sdk.ts#L2173) 是现版就有的资产。保留这层可以直接拿到会话对象、管理器、事件和扩展接口。下表按可检查的源码符号给出迁移落点。能取得方法，只能证明存在可调用入口。每个业务动作还需独立验证交互、落盘和异常。

| 现有或规划能力 | 真实上游入口 | 对迁移的含义 |
| --- | --- | --- |
| 同一份历史、分支、回退 | [SessionManager.create](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/session-manager.ts#L5622)、[open](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/session-manager.ts#L5843)、[getEntriesView](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/session-manager.ts#L5240)、[navigateTree](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L18907) | 以文件头 ID、entryId、parentId、活动叶和实际路径定位。允许多个只读视图，写者唯一。保留原文件和附件，避免引入第二种对话存储 |
| 发问、运行中插入与下一轮 | [prompt](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L11281)、[steer](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L12956)、[followUp](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L13022)、[abort](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L15380) | 命令必须区分正在生成时的调整、排队、普通提交、停止及停止前排队，不能把它们都转成追加一条用户文本 |
| 模型、上下文、统计与释放 | [setModel](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L16156)、[compact](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L10212)、[getContextUsage](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L19493)、[dispose](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L8834) | 保留模型状态、压缩边界、分支上下文、使用量和关闭顺序。释放后的旧对象不可再用，恢复时重建 |
| 工具、命令、扩展、交互 | [初始化](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/modes/runtime-init.ts#L58)、[事件订阅](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/agent-session.ts#L7746)、[本项目 UI 适配](../../../runtime/omp-worker/src/session_ui.ts#L42) | 当前 approve 有路由。select、confirm、input、askDialog、formDialog、editor、custom、setWidget 等仍返回空、拒绝或空操作。必须为 Rune 增加有类型的交互请求和返回，按功能核验。仅见 hasUI 为真不能判定扩展可用 |
| 租约和索引 | [LeaseBridge](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/lease-client.ts#L39)、[索引 Worker](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/coding-agent/src/session/transcript-index-client.ts#L119)、[入口规则](https://github.com/can1357/oh-my-pi/blob/3766207235cff9469925705895436938820722e6/packages/utils/src/worker-host.ts#L17) | 注册自分发入口后，内部线程再次进入该入口。首问和重启要测首次访问会话文件、首次写入以及选择器装载成本。保持握手和租约完整，不得以绕过锁来提速 |

**核对方法**。先在固定提交检查 import、启动参数、Worker 分配键、读写连接和回收分支，再分别运行当前链、纯官方 Worker、独立 SDK 与组合链，核对真实进程树、请求标记、文件与事件。官方文档以[架构说明](https://docs.earendil.com/pi/latest/roam)和[固定版 Runner](https://github.com/earendil-works/pi/blob/99807607b652a36197568751315ed14405b5c9d4/apps/roam/plugins/runner/README.md)为参考。上游会更新，本次可复现版本见第 1 节。
