# catboy 5.0

macOS 原生桌面客户端。[新界面优先使用 SwiftUI](docs/architecture.md#macos-界面选型)，AppKit 管理窗口和菜单栏。参见 [Mac 组件与用法](docs/macos-components.md)。应用包含按需启动的本机服务和独立执行进程。Windows 按[最新决策](docs/decisions.md#当前交付范围)延期。

`Swift 客户端 → 本机 TypeScript Server ⇄ 独立 Runner → OMP SDK`

- 桌面只连接一个用户级 Server。Bun 的 `node:net` 处理双工 JSON-RPC，Zod 校验请求。产品服务不开 HTTP 端口。
- Server 持有产品任务与审批，Runner 通过适配层执行。SDK 保管可续聊历史，Server 通过只读入口取历史、搜索和资源。临时投递输入与保留期限见[数据归属](docs/proposals/5.0/ownership.md)。
- 关窗后已受理的任务继续。服务中断后核对原任务和 SDK 回执，结果不明时等待人工处理。首版不接 Bot。

## 打开应用

按[构建方法](docs/testing.md#macos-应用与真窗复验)生成 `catboy.app`。可以直接打开，或从终端运行 `catboy.app/Contents/MacOS/catboy --workspace "/项目绝对路径"`。没有配置的环境可取消引导并浏览。M1 没有凭据录入或供应商登录。

在已经配置的验收 Mac 上，从 Finder 打开时，输入框显示 `Kimi K3.2 Flash` 和「纯对话」。按 Enter 才发送，Shift+Enter 换行。模型可以接续同一会话。M2 支持主动选择并发送文本与图片。工具执行和引用自动展开仍关闭。消息和本会话上下文会发到 Kimi，SDK 会附带设备信息。请勿提交敏感内容。

本机凭据独立于应用包和仓库。复制应用到另一台机器、指定外部工作区或运行回环不会携带凭据。工具审批另见[隔离复验](docs/testing.md#macos-应用与真窗复验)。

关闭窗口保留已受理任务。要退出后台服务，请在菜单栏或「会话与服务」中选择停止并确认影响。下次打开可恢复上次选择的会话。

## 从这里开始

| 需要做的事 | 入口 |
| --- | --- |
| 确认讨论内容与现有实现的差距 | [架构核查](docs/architecture.md) · [技术方案](docs/proposals/5.0/architecture.md) · [接口清单](docs/proposals/5.0/contracts.md) |
| 开始开发 | [阶段路线](docs/proposals/5.0/roadmap.md) · [T01–T32](docs/proposals/5.0/backlog.md) · [产品决策](docs/decisions.md) |
| 核对 M2 与 OMP TUI 的差距 | [独立阶段 M3.0](docs/manual-acceptance/m3.0/README.md) · [SDK 职责](docs/manual-acceptance/m3.0/ownership.md) · [验收标准](docs/manual-acceptance/m3.0/cases.md) |
| 准备隔离环境并验证 | [测试与门禁](docs/testing.md) · [上游版本](docs/fork-ledger.md) · [行为规格](docs/manual-acceptance/README.md) |
| 核对界面与功能 | [验收总表](docs/acceptance.md) · [需求迁移](docs/proposals/5.0/reuse.md) · [Mac 界面标准](docs/ui-spec.md#macos-校对顺序) |
| 查历史验证依据 | [开发准备](docs/proposals/5.0/readiness.md) · [研究与验证索引](docs/proposals/5.0/README.md) |

里程碑结论以[验收总表](docs/acceptance.md)为准。性能工作延期到 T30。

`dev5.0` 只保留新架构。历史程序、打包脚本及旧版测试结果留在 `dev4.0`。产品资产位于 `assets/desktop/`，`ui-reference/` 为既有设计原件，不参与产品构建。
