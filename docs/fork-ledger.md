# OMP Fork 与上游只读锁定台账

4.0 架构确立 **`vendor/oh-my-pi` 纯只读零修改原则**：`vendor/oh-my-pi` 直接作为只读 Git Submodule 跟踪官方上游，禁止对其源码做任何本地修改、提交或补丁。全部桌面兼容性垫片、多会话冲突隔离与双模调度逻辑均外置于 `runtime/omp-compat/` 与 `runtime/omp-worker/`。

## 1. 当前子模块锁定状态

| 项目 | 锁定值 |
| --- | --- |
| Submodule 路径 | `vendor/oh-my-pi` |
| 上游远端（`.gitmodules`） | `https://github.com/can1357/oh-my-pi.git`（`branch = main`） |
| 对齐基准与锁定提交 | `3766207235cff9469925705895436938820722e6`（`refs/remotes/upstream/main`，`@oh-my-pi/pi-coding-agent` `19.8.14` + Merge PR `#24243`） |
| 上游源码改动文件数 | **`0`**（严格只读） |
| 本地超前上游提交数 | **`0`**（`git -C vendor/oh-my-pi rev-list --count upstream/main..HEAD == 0`） |
| 仓库内 `.patch` 文件数 | **`0`**（门禁自动禁止任何 `*.patch` 文件） |
| 原生模块产物 | 由 `bun --cwd=vendor/oh-my-pi run build:native` 直接从锁定基线编译 `pi_natives.win32-x64.node`（gitignored），通过 `PI_NATIVES_DIR` 注入运行 |

## 2. 零改动外部兼容架构（`runtime/omp-compat/` + `runtime/omp-worker/`）

为在不修改 `vendor/oh-my-pi` 一行代码的前提下支撑 **3–5 个并行仓库** 与 **单仓 10+ 并行 Worktree**，`runtime/omp-compat/` 与 `runtime/omp-worker/` 通过上游公开导出 API 完成以下外置适配：

| 适配领域 | 上游公开入口 | 4.0 外置实现位置 | 解决的问题 |
| --- | --- | --- | --- |
| `AgentLifecycle` 作用域隔离 | `AgentLifecycleManager.installGlobal(...)` | `runtime/omp-compat/src/lifecycle.ts`、`scope.ts` | 阻断 `sdk.ts` 在单会话 `dispose()` 时全局 teardown 同进程内其他 Worktree 会话 |
| `AgentRegistry` 与 `agentId` 去重 | `AgentRegistry.installGlobal(...)`、`options.agentId` | `runtime/omp-compat/src/scope.ts`、`runtime/omp-worker/src/worker.ts` | 为每会话分配 `root:<sessionId>` 并按会话作用域隔离注册表，避免 10+ 会话碰撞 `"Main"` |
| 进程全局状态与标题客户端保护 | `CreateAgentSessionOptions.bindProcessState: false`、`Settings.loadIsolated` + `cloneForCwd` | `runtime/omp-worker/src/worker.ts` | `BatchWorktree` 模式跳过全局效果绑定并防止 `dispose()` 误关 `shutdownTinyTitleClient()`，每会话独立克隆设置 |
| `MCPManager` 与 `LocalProtocol` 隔离 | `MCPManager.installGlobal(...)`、不传 `localProtocolOptions` | `runtime/omp-compat/src/scope.ts`、`runtime/omp-worker/src/worker.ts` | 通过 `AsyncLocalStorage` 作用域路由 `MCPManager`，并让 `sdk.ts` 为每会话自建私有 `LocalProtocolOptions` |
| 按会话暂停与审批路由 | `runtime/omp-worker` 队列门控、`cfg://` 与 `autoQa` 宿主注册路由 | `runtime/omp-worker/src/worker.ts`、`runtime/omp-compat/src/scope.ts` | 绕过进程全局暂停门互相冻结问题，并将审批统一路由至 `crates/supervisor` `ApprovalArbiter` |
| `EditStore` 不可逆关闭与冷热回收 | `session.dispose()`、`createAgentSession(...)`、`Bun.gc(true)`（防抖） | `runtime/omp-compat/src/lifecycle.ts` | `Hot -> Cold-MTP` 全量 `dispose()` 释放内存；`Cold-MTP -> Hot` 始终新建 `AgentSession`（绝不复用已关闭的 `EditStore`） |
| 全局 LSP 并发上限（2–3） | 上游 `__omp_worker_daemon` `lsp` 模块 | `runtime/omp-compat/src/lsp-cap.ts`、`crates/supervisor/src/pool.rs` | 在上游 5 分钟 linger 之上强加机器级 `2–3` 并发 LRU 租约淘汰 |
| 租约探测与 Worktree 清理 | `probeSessionLeases`（异步）、`removeSessionWorktree` | `runtime/omp-compat/src/storage-leases.ts`、`runtime/omp-worker/src/worker.ts` | 租约探测完全异步不阻塞 UI 线程，退出时零残留清理临时 Worktree |
| 打包宿主契约（`omp-engine.exe` / `cli.js`） | `declareWorkerHostEntry`、`installWorkerInbox`、`isWorkerHostSelector`、`SESSION_LEASE_WORKER_ARG`、`TRANSCRIPT_INDEX_WORKER_ARG` | `runtime/omp-worker/src/cli.ts` | 两种构建共用同一入口，同步声明宿主身份、缓冲首条 `worker_threads` 消息并全量委派上游子选择器（含 `__omp_worker_daemon`）。编译包从 `PI_NATIVES_DIR/<version>` 加载原生库。 |
| 8 类 `RenderBlock` 投影 | 上游 30 内置 + 4 隐藏 + 4 特殊 + 5 Vibe + prelude + `mcp__*` | `runtime/omp-compat/src/render-projector.ts` | 无损投影至 `crates/protocol` 定义的 8 类稳定 `RenderBlockCategory` |

### M2 对话适配与升级复核

每个 `SessionActor` 持有自己的队列。`SendPromptCmd.request_id` 在排队、编辑、撤回和提前发送期间保持不变，重复正文不参与定位。Worker 接收操作后调用上游，无需修改 TUI 的文本队列。升级时对照以下入口和 [M2 行为规格](manual-acceptance/m2.md)复核。

| 范围 | Worker 适配位置 | 上游变化可能影响的行为 |
| --- | --- | --- |
| 补全和模型 | `completion.ts`、`conversation.ts` | 命令注册表与动态扩展、引用源的查询和插入文本、模型角色与 Frontier 指标。`setModelTemporary` 按轮选模，完成或失败后还原原有模型和思考设置 |
| 预测 | `predictions.ts` | 单词查询复用 `requestTextPrediction`，反馈按 `predict/protocol` 的单元键发送并等待应答，关闭前检查租约和私有守护进程。整句控制器仅在明确开启后请求，需要复核其对交互上下文、配置来源、展示与采纳回调的依赖 |
| 附件 | `attachments.ts` | `resolveLocalRoot`、`registerNamedSecret` 与图片输入能力。保护值交给原会话，密钥补全只返回名称 |
| 队列与大消息 | `worker.ts`、`projection.ts`、`turn_stream.ts` | `prompt`、`steer`、`retry` 的流式时序和重复请求处理，图片、文件提及与工具结果的消息结构。JSONL 只读投影识别 `blob:sha256:` 外置图片并保留实际投递字节 |
| 用量与上下文 | `statistics.ts` | 会话总量来自 `getSessionStatsWithoutAiu`，模型明细按回复汇总并区分缓存读写。服务商未报额度时显示缺失状态。`computeSessionContextBreakdownWithSavings` 提供分类、自动压缩预留、可用量和阈值 |
| 侧问 | `aside.ts`、`conversation.ts` | `cfgSteeringTarget` 提供生成中旁支回答的初始设置。`RpcBtwController` 的历史与取消、`sendCustomMessage` 的非触发写入、`forkFrom` 的分叉点和继承记录。按主题和答复版本核对幂等性 |

## 3. 历史 2.0 Fork 退役说明

- 在 2.0 历史阶段曾维护过独立 Fork 分支及 22 个上游接缝改动与局部打包目录。4.0 重建后，该套内嵌修改模式已**完全退役并清零**：
  - `dev4.0` 上不存在任何上游源码改动、`.patch` 文件或内嵌桌面源码目录。
  - 严禁向 `dev4.0` 或 `vendor/oh-my-pi` merge 或 cherry-pick 任何历史 Fork 分支或补丁。

## 4. 上游同步与门禁核对纪律

1. **`scripts/gate.py --fast` 自动校验**：若 `git -C vendor/oh-my-pi status --short` 非空、仓库中存在任意 `*.patch`、`vendor/oh-my-pi` `HEAD` 与本文件锁定提交 `3766207235cff9469925705895436938820722e6` 不符、或存在任何超前上游的本地提交，门禁立即阻断。
2. **未来升级上游提交前**：
   - 更新 `vendor/oh-my-pi` 至目标 `upstream/main` 提交并重新编译 `pi_natives.win32-x64.node`；
   - 核对 `runtime/omp-compat/` 与 `runtime/omp-worker/` 所依赖的导出签名、符号路径以及 `cli/worker-selectors.ts` 新增/变更的子 Worker 选择器（保持 [docs/architecture.md](architecture.md) 2.4 节四项 Host Contract 完整）；
   - 跑通 `py -3 -X utf8 scripts/gate.py --pr` 与 `py -3 -X utf8 scripts/bench_4_0.py` 后，再同步更新本台账锁定提交号。
