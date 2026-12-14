# Service Context（系统上下文）

> 维护以 `omp-bot` 代码仓为中心的外部系统交互边界与运行环境依赖。本文件仅记录已验证事实或已锁定选型边界，未接入实现清晰标注状态。

## 系统定位

- **应用形态**：TypeScript 桌面端应用（本地客户端）。
- **当前集成状态**：`S1-M2` 已接通 Windows x64 桌面、Node 控制面、受管 Bun、真实 OMP SDK 与 SQLite。受管版本由 19.6.0 升级至 19.6.1，`dev` 例外放行，联验与遗留风险见 [Issue #1](https://github.com/Wuhu-dsm/omp-bot/issues/1#issuecomment-7710737080)。普通开发终端与外部渠道尚未接入。

## 周边交互清单

> 严禁在文档、代码或配置中写入明文密钥或 Token。

| 方向 | 对象 | 协议 / 方式 | 负责模块 | 状态 |
|---|---|---|---|---|
| 本地核心执行器 | 受管 Bun（`>=1.4.4`）与 `@oh-my-pi/pi-coding-agent@19.6.1` | 独立子进程私有管道，按会话、租约代次、实例和方向从 0 编序；分级整帧预算与工件外置 | `packages/worker` + `runtime/bun-worker`，契约在 `packages/contracts` | 已落地（`S1-M1`） |
| 开发终端 | 本机 Shell（`node-pty` + `xterm.js`） | 独立本地 PTY 会话（仅普通开发终端，不承担 GUI→TUI 切换） | `packages/daemon` + `apps/web` | 已锁定 / 待 `S1-M3` |
| 本地服务接口 | `omp-botd`（Node 24） | `127.0.0.1` HTTP + SSE，严格校验 `Host`、`Origin` 和临时令牌。`POST /commands`；`GET /receipt`、`/events`、`/snapshot`，事件断档返回 409 要求重取快照 | `packages/daemon`、`packages/contracts` | 已落地（`S1-M1`） |
| 本地持久化 | GUI 独立 JSONL + 共享 `~/.omp/agent/` + `omp-bot.sqlite` | Worker 独占会话写权；控制面持独立锁，确认 PID 退出，维护只读索引、投递和对账记录；SQLite WAL / Drizzle ORM | `packages/worker`、`packages/daemon` | 已落地（`S1-M1`） |
| 桌面原生与工作台 | Electron 45.7.0 Main、沙箱 Preload、React 19 | 托盘、原生通知与核对、受限 `contextBridge`、`UtilityProcess` 私有通道 | `apps/desktop`、`apps/web`、`packages/daemon/src/desktop` | 已落地（`S1-M2`）；应用凭证托管另行接入 |
| 工作区文件系统 | Windows x64 本地固定 NTFS 卷 | Win32 / NT 句柄、KTM 事务、单链接普通文件、每份镜像 ≤16 MiB；原语不可用拒写 | `packages/worker` 负责写删及证据，`packages/daemon` 持有独立许可账本 | 已落地（`S1-M2`） |
| 外部渠道（首期） | 飞书（Feishu） | 长连接事件监听 + OpenAPI 消息/卡片投递（经 `ConnectorGateway` + Outbox 幂等对账） | `packages/daemon`（`S2`） | 已锁定 / 待 `S2` |
| 外部渠道（首期） | GitHub | GitHub API / 事件订阅与受控回写（经 `ConnectorGateway` + Outbox 幂等对账） | `packages/daemon`（`S2`） | 已锁定 / 待 `S2` |

## 桌面桥接与控制面职责

- 可信宿主通过私有管道或 Node IPC 获取会话、地址与临时令牌，不可将握手写入日志。回环协议不接受任意根目录、程序入口或定时派发。已认证的 `/commands` 支持经账本校验的 `reconcile_outcome`，采纳回执还须有同会话的匹配证据；这项能力不通过 Preload 暴露。见[运行时接入协议](../architecture.md#接入协议)。
- SDK 共用配置、认证、自定义会话路径登记及 `blobs/`。隔离承诺针对终端 `sessions/`，不等于整个 `~/.omp/agent/` 只读；外部 `omp mv` 可见已登记路径，不支持并发移动 GUI 会话。

- 沙箱 Preload 只暴露 `window.ompDesktop.request/subscribe`。渲染器可选择已授权项目、登记会话、读取受限历史和工件、提交普通聊天与非特权响应、同步镜像及请求原生核对。审批仅允许本次、拒绝或取消；不能直接对账、持久授权、定时投递或调用通用 IPC。
- 桌面模式由 UtilityProcess 保管回环令牌。Main 获得原生目录选择和核对的用户决定，不接受网页提供的凭据或终态。重建时旧确认失效；渲染器只按新快照恢复，不自动重发。写删与委托在受管执行器内核查 SDK 已展开参数，禁止把密钥转入交互和工件。
- M1 控制面负责校验 `Host`、`Origin` 和令牌，提供可信的待审批请求、消费记录与对账凭据，并原子处理幂等键和请求消费。M0 的类型与纯校验器不替代这些运行时检查。

## 后续接入登记要求

新增上游服务、本地守护进程、MCP/AI 接口、第三方 SDK 或打包分发渠道时，需在本文件补充：

1. **边界与职责**：调用方向、负责模块路径。
2. **契约与错误处理**：接口协议、超时/重试或降级策略。
3. **配置与安全**：仅记录环境变量名或配置项结构，严禁写入明文密钥、Token 或内部敏感地址。
