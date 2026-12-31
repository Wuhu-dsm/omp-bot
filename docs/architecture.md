# 5.0 架构核查

> [当前交付范围](decisions.md#当前交付范围)优先。M0、M1 仅交付 macOS，Windows 相关任务与实测延期。

[目标架构](proposals/5.0/architecture.md) · [当前接口](proposals/5.0/contracts.md) · [存储与恢复](proposals/5.0/ownership.md) · [开发任务](proposals/5.0/backlog.md) · [验收结果](acceptance.md)

入口为 [AppKit 应用](../clients/swift/UI/shell/Main.swift)。[共享 Swift 包](../clients/swift/Package.swift)只与 Server 的公开 IPC 通信。两个 Bun 工作区分别承载产品运行时和 SDK 适配，旧工程留在 `dev4.0`。

## 逐项对照

| 关注点 | 当前实现与边界 |
| --- | --- |
| 启动与工作区 | [ServiceLaunch](../clients/swift/UI/shell/ServiceLaunch.swift) 对工作区取规范路径并选择私有目录。默认位置为用户的 `Library/Application Support/omp-bot`。套接字路径过长时使用 `.omp-bot`。同一目录复用服务。[宿主](../runtime/v5/host/main.ts)核对版本、身份和就绪回执。无登录常驻项。 |
| 本机对话 | [启动入口](../clients/swift/UI/shell/ServiceLaunch.swift)从签名包读取已授权的个人目录名，外部工作区不继承。[授权清单](../runtime/v5/authorizations.json)限定本机调试和无认证回环的范围，不提供模型语义。[注册表](../runtime/omp-adapter/src/model.ts)按授权取 SDK 可用模型。个人域仅允许选定的一项。Runner 在受理许可前重验单个凭据，发送时核对实际目标和端点。档位按 SDK 的有效选择处理，保留空系统提示、禁工具与引用展开、禁重定向、禁自动重发及换模。 |
| 账号和模型 | [供应商与登录](../runtime/v5/server/sign-in.ts)、[模型选择](../runtime/v5/server/models.ts)经公开 IPC 复核编辑权、授权与版本。[SDK 模型中心](../runtime/omp-adapter/src/model-center.ts)提供目录、角色和预设。浏览焦点与生效选择分开。 |
| 设置和用量 | [设置服务](../runtime/v5/server/preferences.ts)分开预览与确认，[用量看板](../runtime/v5/server/dashboard.ts)按授权展示活动、归属和额度。设置来源、权限、未知值和限额由实际消费者核对。 |
| 图文输入 | 原生编辑器保留标签样式和位置。Server 验证范围与附件索引。[适配器](../runtime/omp-adapter/src/rich-input.ts)把原子交给 SDK 绑定引用、生成用户原文和模型提示。侧问复用上游问题包装。界面位置、来源路径和工作区提醒不进入请求。 |
| 双工 IPC | [Connection](../clients/swift/Sources/OmpClient/Connection.swift) 让响应、推送与反向请求共用一个读循环。[Server](../runtime/v5/server/main.ts) 用 Bun 的 `node:net`、[分帧](../runtime/v5/channel.ts)和 [Zod 校验](../runtime/v5/protocol.ts)处理请求。执行消息与验证方法不属于[桌面契约](proposals/5.0/contracts.md)。产品服务没有 HTTP 端口。 |
| 受理与执行 | [任务库](../runtime/v5/server/ledger.ts)按意图号去重，先提交再返回。单会话串行。[调度器](../runtime/v5/server/coordinator.ts)按需启动独立 [Runner](../runtime/v5/runner/main.ts)，按代次隔离回执。Runner 经[执行入口](../runtime/omp-adapter/src/index.ts)调用锁定 SDK。项目工具仅按[授权范围](../runtime/omp-adapter/src/project-tools.ts)开放，纯对话继续禁用。完整审阅体验归 M3.1–M3.5。 |
| 故障恢复 | 关窗不撤单。已获执行许可的 Runner 可在 Server 重启期间继续。双进程丢失后，按任务、尝试、操作和父链核对 SDK 完成证明。缺证则 `uncertain` 冻结同会话。[人工核对](../runtime/v5/server/review.ts)可确认、放弃或在条件允许时明确承担风险重试。禁止根据文本或旧审批自动重放。 |
| 按需浏览 | [历史](../runtime/omp-adapter/src/history.ts)与[正文](../runtime/omp-adapter/src/transcript.ts)直接从 SDK 读取，首屏取有限尾页，再按需向前分页。会话列表按修订上界翻页。冷读不写业务状态、不唤醒 Runner，显式切换分支独立处理。 |
| 服务寿命 | [生命周期](../runtime/v5/server/lifetime.ts)区分关闭窗口、无工作时回收、显式停止。停止前提示在途风险。系统休眠或关机时可离线。 |
| 分发 | [打包入口](../scripts/gate_lib/macos.py)组装本机架构的应用，含 Bun、服务、锁定 SDK、原生扩展和桌面资源。本地 ad hoc 签名。开发者证书、公证和安装升级不在 M1 范围。 |

[M3.0 职责核查](manual-acceptance/m3.0/ownership.md)记录当前受限入口与上游语义偏差。[M5 模型与运行配置（T24、T25）](proposals/5.0/model-runtime.md)已通过 [macOS 工程验收](acceptance/m5.md#macos-m5-界面校对)，真实供应商联调和向导单步真窗取证各有待验项。[T32 实现与验证进度](acceptance/m3.0.md#实现与验证进度)覆盖项目配置、会话级输入、多步工具、分流、压缩、分支和公开投影。[收尾复核](manual-acceptance/m3.0/README.md#收尾复核)逐层检查重复实现和必要差异。Server 独占业务写入，Runner 经适配包执行，桌面通过公开 IPC 连接服务。

## macOS 界面选型

新增界面优先用 SwiftUI。现有窗口由 AppKit 承载，[标题区](../clients/swift/UI/shell/WindowHeading.swift)通过一个常驻的 `NSHostingView` 接入，字标、按钮、交互和辅助功能作为同一组件更新。[Apple · NSHostingView](https://developer.apple.com/documentation/swiftui/nshostingview)

- [Workspace](../clients/swift/UI/shell/Workspace.swift)传入外观和侧栏状态，SwiftUI 只保留悬停等局部状态，操作通过闭包回到原有命令。按窗口刷新回调同步侧栏、标题和内容的几何变化。左栏、字标和底栏共用一片随侧栏移动的玻璃，收起后保留底部材质。macOS 26 起导航、工具组、右抽屉、编辑器与提示卡使用系统液态玻璃，低版本使用系统材质，减少透明度或提高对比度时使用实色。[Apple · Liquid Glass](https://developer.apple.com/documentation/SwiftUI/Applying-Liquid-Glass-to-custom-views)
- [SwiftUI 组件](macos-components.md)包含侧栏、会话列表、右侧详情与外观、标题工具组和编辑工具行。每个区域常驻一个内容宿主，配合独立材质底面。可见会话按 ID 请求缺失的标题。编辑工具行通过 `NSViewRepresentable` 沿用示例菜单和发送按钮，保留原生目标动作与焦点。
- AppKit 继续管理窗口与菜单、输入法组合、富文本选择和滚动锚点。欢迎页的猫咪前景由 Metal 绘制，窗口背景采用当前明暗底色。需要从 SwiftUI 承载这些视图时，沿用现有原生实例和生命周期。[Apple · AppKit integration](https://developer.apple.com/documentation/swiftui/appkit-integration)

## 窗口与会话

- [ChatWindow](../clients/swift/UI/multi_window/ChatWindow.swift) 管理窗口内草稿、连接和上次选择。[DesktopSession](../clients/swift/Sources/OmpClient/DesktopSession.swift)按连接、会话与读取代次隔离迟到结果。多个窗口可以观察同一会话。接管需确认，外部写租约不可强抢。
- [审批卡](../clients/swift/UI/approval/DecisionCard.swift)只对本次尝试和调用生效。窗口失焦、卡片被遮挡或会话切换都会撤销可见计时。回到前台后重新等待 500 ms。服务另验应答权，过期默认拒绝。
- [窗口回归](../runtime/v5/tests/shell.journey.test.ts)经真实 IPC、产品库、独立执行进程和锁定 SDK 对照可见回复与[回环请求](../runtime/v5/tests/loopback.ts)。离屏断言、真实窗口与分发包分别取证。

## 数据归属核对

| 类别 | 当前落点 | 误删或误用的影响 |
| --- | --- | --- |
| 可继续推理的事实 | OMP SDK 会话树、消息、工具输出、压缩、附件和追加的执行完成标记 | 丢失原文件后不得从缓存拼接上下文。只读入口不修复源文件 |
| 产品事实与恢复所需状态 | `controller`、`conversations`、`runs`、`decisions`、`resolutions`。其中 `runs.worker` 指当次 Runner 实例，用于拒收旧回执 | 丢失时无法单靠 SDK 还原尚未派发的意图、审批归属与人工决定。暂不为改字段名承担迁移风险 |
| 必要的临时载荷 | `runs.input` 暂存提示或分支目标。完成、取消、人工确认或放弃时置空。失败、在途及待核对的输入可能仍保留 | 明确失败的输入可主动清理或保留七天，未明结果等人工核对。逻辑置空不保证 WAL、空闲页立即擦除 |
| 可重建缓存 | `display_offsets` 只存定位信息。内存中保留有限尾页和位置映射 | 缺失或失效回源，不应影响执行、审批与完成判断。禁止增加全文正文表、永久搜索副本或平行会话文件 |
| 仅在进程内有效 | 路由、焦点、应答权、人工核对票据、SDK 句柄和增量 | 断开后重查任务和快照。角色互斥文件用 SQLite 实现，不含第二套业务数据 |
