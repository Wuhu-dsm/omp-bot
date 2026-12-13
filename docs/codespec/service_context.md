# Service Context（系统上下文）

> 维护以 `omp-bot` 代码仓为中心的外部系统交互边界与运行环境依赖。本文件仅记录已验证事实，未接入的依赖保持待定。

## 系统定位

- **应用形态**：TypeScript 桌面端应用（本地客户端）。
- **当前集成状态**：仓库处于初始化阶段，尚未接入任何外部服务、本地数据库或操作系统原生能力。

## 周边交互清单（已锁定选型，尚未落地接入）

> 以下条目依据 [ADR-001](../adr/0001-core-tech-stack.md) 锁定边界，当前代码仓仍为绿地、尚未编写接入代码；严禁在文档或配置中写入明文密钥或 Token。

| 方向 | 对象 | 协议 / 方式 | 用途 | 状态 |
|---|---|---|---|---|
| 本地核心执行器 | 受管 Bun（`>=1.4.4`）`omp-runtime-worker` + 精确锁版本 `@oh-my-pi/pi-coding-agent@19.6.0` SDK（含 `@oh-my-pi/pi-natives-*`） | 独立子进程本机私有 IPC（带身份校验、epoch、事件序号与前置大结果工件化） | 会话推理、工具执行、原生审批、定时/密钥/登录/MCP/子代理/Job 及工作台内置控制器 | 已锁定 / 未接入 |
| 开发终端 | 本机 Shell（`node-pty` + `xterm.js`） | 独立本地 PTY 会话 | S1-01 日常测试、构建与 Git 命令验证（不承担 GUI→TUI 切换） | 已锁定 / 未接入 |
| 本地服务接口 | `omp-botd`（Node 24） | `127.0.0.1` Loopback HTTP + WS / SSE（严格 Host/Origin/认证校验） | 同源服务 Electron Renderer 与本机浏览器 | 已锁定 / 未接入 |
| 本地持久化 | GUI 独立会话目录 JSONL + 共享 `agentDir` 配置 + `omp-bot.sqlite` | 受管 SDK Worker 独占 GUI 独立会话目录写权（`omp-botd` 持单会话互斥锁 + 只读索引）+ SQLite WAL / Drizzle ORM | 隔离会话历史投影、轮次文件快照、数字员工、看板、租约、审批收据与 Outbox | 已锁定 / 未接入 |
| 桌面原生与凭证 | Electron 44/45 Main | `Tray`、`contextBridge`、`UtilityProcess`、`safeStorage`（Win DPAPI / macOS Keychain） | 托盘常驻、窗口壳能力、凭据加密存储与按 Profile 隔离分发 | 已锁定 / 未接入 |
| 外部渠道（首期） | 飞书（Feishu） | 长连接事件监听 + OpenAPI 消息/卡片投递（经 `ConnectorGateway` + Outbox 幂等对账） | 数字员工唤醒、人机协同审批与受控外发 | 已锁定 / 未接入 |
| 外部渠道（首期） | GitHub | GitHub API / 事件订阅与受控回写（经 `ConnectorGateway` + Outbox 幂等对账） | Issue / PR 监听、数字员工协作任务触发与受控评论/回写 | 已锁定 / 未接入 |

## 后续接入登记要求

新增上游服务、本地守护进程、MCP/AI 接口、第三方 SDK 或打包分发渠道时，需在本文件补充：

1. **边界与职责**：调用方向、负责模块路径。
2. **契约与错误处理**：接口协议、超时/重试或降级策略。
3. **配置与安全**：仅记录环境变量名或配置项结构，严禁写入明文密钥、Token 或内部敏感地址。
