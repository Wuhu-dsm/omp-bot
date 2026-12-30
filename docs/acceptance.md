# 5.0 验收总表

[架构核查](architecture.md) · [路线图](proposals/5.0/roadmap.md) · [任务表](proposals/5.0/backlog.md) · [可执行规格](manual-acceptance/README.md) · [迁移对照](proposals/5.0/reuse.md)

## 产品功能

各里程碑按原编号登记决策、功能、Case 和证据。[实施顺序](proposals/5.0/roadmap.md#后续交付顺序)将 M5.1–M5.5 与 F15 统一安排在 M3.0.1 之后、M3.0.2 之前。旧工程证据随 `dev4.0` 保留。Windows 与 T30 按[交付范围](decisions.md#当前交付范围)分期执行。

| 阶段 | 当前结论 |
| --- | --- |
| [M0 上游和基础契约](acceptance/m0.md) | ✅ 原 macOS 单域工程候选通过。Windows、跨工作树和 LSP 专项待验。 |
| [M1 最小客户端与品牌壳层](acceptance/m1.md) | ✅ 原 macOS 工程候选通过。❌ L4 四项待用户确认。 |
| [M2 完整对话与输入](acceptance/m2.md) | ✅ 原 M2 工程验收通过。行内标签、液态玻璃与富文本修订已通过自动化与定向真窗复验。❌ 新包未做整轮 M2 真窗复验。中文输入法、跨屏 DPI 和高刷主观体验待人工确认。 |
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

## macOS @ 引用专项对照

基线 `39d7205`。Tern 1.0.7（e66a2e0）承载锁定 TUI，客户端用 Swift、公开 IPC、Server 与独立 Runner。两边使用 OMP 19.8.14、独立合成工作区、无认证回环，关闭预测。Tern 通过 `tern serve` 的控制接口操作，客户端通过 M63.2-05 实际选取、发送和重开。分支与标签同名，结尾的同文 Git URI 为手输。Tern 先按 Esc 收起该 URI 的自动补全，避免回车先确认并添加尾空格。

**客户端 SDK 用户消息与回环主正文** 两处逐字相同。下引为同一候选包内服务经公开 IPC 补全的实收记录，按库中 SDK 绑定替换测试 ID 后与 M63.2-05 的原生窗口用例相符。

~~~text
📎 Check @"中文 样例.md" ^validation/loopback session://01a2c35b-a6bc-74d3-acc1-e2153d6cc55f git://branch/topic/new git://tag/topic/new help://eval/browser ssh://demo-local/ @s:demo-key done git://branch/topic/new
~~~

**Tern SDK 用户消息** 对照两边已创建的源会话，分别验证各自绑定。只有源会话 UUID 不同，两条原文均无尾空格。

~~~text
📎 Check @"中文 样例.md" ^validation/loopback session://01a2c336-6c9b-75b3-a4e6-f159a3115066 git://branch/topic/new git://tag/topic/new help://eval/browser ssh://demo-local/ @s:demo-key done git://branch/topic/new
~~~

**Tern 模型实收** 主正文如下。另有文件内容块、日期和上下文提醒。客户端纯对话保留路径和别名，未上传文件、注册密钥、激活集成或创建子代理。不能据此把模型实收或富文本结构判为等同。

~~~text
📎 Check @"中文 样例.md" <MDL id="1" agent="m1" name="loopback"/> session://01a2c336-6c9b-75b3-a4e6-f159a3115066 git://branch/topic/new git://tag/topic/new help://eval/browser ssh://demo-local/ $$SEC1$$ done git://branch/topic/new
<SEC id="1" name="demo-key"/>
~~~

~~~text
<file path="中文 样例.md">
SYNTHETIC_CONTENT_429B
</file>
~~~

| 对象 | 原客户端缺口 | 本次对照 |
| --- | --- | --- |
| 文件 | 手扫目录、深层路径漏项，引用标点可能指向另一个文件 | 采用 SDK 的路径和引号，核对解析结果，支持继续进入目录。Tern 文件是普通文字，本端也将其作为整枚标签 |
| 模型 | 用展示名拼检索前缀，可能无法对应供应商 | 同一 SDK 选择器。模型名称由各自注册表提供。客户端按附图使用左侧名称及标识、右侧上下文和价格，指标取 SDK 候选。Tern 另有委派 ID，本端引用保留当前的会话模型 |
| 会话 | 必须核对标题与实际绑定 | 两端都引用真实源会话。客户端用已绑定 SDK ID 限定 SDK 的 URL 补全，不附带会话标题和内容 |
| Git | 手扫松散引用，漏工作树和打包分支 | 分支与标签的 URI 不同。Tern 发送时另把手输 URI 转成标签，客户端只标注明确选择的项 |
| 集成 | 固定空态 | 内置 Browser use 的 URI 相同。禁用工具的 Tern 有不可用提示，重开转为 URI，客户端保留引用标签 |
| SSH | 固定空态 | 同一工作区别名产生相同 URI。客户端排除个人配置、连接地址和凭据，不发起连接 |
| 密钥 | 手拼别名，无法保证与候选绑定 | 原文相同。Tern 另做秘密占位替换。客户端通过 SDK 规范命名或生成临时 ID，仅保留安全别名 |

Tern 选取后首次退格只删空格，第二次删标签，文件则只删右引号。客户端按本次要求把 SDK 补入的空格纳入标签，一次删除。已有邻接空白保留。修前复现了 Tab 换类后继续输入丢失分类、模型插入 `@m:loopback`、同文引用撤销错位及相邻图片丢绑定。追加反例复现了 Kimi 带档位的模型引用被误拒、会话标题截断半个表情，修后完整保留选择器与客户端标题。复验发现标签中的分隔空格在纯文字标题和历史搜索中丢失，已加入回归并修正。SDK 内部会话标题的 UTF-16 截断限制见规格。[M63.1-01、M63.2-01、05–09](manual-acceptance/m63.md) 和 [M64.1-02、04、09](manual-acceptance/m64.md) 覆盖选择、拒绝伪造或失效对象、送达、撤销、即时与重开回显。

**工程结果** 运行 `20261230-034552-17be6908ba`，源码 `fa1259c9df3b`，包 `74869b98f259`。`--milestone --target m2` 的 PR 阶段通过，Python 25 项、Bun 233 项、2723 条断言。早期 Swift 编译超时和候选变更后的中间构建失败均保留记录。签名验证和 L3 外部工作区自检通过。本次只做专项真窗复验，整轮 M2 的 L3.5a、L3.5b 仍有其他待验项，门禁状态 `incomplete`，不签收全量 M2。未运行真实模型或性能验收。

**独立真窗复验** 在同一受检包中用 Tab 和 Shift+Tab 遍历全部七类。首问没有历史和别名时显示空态。单击同名分支，再按一次退格，完整保留前文。通过回车选中中文空格文件和 SSH 别名。真窗确认 `Sample-Key` 使用 SDK 规范后的 `sample-key`，主标题、侧栏、会话列表和从侧栏重开均保留引用后的分隔空格。引用气泡点击预览本轮缺少真窗证据。以下三条真实窗口消息的 SDK 日志与回环主正文逐条相等，未发送密钥原值。

~~~text
请对照 git://branch/topic/new 与 @"中文 样例.md" 并检查 ssh://demo-local/ 配置。
继续核对 git://tag/topic/new 与 help://eval/browser 在 ^validation/loopback 中的说明。
延续 session://01a2c35c-8c26-76a2-b80b-b6fefffd8dc8 并使用别名 @s:sample-key 检查。
~~~

同批截图包括[模型名称、标识、上下文与价格](acceptance-assets/macos/m2/mentions-models.webp)、[同名 Git 分支与标签](acceptance-assets/macos/m2/mentions-tabs.webp)、[发送前的行内标签](acceptance-assets/macos/m2/mentions-draft.webp)、[同条消息气泡](acceptance-assets/macos/m2/mentions-bubble.webp)、[深色候选](acceptance-assets/macos/m2/mentions-dark.webp)、[风景背景与追问](acceptance-assets/macos/m2/mentions-rain.webp)、[会话和密钥回显](acceptance-assets/macos/m2/mentions-light-sessions.webp)。

### 按补图调整候选布局

签名候选 `20261230-043033-5d0dba238b`。源码 `bbc9c8509d4e`，包 `5f53b7dd0085`。候选在上方圆角玻璃内，下方独立控制区由长胶囊和六枚圆按钮组成。长胶囊随高亮项显示图标、名称和适用的 SDK 价格。点胶囊或按回车使用同一替换值，Tab 和 Shift+Tab 沿 SDK 分类顺序导航。弧边、图标、字色和间距沿用 catboy 组件。

修前断言复现没有下方独立控制区、640 × 480 pt 首问字标过小和窄窗侧栏重开失焦。错误横幅与长草稿同时出现的反例保留原输入高度断言。最终包的 PR 阶段通过 25 项 Python、233 项 Bun 和 2723 条断言，外部工作区自检通过。包内经公开 IPC 核对七类引用，客户端提交文本、SDK 日志和回环正文逐字一致。将真实绑定的测试会话 ID 对齐后，与原 Tern SDK 日志逐字一致。供应商正文的行为差异见上节。

最终包独立真窗复验使用无认证回环。640 × 480 pt 下托盘从空稿到打开、换类、关闭候选的顶边恒为 212 pt，正常首问为猫咪字标保留 44 pt。鼠标和无障碍按压两次从窄窗侧栏重开历史，收起后都可直接键入 @。气泡标签打开原生只读文件引用预览，Esc 和关闭按钮均归还焦点。SDK 和唯一回环请求正文均为 `请查看 @"中文 样例.md" 内容。`，会话完成，文件内容未发送。采集后停止服务并清理隔离域。整轮 M2 的其他真窗及发包项沿用待验状态。

- [模型候选与圆形分类按钮](acceptance-assets/macos/m2/mentions-rail-models.webp)和[追问中的多行候选及高亮联动](acceptance-assets/macos/m2/mentions-rail-follow.webp)采用 1160 × 760 pt 浅色窗口。价格为回环合成值。
- [窄窗欢迎页](acceptance-assets/macos/m2/mentions-rail-welcome.webp)和[从侧栏重开的窄窗追问](acceptance-assets/macos/m2/mentions-rail-narrow.webp)采用 640 × 480 pt 深色窗口。
- [气泡的原生只读文件引用预览](acceptance-assets/macos/m2/mentions-rail-preview.webp)。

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
