# 5.0 架构核查

> [当前交付范围](decisions.md#当前交付范围)优先。M0、M1 仅交付 macOS，Windows 相关任务与实测延期。

[目标架构](proposals/5.0/architecture.md) · [当前接口](proposals/5.0/contracts.md) · [存储与恢复](proposals/5.0/ownership.md) · [开发任务](proposals/5.0/backlog.md) · [验收结果](acceptance.md)

**现有无界面链路符合讨论确定的进程分工与数据边界。可以进入服务和客户端协议开发。** 还不能以此承诺正式安装后能由系统自动重启、Windows 与 macOS 能力相同，或所有外部操作恰好发生一次。旧工程保留在 `dev4.0`。本分支只有两个 Bun 工作区，Swift 目前是独立编译的客户端样例。

## 逐项对照

| 讨论时确定的要求 | 从实现能确认什么 | 尚需交付 |
| --- | --- | --- |
| Swift 原生客户端，双端同期 | [Headless.swift](../runtime/v5/tests/swift/Headless.swift) 使用 macOS Unix 域套接字，另有 Windows 条件编译分支。[客户端回归](../runtime/v5/tests/swift.journey.test.ts) 只使用本机公开接口 | T04 提取共享包，T05 和 T06 分端承接。Windows 编译、命名管道权限和真机运行未测。T13 起再接可见窗口 |
| 一个本机业务服务，双工 IPC | [Server](../runtime/v5/server/main.ts) 使用 Bun 的 `node:net`，通过[分帧](../runtime/v5/channel.ts)与 [Zod 请求校验](../runtime/v5/protocol.ts) 调度命令、事件和反向审批。没有产品 HTTP 端口。[回环 SSE](../runtime/v5/tests/loopback.ts) 只模拟外部推理 | T01 固定响应、错误、推送和权限。现有 18 个方法中 `service.status` 和 `runner.release` 是验证能力。当前共用协议文件还含内部执行消息，不能直接作为 Swift 产品协议发布 |
| Server 之下单独维护 SDK | [调度器](../runtime/v5/server/coordinator.ts) 仅在需要执行时派生独立 [Runner](../runtime/v5/runner/main.ts)，分离进程并释放父进程引用。只有 Runner 加载[执行入口](../runtime/omp-adapter/src/index.ts)。适配包是代码边界，无第三个常驻服务 | T07 补跨版本接管与退避。适配器还依赖上游内部初始化和文件格式，升级按[台账](fork-ledger.md)复验。当前只验证隔离回环和受限的读工具 |
| Server 负责受理、重试与恢复 | [任务库](../runtime/v5/server/ledger.ts) 事务提交后才返回任务号，按稳定意图号去重。同会话串行，其他会话可继续。关窗不撤单。Server 中断时已获许可的 Runner 可继续，队列等待接管 | [测试夹具](../runtime/v5/tests/fixture.ts) 主动启动和重启 Server。正式用户级托管、休眠、退避、升级及显式停止属于 T02、T05–T07、T11–T12。断电、磁盘满和重启失败仍需验证 |
| 双进程丢失时保护副作用 | 许可前可重排。许可后按绑定、任务、尝试、操作和父链核对 SDK 完成证明。缺证则 `uncertain` 冻结同会话。[人工核对](../runtime/v5/server/review.ts) 支持确认、放弃、有条件承担风险重试。手动确认不会合成 SDK 成功回执 | T10 把该流程接入共享客户端。只对符合条件、版本未变的原提示开放重试，必须更换执行尝试和审批。不能根据回答文本或已同意记录自动重放 |
| 审批只绑定原调用 | Server 为当前连接签发短时应答权，按分派时间检查 500 ms。切走、重连和过期时旧应答失效。Runner 的原回调有独立到期时间，无人答复则拒绝 | 服务计时不能证明按钮已经可见。T10、T14、T15 验证真实可见时刻、重计和多窗编辑交接。第一版不复用永久授权 |
| 不在产品库镜像会话 | [只读适配](../runtime/omp-adapter/src/history.ts) 和[完整历史](../runtime/omp-adapter/src/transcript.ts) 从 SDK 文件读尾页、分页、搜索、分支和资源。预览不改分支，`sessions.checkout` 是有意写入。浏览不启动 Runner | 完整历史分页不等于侧栏分页。`sessions.list` 目前仅最近 32 个会话，T08 补全。T17 补上传，T19、T23 处理分支与迁移。性能延期至 T30 |
| 默认本机运行，首版不接 Bot | [配置域](../runtime/v5/profile.ts) 区分 Server 与 Runner 的端点、互斥文件和本机令牌。模型授权与 IPC 身份分离。无 Bot 数据表、渠道或公网 API | T02 明确合法服务发现与当前用户身份。后续渠道须单独授权，不能透传本机管理接口。机器休眠、关机时允许离线 |

## Swift 还需要接哪些接口

按 [Swift 样例](../runtime/v5/tests/swift/Headless.swift) 的实际调用点与[服务方法](proposals/5.0/contracts.md#v1-接口清单)对照。以下是源码覆盖范围，不能视为所有调用都经过本次实测。

- 样例引用 11 个方法，覆盖握手、提交、任务列表、核对与决定，以及会话列表、尾页、历史、搜索、详情和附件。M51.2 单独检查首屏零唤醒、跨进程重连、续聊隔离与反向拒绝。
- 尚未接入 `runs.get`、`runs.cancel`、`sessions.branches`、`sessions.checkout`、`approvals.focus`。另两项验证专用方法保留在测试驱动器。Swift 的普通 `rpc` 等待响应时跳过带 `method` 的帧，`ask` 另行处理增量和审批，尚不能处理任意交错消息。
- T04 先建立单独的读循环，按请求号分发响应，独立路由推送与反向请求。用响应前插入审批、撤卡、旧答复被拒、两路响应乱序和连接中断做反例。T06 另验 Windows 分块摘要，当前样例只在 macOS 计算本地 SHA-256。T09、T10 再接窗口代次、切换、补查和重新授权。

## 数据归属核对

| 类别 | 当前落点 | 误删或误用的影响 |
| --- | --- | --- |
| 可继续推理的事实 | OMP SDK 会话树、消息、工具输出、压缩、附件和追加的执行完成标记 | 丢失原文件后不得从缓存拼接上下文。只读入口不修复源文件 |
| 产品事实与恢复所需状态 | `controller`、`conversations`、`runs`、`decisions`、`resolutions`。其中 `runs.worker` 指当次 Runner 实例，用于拒收旧回执 | 丢失时无法单靠 SDK 还原尚未派发的意图、审批归属与人工决定。暂不为改字段名承担迁移风险 |
| 必要的临时载荷 | `runs.input` 暂存提示或分支目标。完成、取消、人工确认或放弃时置空。失败、在途及待核对的输入可能仍保留 | 禁止承诺 Server 从不落输入。T03 明确保留期限、失败后清理、备份与迁移策略。逻辑置空不保证 WAL、空闲页立即擦除 |
| 可重建缓存 | `display_offsets` 只存定位信息。内存中保留有限尾页和位置映射 | 缺失或失效回源，不应影响执行、审批与完成判断。禁止增加全文正文表、永久搜索副本或平行会话文件 |
| 仅在进程内有效 | 路由、焦点、应答权、人工核对票据、SDK 句柄和增量 | 断开后重查任务和快照。角色互斥文件用 SQLite 实现，不含第二套业务数据 |

## 开发起点

先做 [T01、T02、T03](proposals/5.0/backlog.md)。使用真实 IPC 和锁定 SDK 回归既有行为。T12 以两端普通启动入口验收，缺一端时按平台记录。真实供应商仅由用户在[现有 OMP](proposals/5.0/validation.md#真实模型只由用户手动验证)自验，不作为进入开发的条件。
