# 输入归属

同一根的多个窗口共享一个写入宿主。宿主在执行前核对输入授权。[保护实现](https://github.com/Wuhu-dsm/oh-my-pi/blob/6cdb7ad5c6f1e2ddc15e94874391abae945fcbd5/packages/tui/src/driver/ownership.ts)（`vendor/oh-my-pi` 当前锁定提交 `6cdb7ad`）与[回归用例](../../../experiments/native-selection/ownership_test.py)共同维护此契约。

**数据**。输入绑定包含宿主实例、根、获授权的窗口、绑定代次与目标。审批另取当前原生请求身份。代次只表示一次输入授权，避免 A 切到 B 再回 A 时旧输入复活。业务状态依旧由 OMP 决定。

**本轮接口**。沿用已校验 PID 的本机管道，环境变量已由 `M0_RPC_FD` 迁为 `OMP_RPC_PIPE`（`scripts/m0/harness.py` 保留 `M0_RPC_FD` 以兼容 M0 历史对照提交）。Rust 保留原生标准流和按行 RPC。RPC 支持请求 `id` 关联，读查询非阻塞执行，写操作仍串行执行，并提供显式 `req` 回执追踪（区分已接纳/拒绝与回执丢失）。授权绑定校验改为多窗口感知（移除硬编码的 `window === "main"` 假设）。仅实验驱动能请求读取当前绑定、刷新和移交输入权。宿主沿用 `AgentSession.isSessionTransitioning` 与 `registerSessionChangeCallback` 使旧绑定失效。TSP 事件按产生时的绑定送回原处理器，原始按键和粘贴也必须受保护。握手和帧确认不带写权限。审批沿用 M0 挂载身份和原生回调。代理投递复用 M0 的 `sendToAgent` 入口，结果未知先查实际日志，不自动重发。通道仅持有本次输入授权，不接管会话、队列或审批。

**首启边界**。OMP 在向导结束后才连接 RPC。启动者为每个空配置实例单独生成一次性标识并通过 `OMP_WIZARD_TOKEN` 传入（替代原 `WIN_PROOF_WIZARD`），向导只接收带此标识的回车或取消。连接根后立即作废，即使重放也必须被拒绝。之后的登录、取消和发送沿用当前根授权。复用 F01 的进程与日志断言，核对取消前后模型请求为零。

切根、切回、刷新、审批替换、移交和断连后，旧消息、按键、粘贴和审批均不得产生副作用。验证时分别核对两个根的模型请求、历史和文件，新操作只允许生效一次。命令见[检查清单](testing.md#检查命令与证据)。
