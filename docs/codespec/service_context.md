# Service Context（系统上下文）

> 维护以 `omp-bot` 代码仓为中心的外部系统交互边界与运行环境依赖。本文件仅记录已验证事实或已锁定选型边界，未接入实现清晰标注状态。

## 系统定位

- **应用形态**：TypeScript 桌面端应用（本地客户端）。
- **当前集成状态**：已完成 `S1-M0` 工作区脚手架、三端跨进程契约（`@omp-bot/contracts`）、静态架构边界守卫与独立受管 Bun 清单（`runtime/bun-worker/package.json`）；真实进程通信、SQLite 持久化、Electron 窗口与外部渠道接入将在 `S1-M1 ～ S2` 依次落地。

## 周边交互清单

> 严禁在文档、代码或配置中写入明文密钥或 Token。

| 方向 | 对象 | 协议 / 方式 | 负责模块 | 状态 |
|---|---|---|---|---|
| 本地核心执行器 | 受管 Bun（`>=1.4.4`）`omp-runtime-worker` + 精确锁版本 `@oh-my-pi/pi-coding-agent@19.6.0`（含 11 子包与平台 `.node` 叶子包） | 独立子进程本机私有 IPC（定向 `(sessionId, leaseEpoch, workerInstanceId, direction)` 从 `0` 起步序号、断连新租约重建、分级整帧 JSON 预算与 6 通道通用外置） | `packages/worker` + `runtime/bun-worker`（契约定义于 `packages/contracts`） | 契约与离线清单已落地（`S1-M0`） / 真实运行待 `S1-M1` |
| 开发终端 | 本机 Shell（`node-pty` + `xterm.js`） | 独立本地 PTY 会话（仅普通开发终端，不承担 GUI→TUI 切换） | `packages/daemon` + `apps/web` | 已锁定 / 待 `S1-M3` |
| 本地服务接口 | `omp-botd`（Node 24） | `127.0.0.1` Loopback HTTP + WS/SSE（严格 `Host`/`Origin`/令牌校验、判别联合 `UiCommand`/`UiProjectedEvent`、`eventCursor` 断线重连快照） | `packages/daemon`（契约定义于 `packages/contracts/src/ui-protocol.ts`） | 契约已落地（`S1-M0`） / 服务端待 `S1-M1` |
| 本地持久化 | GUI 独立会话目录 JSONL + 共享 `~/.omp/agent/` 配置 + `omp-bot.sqlite` | 受管 Worker 独占 GUI 独立会话目录写权（`omp-botd` 持独立非 OMP OS 锁 + Worker 写者存活证明 + 只读索引）+ SQLite WAL / Drizzle ORM | `packages/worker/src/session-dir-guard.ts` + `packages/daemon` | 规范化分桶守卫已落地（`S1-M0`） / 真实存储与物理守卫待 `S1-M1` |
| 桌面原生与凭证 | Electron 44/45 Main & Sandbox Preload | `Tray`、窄 `contextBridge` 桥接、`UtilityProcess`、`safeStorage`（Win DPAPI / macOS Keychain） | `apps/desktop`（`tsconfig.main.json` 与 `tsconfig.preload.json` 严格分离） | 沙箱骨架与隔离门禁已落地（`S1-M0`） / 真实壳待 `S1-M2` |
| 外部渠道（首期） | 飞书（Feishu） | 长连接事件监听 + OpenAPI 消息/卡片投递（经 `ConnectorGateway` + Outbox 幂等对账） | `packages/daemon`（`S2`） | 已锁定 / 待 `S2` |
| 外部渠道（首期） | GitHub | GitHub API / 事件订阅与受控回写（经 `ConnectorGateway` + Outbox 幂等对账） | `packages/daemon`（`S2`） | 已锁定 / 待 `S2` |

## 桌面桥接与控制面职责

- 沙箱 Preload 只暴露平台信息、普通聊天命令、非特权对话框响应、镜像同步、事件订阅与重连快照。审批仅允许单次批准、拒绝或取消，不开放会话或持久授权、定时投递、人工对账或通用 IPC。
- M1 控制面负责校验 `Host`、`Origin` 和令牌，提供可信的待审批请求、消费记录与对账凭据，并原子处理幂等键和请求消费。M0 的类型与纯校验器不替代这些运行时检查。

## 后续接入登记要求

新增上游服务、本地守护进程、MCP/AI 接口、第三方 SDK 或打包分发渠道时，需在本文件补充：

1. **边界与职责**：调用方向、负责模块路径。
2. **契约与错误处理**：接口协议、超时/重试或降级策略。
3. **配置与安全**：仅记录环境变量名或配置项结构，严禁写入明文密钥、Token 或内部敏感地址。
