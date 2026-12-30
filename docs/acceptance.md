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

## macOS 滚动与切换专项

基线 `b6918bd2100e`，保留原有两景和排版改动。最终复验包含同期的 GlassKit 变更。核对了同一源码与规格下的 macOS arm64 M2 门禁 `20261230-162210-94d88d5b95`，源码 `8ed7a87c7dc0`，规格 `2de9bb5ba21e`。按[滚动与切换回归](testing.md#macos-滚动和切换回归)检查，修前失败摘录和读取样本保留在 `out/gate/20261230-162313-b5b95c0621/observations/`。

| 复现动作 | 修前观察 | 同一动作复验 |
| --- | --- | --- |
| M57.1-05，960 pt 窗口折展面板，再加开阅读抽屉切换左栏 | 一次滑动改写未变正文 6 次。初修仍漏掉抽屉跨过并排宽度下限的组合，实测改写 8 次 | ✅ 各方向单次至多 1 次。窄列中途反向 0 次。输入保护、选区、阅读锚点均保留 |
| M57.2-02、03，反向滚动气泡和行内代码 | 刚移出视口就销毁，再入屏重建 | ✅ 重入复用原视图且坐标对齐。每类离屏缓存至多 8 个 |
| M56.1-05，同轮连续改右栏边界和阅读遮罩 | 暂停动效时收到 4 次重绘请求 | ✅ 取最终参数请求 1 次。重复赋值 0 次。计数范围仅限该轮布局 |
| M57.2-06、M65.1-01，连续回复与万条历史 | 首段可见增量触发整窗布局，在视口外追加消息也会重排正在阅读的历史 | ✅ 连续增量局部更新，未变的阅读区重排 0 次。跨 103 条复制、可见更正、回底跟随均通过 |
| M55.1-03、05，延迟焦点回执 | 任务读取串行等待。初修复核还发现终态事件能让会话提前就绪 | ✅ 编辑权确认后同时等待任务和焦点回执，撤权后保持只读。终态刷新合并到焦点确认后重查。旧页晚到未覆盖新页 |

- **切换耗时**　计时客户端的 OmpClient 源码与最终复验版本相同。同一隔离 Server 上用回环生成两个一问一答的会话，Runner 空闲退出后按修前、修后、修后、修前顺序交替测量，每组预热 10 次再计 100 次。各 200 次，从调用 `DesktopSession.select` 到历史就绪，单位毫秒。按最近秩取 P50 为 0.415 → 0.406，P95 为 0.501 → 0.604，最大值 1.566 → 1.190。逐次核对选中会话、正文和可发送状态，模型请求共 2 次。P95 增加，无法据此认定切换稳定提速。初修的独立样本最大值曾从 6.731 升至 13.536，最慢耗时仍有波动。该测量不含窗口绘制。
- **门禁首错**　`20261230-161408-9ffc027c42` 中 `editor.complete` 和 `runs.submit` 分别在工作区引用、附件拒收用例触发 5 秒超时。保留原超时和断言，独立复测两项 56 个断言均通过，耗时各 1.59 秒和 0.72 秒。同版本 `20261230-161918-af6bd6ba51` 重跑时上述两项通过，M62.1-05 在文件切换间隙返回 `ENOENT`，M64.1-10 的图文发送连接断开。两项单独复测 86 个断言通过。上述两轮均为玻璃组件合入前的源码 `510e89197b10`，各有 2 项失败，未计作通过。超时与断连原因未证实。
- **执行与边界**　✅ Python 26 项、Bun 234 项、2726 个断言通过，含 Swift 原生离屏、Metal 像素和真实 IPC 回环。M55.2-01、02 覆盖重连和审批切回，M57.3-01、02 及 M62.1-07 覆盖重开、冷读和流式增量。该候选的 macOS 应用构建、外部工作区自检和候选一致性均通过。保留 `Workspace.swift` 528 行告警。❌ 里程碑仍为 `incomplete`，未验 L3.5a 真窗、L3.5b 正式包及 L4 高刷体验，未执行完整 T30 或 Windows 测试。
- **独立提交复验**　从基线单独提取滚动与切换改动，排除同期的两景与 GlassKit 外观变更。macOS arm64 PR 门禁 `20261230-171711-9042c10ef6`，源码 `c7e4d3aeb167`，规格 `3c0307a820c2`。Python 26 项、Bun 234 项、2726 个断言通过。已核对 15 个相关用例。保留 `Workspace.swift` 522 行告警，独立版本仍待真窗与高刷复验。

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
