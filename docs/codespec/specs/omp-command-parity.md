# OMP 内置指令与桌面交互决策表

**适用范围**：S1 桌面工作台，基于 [OMP v19.6.0 注册表](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-registry.ts#L51-L69)（`f8e5b80a`），2026-12-15 按九组逐项确认。**这是目标与验收口径，不是已上线功能表。** 进度见[路线图](../../roadmap.md)，当前实现见[全量规格](spec.md)。本表取代[早期调研](../../research/v19.6.0-sdk-parity-and-scope.md)第 3 节的指令分批口径，不改变工具、宿主隔离及轮次存证边界。

| 决策 | 主指令数 | 用户怎么操作 |
|---|---:|---|
| 原生 | 71 | 只通过表中列出的桌面控件进入，不另设同名斜杠操作。多个上游动作可共用一个控件。 |
| 指令 | 14 | 输入框键入 `/`，用中文或指令名搜索；选中后在桌面完成操作。进行中的模式可以通过状态胶囊管理。 |
| 延期 | 4 | S1 不提供入口，后续交互是候选方案，不作为已定排期。 |
| 不做 | 6 | 不提供原命令及对应专用入口，不以终端、模型回答或相似功能充数。 |

共 **95 个主名、10 个别名**。主名链接到锁定提交中对应声明；别名只用于识别，继承主名的决策，不另计数。仅统计内置主指令；不把技能、插件动态命令、模型工具、子命令或桌面本地快捷操作混入分母。**S1 做 85 项，不是做 85 个按钮或 85 个斜杠命令。**

### 如何读表和验收

- 「原生」和「指令」都表示做。阶段是该行的验收归属，不代表整项从零开发。「M2 基础」只提示可利用的局部能力或差异；「未验收」不是断言底层没有接口。完成须有可操作入口、真实结果、失败路径及实景证据。
- 输入框只建议当前已交付且适用的指令。方向键选项、Tab 补全、Enter 提交、Esc 退出；输入法选词不提交。参数只预填相应控件，缺项补填，错误就地提示，危险动作不能靠补全或回车跳过确认。`[ ]` 代表可选，`< >` 代表必填。
- 首词精确匹配已知主名或别名时，键盘与发送按钮走同一判断。原生项只提示正确路径，延期、不做或尚未交付的项说明状态；均不执行、不创建会话、不自动作为提示词发送。无法判定的斜杠文本（含路径）允许用户明确选择按原文发送。取消、切会话或校验失败均保留原草稿，敏感值只用安全输入控件。
- 运行中发送的默认方式是**桌面偏好**，不改终端 OMP 设置。选择「插话」表示尝试影响当前执行，选择「排队追问」表示等当前执行让出；发送前清楚标出本次方式。一次临时切换不改默认值，执行结束不把过期操作改投新轮。原有 `/steer`、`/follow-up` 不作为上游指令保留，工具详情折叠也不占用 `/tools`。
- 查询本身不污染主对话。确实需要模型执行的操作仅在明确发起后进入对应任务或模式，不把命令字符串当提示词透传。涉及持久设置时列出生效值、来源、保存范围和对终端的影响。无数据、无授权、当前模型不支持或不可兼容须区分原因。
- 操作绑定发起会话与对象，不因切换会话而改投。外发、删除、消费权益、修改文件等展示实际目标与影响；遵循[工作台边界](../../s1-workbench-boundaries.md)的审批、写锁、脱敏和恢复规则。已受理不等于完成，结果未知交人工核对，绝不自动重试。查询、复制、分享和诊断输出均不得泄露凭据。

## 1. 上下文、账户额度与诊断

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/context`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L727) | 原生 · M2.5 | 环形微仪 → 上下文详情 | 右栏按系统提示、工具、系统上下文、指令文件、技能、消息拆分占用。点分类展开脱敏条目；另列自动压缩预留、空余和可用时的预计节省。未选择模型或缺明细时说明原因，可转压缩预览。 | 仅摘要 |
| [`/usage`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L581) | 原生 · M2.5 | 环形微仪 → 账户额度 | 按供应商和账户列各窗口的用量、上限、重置时间和刷新时间；可手动刷新。缺额度数据标「未上报」，不用会话花费代替。先查看重置权益，选定具体账户并确认才消耗一次；结果未知不重试。 | 仅会话用量 |
| [`/session`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L469) | 原生 · M2.5 | 会话标题 → 会话详情 | 查看标识、目录、模型、模式、费用和统计，可转到删除确认。固定或解除固定当前供应商的登录账户（非侧栏置顶）须在空闲时进行；无可用账户则说明原因。 | 部分信息 |
| [`/compact`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L540) | 原生 · M2.5 | 上下文详情 → 压缩 | 选择当前模型可用的压缩方式，填写可选保留重点；确认后看进度、摘要和前后占用，失败保留原对话。 | 未验收 |
| [`/shake`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L559) | 指令 · M2.5 | `/shake [elide/images/thinking]` 精简上下文 | 在工具结果与大块内容、图片、思考块中选一种，先看范围再确认。仅处理上下文，不删除项目文件；完成后更新占用。 | 未验收 |
| [`/handoff`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L584) | 指令 · M2.5 | `/handoff [--local 或关注点]` 交接摘要 | 选「生成摘要并压缩」并填写可选关注点，完成后看交接摘要；选「仅导出本地交接说明」不调用模型，预览后另存。 | 未验收 |
| [`/stats`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L607) | 原生 · M2.5 | 左下内核菜单 → 使用统计 | 在桌面内按时间、项目或模型汇总用量与费用，可下钻到会话。默认只统计桌面会话，不要求用户配置监听地址，未采集时说明范围。 | 未验收 |
| [`/trace`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L226) | 指令 · M2.5 | `/trace` 执行轨迹 | 打开统计视图并直接定位当前会话的时间线，展开调用、耗时和脱敏详情；缺记录时说明原因，不捏造轨迹。 | 未验收 |
| [`/perf`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L642) | 不做 | 不提供性能报告 | 不做按天查看 CPU 采样热点和最长停顿的独立功能；与账户额度、历史用量统计无关。 | 不适用 |

## 2. 会话与发送

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/new`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L503) | 原生 · M2.5 | 左栏「新建会话」 | 先选项目或现有工作树，首发才建会话；M3 再提供分支和新建工作树。原会话保留草稿。 | 已有基础 |
| [`/resume`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L593) | 原生 · M2.5 | 左栏搜索、最近或项目会话 | 按标题或标识定位原会话；缺失或原模型不可用时说明原因，绝不新建或换模型冒充恢复。外部历史只走 M4A 明确支持的只读导入，不照搬跨产品选择器。 | 已有基础 |
| [`/rename`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L755) | 原生 · M2.5 | 会话菜单 → 重命名 | 行内改名，或点「生成标题」预览后采用；切会话或手改后丢弃迟到建议。 | 未验收 |
| [`/pin`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L627) | 原生 · M2.5 | 会话行 → 置顶 | 置顶区引用同一会话，项目列表保留原条目；不更改登录账户。 | 已有基础 |
| [`/unpin`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L641) | 原生 · M2.5 | 置顶行 → 取消置顶 | 移出置顶区，仍可通过原项目或搜索找到，历史不变。 | 已有基础 |
| [`/clear`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L526) | 原生 · M2.5 | 会话菜单 → 清空上下文 | 先说明保留会话身份、不动文件，与删除区分；空闲时确认清空，失败不显示空会话。 | 未验收 |
| [`/delete`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L534) | 原生 · M2.5 | 会话菜单 → 删除 | 列出会话、关联工件和定时任务影响；执行中先阻止，确认删除后回到新建页，不删项目或外部终端历史。 | 未验收 |
| [`/fresh`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L509) | 原生 · M2.5 | 会话菜单 → 刷新供应商连接 | 仅空闲时重置供应商流状态，显示已刷新或无需刷新；保留本地消息、模型和会话身份。 | 未验收 |
| [`/retry`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L687) | 原生 · M2.5 | 失败消息 → 重试 | 仅最近一次明确失败且可重试的轮次显示入口；标明重试目标，执行中或结果未知时禁止重发。 | 未验收 |
| [`/queue`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L449) | 原生 · M2.5 | 设置 → 发送偏好；运行中发送按钮旁 | 选择默认「插话」或「排队追问」，本次发送可临时切换。追问等当前执行让出后再处理；队列区分待发与已采纳，仅允许撤回未采纳项。空闲时普通发送。 | 已有基础 |

## 3. 目录、历史与工程操作

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/dirs`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L873) | 原生 · M3 | 会话标题 → 工作目录 | 区分主目录、附加目录和实际工作树，显示真实路径及可用性。侧栏分组不改变执行位置。 | 未验收 |
| [`/add-dir`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L855) | 原生 · M3 | 工作目录 → 添加目录 | 用系统选择器确认附加根及访问范围，成功后列入当前会话；重复目录不重复授权。 | 未验收 |
| [`/remove-dir`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L864) | 原生 · M3 | 附加目录行 → 移除 | 确认后撤销本会话的附加范围，不删文件；不能用它移除主目录。 | 未验收 |
| [`/move`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L781) · `/cd` | 原生 · M3 | 会话菜单 → 迁移目录 | 显示原目录与目标、共享执行风险；空闲后迁移这条会话，非复制项目。目标校验失败就停，绝不回退到终端目录。 | 未验收 |
| [`/wt`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L812) · `/worktree` | 原生 · M3 | 会话菜单 → 移入新工作树 | 预览目标分支、迁入的改动和源目录清理范围；涉及其他运行会话时阻止破坏性操作。创建、迁移、清理分别报告，失败不悄悄退回原目录执行。 | 仅选已有工作树 |
| [`/branch`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L782) · `/rewind` | 原生 · M3 | 用户消息 → 撤回到消息前 | 单次确认列出受影响文件与覆盖风险；有准确基线时默认同时还原，可取消。导入前的轮次仅能退对话。保留旧路径，冲突不截断对话、不丢草稿。 | 仅轮次存证 |
| [`/fork`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L789) | 原生 · M3 | 消息菜单 → 从此处分叉 | 选原目录或新工作树，明确采用当前代码而非历史文件；生成独立会话，原会话不变，继承定时默认关闭。不复制终端分屏。 | 仅轮次存证 |
| [`/tree`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L808) | 原生 · M3 | 会话标题 → 历史树 | 高亮当前路径，预览节点后切换会话内分支；不切 Git 分支、不回放文件写入，失效节点禁用。 | 未验收 |
| [`/git`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L756) | 原生 · M3 | 右栏 → 变更审查 | 切未提交、分支或会话改动，按轮次或版本对比。只有「未提交」可暂存、取消暂存、丢弃和提交。 | 未验收 |
| [`/commit`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-commit.ts#L15) | 原生 · M3 | 未提交 → 仅提交本会话改动 | 按本会话主助手和子任务的归属证据生成候选，可补充说明；核对差异并确认后显示提交标识。归属不明阻断，不夹带手改或他人暂存。 | 未验收 |
| [`/local`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L764) | 原生 · M3 | 文件微调 → 会话文件 | 列出当前会话的 local:// 文件，选中后编辑、保存、显示冲突；与项目源码区分，不放开任意路径。 | 未验收 |

## 4. 模型与推理

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/model`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L462) · `/models` | 原生 · M4A | 编辑框模型名 → 选择模型 | 搜索供应商、模型或角色，可带推理与速度；显示正常选择的保存范围和实际生效值。不可用则保留原选择，不自动改投。 | 未验收 |
| [`/switch`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L502) | 原生 · M4A | 模型选择器 → 仅本会话 | 临时切换并显示「仅本会话」，不改长期默认。与普通选择共用搜索和可用性检查。 | 未验收 |
| [`/effort`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L815) | 原生 · M4A | 模型菜单 → 推理强度 | 仅显示当前模型支持的档位，标出当前值与模型默认；不支持时解释原因。 | 未验收 |
| [`/modelpreset`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L717) | 原生 · M4A | 设置 → 模型预设 | 查看角色模型和推理档位，命名保存、预览差异、切换或确认删除；标明来源和覆盖范围。 | 未验收 |
| [`/fast`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L537) | 原生 · M4A | 模型菜单 → 速度：快速 | 选择优先服务，显示可能的价格变化和实际生效档位；不支持时禁用。 | 未验收 |
| [`/ultrafast`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L538) | 原生 · M4A | 模型菜单 → 速度：极速 | 仅对受支持模型提供极速，与快速、慢速共用单选控件，不叠加开关。 | 未验收 |
| [`/slow`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L540) | 原生 · M4A | 模型菜单 → 速度：低优先级 | 按供应商说明弹性服务或额度耗尽后低优先级续用的区别，可切回默认。 | 未验收 |
| [`/sampling`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L775) | 原生 · M4A | 模型菜单 → 高级采样 | 查看并设置温度 `temperature`（非负有限数）、`top_p`（0–1，含两端）、`top_k`（非负安全整数）。无效值就地提示，不覆盖原值；可逐项恢复供应商默认值。标明仅本会话生效及供应商支持情况。 | 未验收 |
| [`/extended-context`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L578) | 原生 · M4A | 模型菜单 → 扩展上下文 | 对比窗口与费用变化，确认开关后同步环形微仪实际容量，不把请求值当有效值。 | 未验收 |
| [`/prewalk`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L653) | 原生 · M4A | 模型菜单 → 一次性交接 | 选目标模型，显示待交接状态；可从指定规划模型重新开始，或仅取消交接而不换当前模型。 | 未验收 |
| [`/advisor`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L158) | 原生 · M4A | 模型菜单 → 顾问 | 配置第二模型、启停逐轮审阅，查看状态、建议和成本；复制记录前预览并脱敏，不直接导出带密钥的原文。 | 未验收 |
| [`/skillful`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L550) | 原生 · M4A | 模型菜单 → 提示中列出技能 | 只切换本会话提示中的技能清单，回显有效状态；不会安装、卸载或禁用技能。 | 未验收 |

## 5. 账户、配置与权限

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/settings`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L311) | 原生 · M4A | 左下设置 | 统一弹窗，显示生效值、保存范围、覆盖文件和影响对象；全局保存但项目仍覆盖时分别报告，不静默改项目文件。 | 仅部分偏好 |
| [`/setup`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L318) · `/providers` | 原生 · M4A | 设置 → 供应商向导 | 配置模型登录和网页搜索供应商，逐项显示已配置、缺凭据或需要验证，能回到未完成步骤。 | 未验收 |
| [`/login`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L814) | 原生 · M4A | 设置 → 账户 → 添加 | 动态列出供应商；按需浏览器授权、手工回调或安全输入密钥，成功显示账户及共享影响。回调和令牌不经聊天草稿。 | 未验收 |
| [`/logout`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L843) | 原生 · M4A | 账户行 → 退出登录 | 明确供应商、目标账户、关联会话和共用终端影响，确认后更新状态；不悄悄替换已固定账户。 | 未验收 |
| [`/secrets`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L409) | 原生 · M4A | 设置 → 密钥 | 区分长期命名密钥与本会话临时编号；安全新增、按名或编号移除、复制占位符。列表、日志和历史均不回显明文。 | 未验收 |
| [`/forget-approvals`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L172) | 原生 · M4A | 设置 → 权限 → 清除已记住的批准 | 说明是全部已记住的文件和目录批准，确认后清除并提示下次重新询问；不影响已完成操作或取消逐次写入审批。 | 未验收 |
| [`/memory`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L727) | 原生 · M4A | 设置 → 记忆 | 查看脱敏注入内容、统计、诊断和维护队列；区分立即同步与排队维护。清空前说明持久数据和工件范围并确认。 | 未验收 |
| [`/browser`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L454) | 原生 · M4A | 会话权限 → 浏览器显示方式 | 在无头和可见间切换并显示实际状态；不是导航器，切换显示方式不等于授予浏览权限。 | 未验收 |
| [`/computer`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L603) | 原生 · M4A | 会话权限 → 操作电脑 | 仅本会话启停，列出作用域和撤销入口；开启不代替实时人工授权，不支持或权限不足时明确阻断。 | 未验收 |
| [`/ssh`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L484) | 原生 · M4A | 扩展与能力 → 远程主机 | 列出配置来源，选择用户或项目范围后增删主机；不自动连接，不在聊天或日志显示凭据。 | 未验收 |

## 6. 工具、后台作业与扩展

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/tools`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L703) | 原生 · M2.5 | 概览 → 可用工具 | 列出对模型可见、可用但未激活的工具及挂载命令，标明来源。聊天里的「展开工具详情」另用折叠控件，不再占用此名称。 | 同名异义 |
| [`/force`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L95) · `/force:` | 不做 | 不指定下轮工具 | 不提供强制模型下一轮调用某工具的入口，别名也不执行。查看可用工具与逐次批准不受影响。 | 不适用 |
| [`/todo`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L438) | 原生 · M2.5 | 概览 → 任务清单 | 按阶段展开折叠，追加、编辑、开始、完成、放弃、删除；支持复制及 Markdown 导入导出，替换前预览，批量操作标明范围。 | 未验收 |
| [`/jobs`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L551) | 原生 · M2.5 | 概览 → 后台作业 | 列出本会话运行中和最近作业，可看完整脱敏命令；确认取消单项或全部，按实际结果逐项更新。 | 未验收 |
| [`/hub`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L772) · `/subagents` | 原生 · M2.5 | 概览 → 子代理 | 右栏区分运行中和已结束的子任务，点开看活动、日志及结果并跳回发起位置。M2.5 覆盖已有受管子任务，M4B 增加新编排产生的任务。 | 未验收 |
| [`/agents`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L750) | 原生 · M4A | 扩展与能力 → 代理配置 | 按代理设置模型、一次性交接和顾问，显示继承与覆盖；不改变正在查看的子任务身份。 | 未验收 |
| [`/extensions`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L743) · `/status` | 原生 · M4A | 扩展与能力 → 扩展状态 | 查看来源、加载状态、冲突、错误及可用操作；纯终端自定义组件标明不兼容，不伪造可用控件。 | 未验收 |
| [`/mcp`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L857) | 原生 · M4A | 扩展与能力 → MCP 服务 | 按范围增删、启停、测试、重连和重载；处理授权、重新授权、解除授权和被动请求，查看资源、提示、通知与帮助。运行外部程序前显示来源并确认。 | 未验收 |
| [`/plugins`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-marketplace.ts#L298) · `/plugin` | 原生 · M4A | 扩展与能力 → 已装插件 | 合并包管理器和市场来源，逐项启停，分清已设置与已加载；显示冲突或需重启。 | 未验收 |
| [`/marketplace`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-marketplace.ts#L219) | 原生 · M4A | 扩展与能力 → 插件市场 | 管理来源、刷新目录、浏览和搜索，安装、升级、卸载前展示版本、来源与风险；强制覆盖单独确认，结果可查。 | 未验收 |
| [`/reload-plugins`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-marketplace.ts#L363) | 原生 · M4A | 插件页 → 重新加载 | 列出技能、命令、代理和 MCP 的重载结果；扩展钩子与工具需重启时明确提示，不强杀运行中的会话。 | 未验收 |
| [`/skills`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-skills.ts#L104) | 原生 · M4A | 扩展与能力 → 技能 | 搜索、按范围与版本安装、查看和更新；审阅自动学习技能及来源，遗忘前确认，不默认信任项目内容。 | 未验收 |

## 7. 计划、目标和执行模式

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/plan`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L333) | 指令 · M4B | `/plan [任务]` 计划模式 | 可带任务进入，底栏亮起模式标记；主区逐段批注，底部锁定「实施此计划？」。可退回修改、取消或明确同意，不因生成计划自动执行。 | 未验收 |
| [`/plan-review`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L352) | 原生 · M4B | 计划卡 → 重新审阅 | 仅计划模式下重开最近方案，定位已有批注并继续审阅；无方案时说明原因。 | 未验收 |
| [`/btw`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L655) | 指令 · M4B | `/btw [问题]` 旁路快问 | 带问题打开右栏独立问答，不带问题浏览本会话旁路历史；可跳回发起位置，回答不写入主上下文。 | 未验收 |
| [`/goal`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L390) | 指令 · M4B | `/goal [目标或子操作]` 目标模式 | 查看、设置或替换目标，调整或关闭令牌预算，模式卡可暂停、恢复、放弃；显示剩余预算及停止原因。 | 未验收 |
| [`/guided-goal`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L414) | 指令 · M4B | `/guided-goal [初步目标]` 引导设定目标 | 输入粗略目标，主区逐轮澄清；先预览目标和预算，确认后才启用，取消不覆盖旧目标。 | 未验收 |
| [`/vibe`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L360) | 指令 · M4B | `/vibe [任务]` 协同执行模式 | 主会话只读，显示快速与高质量执行代理、任务分配、进度和产物；退出前说明仍在执行的工作，委托不继承额外权限。 | 未验收 |
| [`/precise`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L375) | 指令 · M4B | `/precise [任务]` 严格质检模式 | 开启后显示检查结论、续跑原因和次数，可停止；不得用自动续跑跨过审批、暂停或未知结果。 | 未验收 |
| [`/loop`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L422) | 指令 · M4B | `/loop [次数或时长] [条件] [任务]` 循环执行 | 填任务、次数或时长，可设继续或停止条件；先预览命令及权限，运行中显示轮次、条件结果和停止入口，条件执行失败即停。 | 未验收 |
| [`/pause`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L163) | 原生 · M4B | 运行区 → 暂停全部 | 暂停当前会话的主助手、子代理和顾问，区分正在暂停、已暂停与未能暂停；恢复后继续，不等同中止或暂停单项目标。 | 未验收 |
| [`/schedule`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L422) | 原生 · M4A | 左栏 → 定时任务 | 按时长、时刻或额度重置安排提示，预览会话与到期时间；可查看、修改、单项或全部取消，展示投递结果。导入和分叉带入的任务默认停用，须重新确认。 | 仅调度底座 |

## 8. 进阶任务、导出与分享

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/tan`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L663) | 指令 · M4B | `/tan <任务>` 旁支任务 | 填写独立任务和范围后启动完整后台代理；主区保留入口，子代理栏看进度和结果。与只问答的旁路快问区分。 | 未验收 |
| [`/omfg`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L671) | 指令 · M4B | `/omfg <反馈>` 将反馈变成规则 | 输入希望纠正的行为，预览生成的规则、触发条件、保存位置及影响；可编辑或放弃，确认才保存。 | 未验收 |
| [`/cleanse`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L679) | 指令 · M4B | `/cleanse [要求] [--all]` 诊断与修复 | 区分指定范围与全项目，先列诊断和并行分工，再确认修复；按任务查看变更、失败和复检，写入照常审批。 | 未验收 |
| [`/ratchet`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L619) | 指令 · M4B | `/ratchet [流程与目标]` 迭代评测 | 输入流程和目标，引导选择已有评测或建立新评测；确认预算与停止条件后启动，展示各轮得分、差异和停止入口。 | 未验收 |
| [`/security`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-modes.ts#L290) | 原生 · M4B | 项目菜单 → 安全报告 | 限定已授权项目，分开显示计划、执行状态与报告；可取消、查历史、导入导出、核验、对比和记录处置依据，敏感操作须单独授权。 | 未验收 |
| [`/export`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L206) | 原生 · M2.5 | 会话菜单 → 导出网页 | 选择主题与目标文件，预览脱敏范围，确认覆盖后导出 HTML；显示路径或失败原因，不自动上传。 | 未验收 |
| [`/dump`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L250) | 原生 · M2.5 | 会话菜单 → 导出诊断包 | 可复制脱敏会话、导出匿名包，或导出含子任务及请求摘要的诊断包；预览包含项与目标路径，确认后显示结果。不落原始敏感请求，不导出明文密钥。 | 未验收 |
| [`/share`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L298) | 原生 · M4A | 会话菜单 → 加密分享 | 先看接收服务、脱敏内容与裁剪提示；明确外发确认后生成链接，手动复制，提示持链接者可读。结果未知不再次上传。 | 未验收 |
| [`/copy`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L507) | 原生 · M2.5 | 消息菜单 → 复制 | 选文本、代码、命令或链接；会话文件菜单可复制本地工件目录路径。只复制所选内容，不自动执行命令。 | 未验收 |
| [`/open`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L536) | 原生 · M2.5 | 消息链接或会话菜单 → 打开最近链接 | 核对目标域名后用系统浏览器打开所选或最近网页链接；无可用链接时禁用，不将任意系统协议交给外部程序。 | 未验收 |

## 9. 应用操作与原定例外

| 上游主名 · 别名 | 决策 · 验收 | 桌面入口 | 操作与可观察结果 | M2 基础 |
|---|---|---|---|---|
| [`/hotkeys`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L696) | 原生 · M2.5 | 帮助 → 快捷键 | 按当前平台和焦点列出实际可用快捷键，可搜索并定位冲突；不展示仅终端有效的按键。 | 未验收 |
| [`/changelog`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-session.ts#L674) | 不做 | 不提供内核更新记录 | 不做查看全部或最近若干版本的命令或页面；设置仍显示实际受管版本。 | 不适用 |
| [`/debug`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L710) | 不做 | 不提供调试工具菜单 | 不开放上游调试子命令、原始请求或远程调试器。产品内既有错误提示和受控的诊断包导出不受影响。 | 不适用 |
| [`/quit`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L182) · `/q` | 原生 · M2.5 | 托盘 → 彻底退出 | 列出运行中任务及停止影响，确认后停止受管进程再退出；普通关窗只隐藏到托盘。 | 已有基础 |
| [`/exit`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L883) | 原生 · M2.5 | 与「彻底退出」共用 | 和托盘退出是同一动作，不增加第二个按钮。有未保存内容时允许取消退出，不把隐藏窗口当作成功。 | 已有基础 |
| [`/live`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L145) | 延期 | S1 后再定 | 候选：输入区启动语音或听写，先取得麦克风权限，持续显示录音指示和停止入口。 | 不适用 |
| [`/collab`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L320) | 延期 | S1 后再定 | 候选：主持人创建只读或互动邀请、查看参与人和连接状态、停止共享。 | 不适用 |
| [`/join`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L405) | 延期 | 随多人协作延期 | 候选：粘贴邀请，预览主机和权限，确认后进入访客视图。 | 不适用 |
| [`/leave`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-collaboration.ts#L435) | 延期 | 随多人协作延期 | 候选：访客确认断开并返回自己的会话，不终止主持人会话。 | 不适用 |
| [`/record`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-control.ts#L154) | 不做 | 终端 ANSI 录屏 | 依赖终端画面与回放格式，桌面不承诺录屏；导出会话网页不是录屏。 | 不适用 |
| [`/restart`](https://github.com/can1357/oh-my-pi/blob/f8e5b80af1229795be26731e0904864a0090f3de/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L888) | 不做 | 终端原位重启 | 不复刻终端启动参数和进程替换；内核需要重启时另走受管会话的安全重启，不冒充原命令。 | 不适用 |

### 跨入口验收样例

1. **窗口、账户、历史三种统计**：悬停环形微仪仍看当前会话摘要；点击后分别进入「上下文详情」和「账户额度」。前者按当前窗口分解，后者按供应商账户与额度窗口显示。换会话不串数；刷新失败保留上次时间并标过期。历史统计可下钻会话，不代替账户额度。没有单独的性能采样报告。
2. **不误发**：在欢迎页或运行中输入 `/context`、`/usage`、`/queue`、`/tools` 或 `/settings`，提示对应原生路径，不新增会话、消息或队列项。输入 `/force:read` 也不能绕过排除；`/trace` 无当前会话时给出原因。普通路径可按原文发送。
3. **运行中输入**：将默认设为插话，重开桌面后本次改为排队追问，下一次仍默认插话；反向也成立。发送时恰好结束、断线、切换会话均不丢草稿、不投递到其他轮次。已采纳消息不可撤销。
4. **只读、变更和失败**：查看重置权益不消耗次数；确认后失联不自动再消耗。只浏览历史树不回写文件；撤回冲突不截断对话。只看任务列表不取消作业。仅关闭窗口不等于彻底退出。
5. **模式与权限**：指令进入模式时显示底栏标记；与现有模式冲突时解释并让用户决定，不静默关闭。计划生成不等于批准实施，暂停目标不等于暂停全会话，已授权当前操作不等于授权子任务或下一次写入。

### 维护规则

升级受管内核时，按注册表复核新增、删除、别名、参数、子操作和行为差异，逐条更新决策、界面路径与验收归属。不能用总数相等代替逐名核对。各阶段在对应变更的验收记录中按主名登记真实场景、失败行为和截图；M4C 将记录与本表逐项对照，缺证据不得标成已交付。
