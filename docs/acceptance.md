# 5.0 验收总表

[架构核查](architecture.md) · [路线图](proposals/5.0/roadmap.md) · [任务表](proposals/5.0/backlog.md) · [可执行规格](manual-acceptance/README.md) · [迁移对照](proposals/5.0/reuse.md)

## 产品功能

各里程碑按原编号登记决策、功能、Case 和证据。[实施顺序](proposals/5.0/roadmap.md#后续交付顺序)将 M5.1–M5.5 与 F15 统一安排在 M3.0.1 之后、M3.0.2 之前。旧工程证据随 `dev4.0` 保留。Windows 与 T30 按[交付范围](decisions.md#当前交付范围)分期执行。

| 阶段 | 当前结论 |
| --- | --- |
| [M0 上游和基础契约](acceptance/m0.md) | ✅ 原 macOS 单域工程候选通过。Windows、跨工作树和 LSP 专项待验。 |
| [M1 最小客户端与品牌壳层](acceptance/m1.md) | ✅ 原 macOS 工程候选通过。❌ L4 四项待用户确认。 |
| [M2 完整对话与输入](acceptance/m2.md) | ✅ 原 M2 工程验收通过。行内标签对齐修订已通过自动化与定向真窗复验。❌ 新包未做整轮 M2 真窗复验。中文输入法、跨屏 DPI 和高刷主观体验待人工确认。 |
| [M3.0 OMP TUI 与 SDK 对齐](acceptance/m3.0.md) | ❌ 已建立要求和防漏守卫。79 项产品要求待验证。 |
| [M3 工具与审批](acceptance/m3.md) | ❌ 该阶段待验。 |
| [M4 会话与工作台](acceptance/m4.md) | ❌ 该阶段待验。 |
| [M5 模型与运行配置](acceptance/m5.md) | ❌ 该阶段待验。 |
| [M6 Agent 与工作流](acceptance/m6.md) | ❌ 该阶段待验。 |
| [M7 命令与扩展](acceptance/m7.md) | ❌ 该阶段待验。 |
| [M8 系统集成](acceptance/m8.md) | ❌ 该阶段待验。 |
| [M9 发布](acceptance/m9.md) | ❌ 该阶段待验。 |

## 检查记录

- 先定候选和平台。功能表分列功能、UI、真机与正式包、人工 L4，Case 表逐号核对必验层。✅ 表示所列候选有可追溯的通过证据。❌ 表示待验、首错或缺证。— 表示没有对应的必验项。
- 当次自动结果以门禁 `result.json` 的 Case 明细为准。静态绑定、离屏组件、跨进程回环、真窗、签名包及真实模型各取本层证据。上一候选的结果保留在历史记录。
- 收尾检查每一项必验状态和证据，按[门禁方法](testing.md)核对反例、候选身份、QA 观察和清理。所有适用的 Agent 检查通过后，单列仍需用户判断的 L4。

## 跨功能回归用例（F01–F17）

- F01、F11 · [M1](acceptance/m1.md#跨功能-case)
- F04、F05、F06、F07 · [M2](acceptance/m2.md#跨功能-case)
- F03、F13 · [M3](acceptance/m3.md#跨功能-case)
- F02、F08、F10 · [M4](acceptance/m4.md#跨功能-case)
- F15 · [M5](acceptance/m5.md#跨功能-case)
- F09、F12 · [M6](acceptance/m6.md#跨功能-case)
- F14 · [M7](acceptance/m7.md#跨功能-case)
- F16 · [M8](acceptance/m8.md#跨功能-case)
- F17 · [M9](acceptance/m9.md#跨功能-case)
