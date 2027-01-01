# 5.0 上游与运行时台账

| 项目 | 固定值 | 如何复核 |
| --- | --- | --- |
| OMP 源码 | [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi/tree/3766207235cff9469925705895436938820722e6) · `3766207235cff9469925705895436938820722e6` | [子模块声明](../.gitmodules)和 Git 索引中的 `vendor/oh-my-pi`。检出须同一提交，工作树干净。禁止补丁、私有上游提交、`runRpcMode` 或修改 `gen:rpc` |
| SDK | `@oh-my-pi/pi-coding-agent` 19.8.14 | 只在 [执行适配器](../runtime/omp-adapter/src/index.ts) 检查包名和版本、动态导入 SDK。校验包版本不能代替校验源码 |
| 运行时 | Bun 1.5.0、TypeScript 7.0.2、Zod 4.6.7 | [根清单](../package.json)、[服务清单](../runtime/v5/package.json)与[根锁](../bun.lock)。SDK 有自己的工作区和锁，不把上游依赖链接进根工作区 |
| 原生模块 | 上游 `build:native` 的本机产物 | 在锁定源码的隔离导出目录构建。Runner 的 `PI_NATIVES_DIR` 指向其中 `packages/natives/native`。Rust 只参与上游原生构建 |
| 客户端 | Swift 6 语言模式 | [无界面客户端](../runtime/v5/tests/swift/Headless.swift) 由 [真实进程测试](../runtime/v5/tests/swift.journey.test.ts) 编译并驱动。Windows 待真机验证 |

## 升级时需要复核的耦合

1. 执行适配器还依赖上游源码内部的 `src/modes/runtime-init.ts` 和进程级状态隔离选项。会话统计使用 `getSessionStatsWithoutAiu()` 与 `src/session/context-usage-runtime.ts` 的 `computeSessionContextBreakdown`。升级核对模型、分类、预留和压缩阈值，保持隔离导出与包内 SDK 一致。升级同时检查创建、审批、上下文、释放和原生模块加载。不得把上游细节扩散到 Server 或 Swift。
2. [只读日志](../runtime/omp-adapter/src/journal.ts)、[历史与搜索](../runtime/omp-adapter/src/transcript.ts)、[尾页与完成证明](../runtime/omp-adapter/src/history.ts)依赖锁定日志格式和外置文件布局。用合成旧会话跨版本验收。未知格式拒绝写入，禁止修原件或把位置索引当作完成证明。
3. 同步调整子模块、适配器版本检查、门禁常量和本表。复测热接管、双进程故障、旧审批失效、分支及压缩后的续写。图文按 [SDK 职责 B18](manual-acceptance/m3.0/ownership.md)核对引用分配、尺寸、纯文本与模型投影，比较交互 TUI 和正式包的实际请求。复核 `session/btw-turn.ts`、`session/date-cwd-reminder.ts` 与打包导出，禁止拼标签和携带本地路径。日常个人会话与项目会话都走 `AgentSession.prompt`，密钥原值不得进入请求。队列使用 `agent.steer`、`agent.followUp`、`agent.continue(undefined, {queuedOnly: true})`，升级复查执行中的插话归属、消息时间戳、按条投递以及 Kimi 单次授权，不允许同一请求自动再发。升级和回退必须保证单写者。SDK 会话迁移与业务库迁移分别处理。
4. 当前验收方式见[测试规格](testing.md)。正式双端验收需要独立的机器、构建和发布记录。
5. 升级时重新提取 [M3.0 清单](manual-acceptance/m3.0/catalog.md)，核对新增、移除、同名改义、别名目标与条件开关。按[职责表](manual-acceptance/m3.0/ownership.md)复查低层调用、设置来源、工具回调、正式包导出与动态注册。前述投递方式描述当前实现，项目模式以[会话级验收](manual-acceptance/m3.0/cases.md)为准。
