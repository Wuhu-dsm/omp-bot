# omp-bot 5.0

macOS 原生桌面客户端。Windows 按[最新决策](docs/decisions.md#当前交付范围)延期。当前分支提供可运行的**无界面验证链路**。已接通本机双工 IPC、持久任务、独立 OMP 执行、历史与故障恢复。正式桌面和系统托管入口仍待开发。

`Swift 客户端 → 本机 TypeScript Server ⇄ 独立 Runner → OMP SDK`

- 桌面只连接一个用户级 Server。Bun 的 `node:net` 处理双工 JSON-RPC，Zod 校验请求。产品服务不开 HTTP 端口。
- Server 持有产品任务与审批，Runner 通过适配层执行。SDK 保管可续聊历史，Server 通过只读入口取历史、搜索和资源。临时投递输入与保留期限见[数据归属](docs/proposals/5.0/ownership.md)。
- 关窗后已受理的任务继续。服务中断后核对原任务和 SDK 回执，结果不明时等待人工处理。现有回归由夹具启动和重启服务，首版不接 Bot。

## 从这里开始

| 需要做的事 | 入口 |
| --- | --- |
| 确认讨论内容与现有实现的差距 | [架构核查](docs/architecture.md) · [技术方案](docs/proposals/5.0/architecture.md) · [接口清单](docs/proposals/5.0/contracts.md) |
| 开始开发 | [阶段路线](docs/proposals/5.0/roadmap.md) · [T01–T31](docs/proposals/5.0/backlog.md) · [产品决策](docs/decisions.md) |
| 准备隔离环境并验证 | [测试与门禁](docs/testing.md) · [上游版本](docs/fork-ledger.md) · [行为规格](docs/manual-acceptance/README.md) |
| 核对功能和原稿 | [验收总表](docs/acceptance.md) · [需求迁移](docs/proposals/5.0/reuse.md) · [原型矩阵](docs/ui-spec.md) |
| 查历史验证依据 | [开发准备](docs/proposals/5.0/readiness.md) · [研究与验证索引](docs/proposals/5.0/README.md) |

首轮可并行做 T01 公开协议、T02 正式服务启动和 T03 产品库迁移。Windows 开发与验证延期，性能工作延期到 T30。功能回归使用隔离 SDK 和无认证的本机回环服务，不需要配置真实模型。

`dev5.0` 只保留新架构。历史程序、打包脚本及旧版测试结果留在 `dev4.0`。产品资产位于 `assets/desktop/`，`ui-reference/` 为既有设计原件，不参与产品构建。
