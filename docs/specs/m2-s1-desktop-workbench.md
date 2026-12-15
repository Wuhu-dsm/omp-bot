# M2-S1 技术与交互规格：Electron 桌面壳与核心对话工作台闭环

> **评审进度 9/9（2026-12-16）**　顶栏、左侧栏与全局底部状态栏、欢迎页与新建会话输入器、中央对话流、基础工具卡片、全局搜索、资源占用、设置面板、[运行中队列与停驻交互（第二版）](./m2-s1-review/dock.md)均已通过。M2-S1 的原型与交互已确认，可按本规格进入正式前端实现。桌面端与真实 Worker 的联调及交付验收仍需单独完成。
> **前置基线**：
> - 架构路线图：[desktop-architecture-and-roadmap-v1.md](../plans/desktop-architecture-and-roadmap-v1.md)
> - M1 控制面规格与实测：[m1-host-control-plane.md](./m1-host-control-plane.md)
> - UI 设计 Token 契约：[ui-design-tokens.md](./ui-design-tokens.md)
> - 当期交互原型：[prototypes/m2-s1-prototype/index.html](../../prototypes/m2-s1-prototype/index.html)

---

## 1. M2-S1 范围与明确不做清单

### 1.1 本切片（M2-S1）交付目标
在 M1 `@omp-bot/host-core` + 编译态单文件 `omp-bot-worker.exe` 之上，打通 Windows x64 Electron 桌面端首条端到端真模型对话与工具交互闭环：
1. **Electron 桌面主进程与安全预加载桥（`apps/desktop`）**：
   - 主进程直接持有 `HostControlFacade`（来自 `@omp-bot/host-core`），经 `contextBridge` 向渲染层暴露强类型 `window.ompDesktop` API；
   - 自定义无边框主窗口（保留 Windows 窗口拖拽、双击最大化、系统边缘贴靠与最小化/最大化/关闭按钮）；
   - 原生系统目录选择弹窗（`dialog.showOpenDialog`）用于添加工作区目录；
   - 渲染层零 Node 权限（`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`）。
2. **渲染层技术栈与视觉基调**：
   - 渲染层使用 **React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand + `@tanstack/react-virtual`**。
   - 通用组件采用 **shadcn/ui（Radix UI 版）**，轻消息使用 **Sonner**。Tooltip、Message、菜单、弹窗等由项目按[双主题规范](./ui-design-tokens.md)统一封装，业务页面只调用项目组件。
   - 正式端流式回复与历史 Markdown 统一由 **Streamdown** 渲染，代码高亮使用 **`@streamdown/code`（Shiki）**。渲染与复制规则见[中央对话流](./m2-s1-review/stream.md)。
   - 视觉继承 `s1-prototype` 深色曜石（`#070708`）/ 浅色纯白（`#ffffff`）双主题、顶部 2px OMP 三段棱镜流光（`#f84fcc` / `#9362f4` / `#00dbe4`），**保留深色欢迎页 WebGL2 月面粒子与 π 雕塑**；
   - 只显示可操作的入口。第 5 项允许从工具记录打开右侧只读文件和差异预览。通用工作台抽屉、定时任务、扩展与能力、外部终端导入等后续入口仍不展示。第 3 项原型展示的目标与权限选择仅用于评审，不授予系统权限或执行 Git 写入。
3. **自定义无边框顶栏（✅ 第 1 项已通过）**：
   - 纯平一体 `38px` 无竖分割线，顶部保留 2px 棱镜流光；
   - 左区：`π` 图标（回欢迎页）+ 折叠/展开左侧栏双态无箭头图标（展开实心左条 / 收起空心线框，`Ctrl+B`）+ 全局搜索放大镜（`Ctrl+K`），无前进/后退按钮、无版本徽标；
   - **[全局搜索](./m2-s1-review/search.md)（✅ 第 6 项已通过，2026-12-16）**　默认分组展示快捷操作、最近会话和最近文件。支持切换搜索范围、按项目筛选、正文命中高亮、键盘跨组选择，以及打开会话、只读文件预览和定位设置项。
   - 中区：纯文本 `项目名 / 会话标题`（无 PID/状态徽标），空白区拖拽、双击最大化；
   - 右区：深浅主题切换 SVG 图标 + Windows 11 矢量线条窗口控制（最小化 / 最大化还原 / 关闭），无后台待确认胶囊。
4. **左侧栏与全局底部状态栏（✅ 第 2 项已通过）**：
   - 严格消费 [ui-design-tokens.md](./ui-design-tokens.md) 设计 Token（克制中性灰阶、字重 450/500、标题右边缘平滑渐隐）；
   - 顶部仅保留单枚全宽柔和 `＋ 新建会话` 药丸按钮；
   - `置顶` 与 `项目` 清晰分组（置顶项不重复出现在项目组内，项目头无行尾计数与 `＋` 按钮），左栏底部提供「添加工作区」（原生目录选择弹窗）与「设置」；
   - **三态主题色指示灯**（`7px` 实心圆点 + 柔光外环）：运行青灯（`--status-active`）、后台待确认琥珀灯（`--status-attention`，安静提示且不抢焦点）、**冷态休眠紫灰主题灯（`--status-idle`）**；
   - **悬停信息气泡与 `⋮` 操作菜单**：悬停行右侧隐藏时间露出圆形 `⋮` 按钮并在左栏右侧浮出完整信息气泡卡片（完整标题 / 项目 / 更新时间 / 内核态）；点击 `⋮` 展开分组操作菜单（重命名、置顶/取消置顶 `Alt+Shift+P`、复制会话路径、休眠内核释放内存、从列表隐藏）；
   - **全局底部状态栏（`26px` 全宽贯穿窗口底部）**：左段展示应用内存占整机物理内存的百分比，点击查看[资源占用](./m2-s1-review/pool.md)（✅ 第 7 项已通过，2026-12-16）。浮层只读，按会话内核、工作台和辅助进程列出内存与进程号。右段展示当前发送快捷键与运行中发送模式快捷入口。
5. **欢迎页 / 新建会话态与输入器（✅ 第 3 项已通过，2026-12-15）**
   - 保留深色 WebGL2 月面、浅色纯白和主区域居中的 π 雕塑与字标。输入器在主区底部居中，上沿从左至右为主机、项目、分支与工作树。进入对话后固定目标，仅保留共享的正文与工具栏。
   - 项目菜单按主机列出可搜索的项目，提供打开本机目录与「不选项目」。无项目、普通文件夹隐藏整个分支入口。Git 项目按分支、新建独立工作树、已有工作树分组展示，勾选当前项，换目标清除上个目录的分支和工作树选择。
   - 占位文案为「描述你的任务…」。左下角添加文件、选择模型与思考等级，右下角选择权限、查看上下文用量，最右侧只保留一个圆形主按钮。空闲时无内容禁用发送，有文字或附件时启用。运行中空稿显示停止，有内容时切换为插话或排队发送。支持多文件添加与单个移除。使用已设发送键，中文组字期间不发送。正式版首条发送才启动对应内核。
   - 点击工具栏模型入口先打开单面板，上行展示当前模型和提供商，下面直接调整思考等级。低、中、高、极高四档可拖动、点选或用方向键调节，立即回显到工具栏，支持恢复当前模型的默认等级。不支持推理的模型隐藏滑杆并说明原因。
   - 滑块在「低」和「极高」分别贴合轨道左右圆端，不露出多余底色。「高」和「极高」的已填充部分有光点向滑块流动，极高档稍快。降至中低档时光点立即消失。深浅主题均需验证两端位置与动效范围，系统开启减少动态效果时保留静态滑轨与等级提示。
   - 仅点击当前模型行才在原面板切换到列表。第一行是返回按钮和按 `ModelSummary[].provider` 生成的横向标签，默认「全部」，第二行搜索提供商、模型名或 ID。切换标签保留搜索词，悬停仅高亮。点击模型立即应用并返回等级面板。返回或 Esc 不切模型，面板外点击收起。模型及等级记忆按提供商和模型 ID 的组合隔离。
   - 由新建页管理目标和未发草稿，已有会话各自持有草稿、附件、权限、模型与按模型记忆的等级。切换模型、主题和菜单不重建输入框。提交时锁定目标并将本条消息带入对应项目，不能跳转至固定样例会话。
   - 验收覆盖深浅色、收起侧栏、宽度 850px 及以下、非 Git 目录、无项目、分支与工作树切换、提供商标签与搜索组合过滤、拖动和键盘调档、切回模型恢复等级、附件移除、权限与上下文、首条发送及会话切换。
   - 浏览器原型默认使用本地样例，可选只读本机预览加载当前仓库和已配置提供商的离线模型摘要。主机切换、工作树创建、权限和用量均为页面内演示；不连接远端、不上传文件、不执行模型请求或改写仓库。
6. **中央对话流与基础工具卡片**：
   - 32 ms 帧窗口事件批处理，虚拟滚动自动吸底（用户手动上滚立即解除吸底，底部出现「回到底部」胶囊）；
   - **[中央对话流](./m2-s1-review/stream.md)（✅ 第 4 项已通过，2026-12-16）**　用户气泡靠右。任务清单与阶段摘要仅在工作期间显示，思考阶段只显示状态和计时。输出正文前撤下过程区。支持 Markdown、多语言代码高亮和逐块复制。
   - 正文与工具交替时，保留已输出的正文，按事件顺序将工具行插在调用位置，按 `toolCallId` 原位更新。一次 `agent_start` 至 `agent_end` 可跨多个 `turn_end`。仅在整轮结束后展示一份用时与操作栏，点击用时回看执行记录。
   - **[基础工具卡片](./m2-s1-review/tools.md)（✅ 第 5 项已通过，2026-12-16）**　沿用对话流的无边框活动行。已确认读取、写入、编辑、命令与代码执行四类，其他工具另议。
     - `read` 显示动作、类型图标、文件名与行范围。点击文件在右侧预览并定位。 `write` 和 `edit` 显示可独立点击的文件名和增删行数，分别打开文件与本次差异。
     - `bash` 与 `eval` 首行展示任务摘要，展开查看命令或代码及输出。完成后以图标区分成功与失败，返回退出码时在摘要旁显示 `Exit N`。Bash 展开区用 xterm.js 只读解析流式与静态输出，交互式 PTY 仍在后续阶段。
     - 每类工具都有执行中动效、完成态和失败提示。整轮完成和回看沿用第 4 项的事件边界。
   - 回复底部展示输入与输出词元、费用估算、复制、点赞、点踩与分支操作。反馈与分支属于原型内存演示，正式会话树和分支仍保留原里程碑。
7. **输入器（Composer）与运行中队列**（[第 9 项第二版](./m2-s1-review/dock.md)，✅ 已通过，2026-12-16）
   - 默认 **`Enter` 发送 / `Shift+Enter` 换行**（IME 中文输入法组字期间 `isComposing` 不触发发送）；可在设置中切换为 `Ctrl+Enter` 发送；
   - 运行中发送默认使用插话（`steer`），可在设置切换为排队（`followUp`）。输入框上方的待发消息区显示条数及发送时机。尚未交付的消息可修改时机、编辑或撤回。
   - 空稿时可点同一个主按钮或按 `Esc` 停止本轮。空稿 `Enter` 不触发停止，组字、菜单和卡内输入优先处理自己的按键。
   - **模型与思考等级面板**：欢迎页与会话共用第 3 项的单面板。正式版从当前 Worker 的 `session.list_models` 获取目录，冷态使用最近缓存列表。
8. **停驻交互区（Pinned Dock）与跨 Tab 不抢焦点**（[第 9 项第二版](./m2-s1-review/dock.md)，✅ 已通过，2026-12-16）
   - 所有阻塞交互（`extension_ui_request` 命令审批 / Ask 单题与多题、单选与多选、行内自定义回复 / HTML 表单 / 文本输入，以及 `WORKER_CRASHED_UNKNOWN_OUTCOME` 断连写保护提示）一次只展示一张卡片，按到达顺序处理。从上到下依次为当前请求、待发消息和输入框。回答提交后在对话流逐题回显，交互详情见[第 9 项](./m2-s1-review/dock.md)。
   - 后台会话收到请求时不切换会话、不改变焦点、阅读位置及选区。侧栏会话行亮琥珀灯，项目折叠时在项目行提示，侧栏收起时在侧栏开关上提示。
9. **[设置面板](./m2-s1-review/settings.md)（✅ 第 8 项已通过，2026-12-16）**：
   - 左栏可搜索设置并切换常规、外观和快捷键。右侧按组显示主题预览卡、分段控件及快捷键说明。选择即时生效，底栏和全局搜索可直达对应设置。
   - 外观主题：深色曜石 / 浅色纯白；
   - 发送快捷键：`Enter 发送` / `Ctrl+Enter 发送`；
   - 运行中发送默认模式：`插话引导 (Steer)` / `排队续跑 (Follow-up)`。

### 1.2 明确留待 M2-S2 及后续里程碑的内容（本切片不做）
- ❌ 连续读取分组、跨文件变更审阅、`computer` 截图卡、`ast_grep`/`lsp`/`task`/`todo`/`web_search` 等专项卡留 **M2-S2**。单次写入和编辑的只读差异预览属于本项。
- ❌ KaTeX / Mermaid 渲染、图片粘贴、大文本折叠芯片、冷态 `@` 文件补全、`!`/`!!` 本地 Bash、95 条 Slash 路由拦截表、OAuth 登录弹窗 → 留 **M2-S2**；
- ❌ 右侧抽屉、交互 Bash PTY（`xterm.js`）、Plan Mode 审批流、Settings 全量 Schema 中心、Session Tree/Fork/Rewind、Git/文件树/WebView → 留 **M3–M5**。

---

## 2. 模块划分与单向依赖边界

```text
apps/desktop/
├── src/
│   ├── main/                 # Electron 主进程（唯一可导入 @omp-bot/host-core）
│   │   ├── index.ts          # 窗口生命周期、无边框控制、崩溃清理 dispose()
│   │   ├── ipc-handlers.ts   # 注册强类型 IPC 通道并转发 HostControlEvent
│   │   └── preferences.ts    # 本地用户偏好与自定义工作区列表持久化（JSON）
│   ├── preload/
│   │   └── index.ts          # contextBridge 暴露受限 window.ompDesktop 契约
│   └── renderer/             # React 19 + Tailwind v4 + Zustand（零 Node / 零 @oh-my-pi/*）
│       ├── styles/           # 双主题 CSS Tokens + Tailwind v4 入口
│       ├── store/            # Zustand 状态切片（sessions / tabs / ui-prefs / runtime）
│       ├── components/       # TitleBar / Sidebar / WelcomeStage / ChatStream / ToolCard / PinnedDock / Composer / ModelPicker / SearchModal / SettingsModal / PoolModal
│       │   ├── ui/           # 按需引入的 shadcn/ui 源码和项目主题封装，统一导出通用组件与 message
│       │   └── markdown/     # MarkdownBody 适配 Streamdown，复用 ui/ 控件，不持有会话状态
│       └── effects/          # 欢迎页 WebGL2 月面粒子与 π 雕塑 React 包装
```

- 严格遵守 `AGENTS.md`：单文件 ≤ 400 行、全中文界面文案、所有接口与公开对象字段中文 TSDoc、`arch-guard.ts` 扩展覆盖 `apps/desktop/src/**/*.ts(x)`（禁止任何 `@oh-my-pi/*` 导入，禁止 `renderer/` 导入 `@omp-bot/host-core` 或 Node 模块）。

---

## 3. 状态所有者矩阵

| 状态 | 唯一所有者 | 一致性规则 |
|---|---|---|
| 活跃/休眠 Tab 生命周期、Worker PID、写者锁与崩溃隔离 | 主进程 `HostControlFacade` | 主进程唯一真相源，变更通过 `host:event` 推送到渲染层，渲染层不自行伪造 `ready` 状态 |
| 冷态历史目录、正文搜索结果与会话记录读取 | 主进程 `ColdReadService` | 仅经 IPC 只读查询，冷态切看历史会话不拉起 Worker；用户发新消息时再触发 `activateTab` |
| 流式增量文本、Thinking 文本、工具流式输出缓冲 | 渲染层 `useRuntimeStore`（32 ms 合批器） | 高频 `message_update` / `tool_execution_update` 先入 JS 环形队列，按 32 ms 帧节拍批量合入 Zustand |
| 待发 Steer/Follow-up 队列与输入框草稿 | 渲染层 `useTabStore`（按 `tabId` 隔离） | 切换 Tab 保留各会话草稿；入队后等待 Worker 受理/消费，支持单条撤回 |
| 后台 Tab 待处理交互提醒 | 渲染层 `useTabStore`（派生自 `pendingUiByTab`） | 按会话保存未决请求，按侧栏展开状态显示后台提醒。切换至该会话展示队首请求，切换本身不消耗请求 |
| 本地偏好（主题、发送键、Steer/Follow-up 默认值、收藏工作区） | 主进程 `preferences.ts` | 落盘于 Electron `app.getPath("userData")/preferences.json`，启动同步注入 |
| 窗口内的提示与轻消息 | 渲染层每个窗口根节点的 `TooltipProvider` 与 `Toaster` | 共享提示延迟与消息队列，跟随工作台主题。切换主题不重新挂载，临时消息不持久化 |

---

## 4. IPC 契约摘要（`window.ompDesktop`）

| 分组 | 方法 | 说明 |
|---|---|---|
| 窗口控制 | `window.minimize()` / `toggleMaximize()` / `close()` / `isMaximized()` | 自定义无边框顶栏控制与最大化状态订阅 |
| 工作区与冷读 | `cold.listSessions()` / `cold.searchSessions(query)` / `cold.readTranscript(path)` / `workspace.pickDirectory()` | 0 Worker 冷态浏览、正文检索与原生目录弹窗 |
| 会话池与对话 | `host.registerTab(input)` / `activateTab(tabId)` / `sleepTab(tabId)` / `closeTab(tabId)` / `listTabs()` / `sendCommand(tabId, cmd)` / `respondUi(reqId, epoch, res)` | 1:1 直连 M1 `HostControlFacade` |
| 偏好持久化 | `prefs.get()` / `prefs.update(patch)` | 读写主题、发送键、运行中发送模式与已添加工作区 |
| 实时事件流 | `host.onEvent(cb)` | 订阅 `tab_status` / `worker_event` / `ui_request` / `tab_crashed` |

---

## 5. 验收场景（M2-S1 交付门禁）

1. **冷态首屏 0 Worker**：启动桌面端进入欢迎页，左栏自动聚合本地历史会话并按项目折叠分组，底栏按工作台及辅助进程实际内存计入用量，资源列表无会话内核，`Ctrl+K` 检索中文正文毫秒级命中；
2. **原生选目录 + 真模型流式对话**：通过原生弹窗选择项目目录，在欢迎页选择真实可用模型并发送提示词，按需拉起编译态 `omp-bot-worker.exe`（`< 1.2 s`），验证多次工具调用与正文顺序、最终正文不残留阶段摘要、完成后按用时回看以及 Markdown 回复。
3. **基础工具卡全状态**：检查四类工具的执行与完成状态、读取范围、写入与编辑的文件和差异双入口、命令与代码摘要、输出、退出码及未返回退出码时的表现。按[第 5 项场景](./m2-s1-review/tools.md)核对两种主题和窄窗。
4. **运行中 Steer / 停止中断**：流式输出期间输入新指令验证 Steer 队列与撤回；空输入框按 `Esc` 或点击停止按钮正常中止；
5. **停驻交互卡与后台不抢焦点**　按[第 9 项](./m2-s1-review/dock.md)验证请求卡、待发消息、输入框的顺序。连续触发 `ui_request` 时逐项展示并向对应 Worker 回传答复。检查会话行、折叠项目和侧栏开关的提醒，确认后台请求不改变焦点、选区或阅读位置。
6. **优雅退出零残留**：关闭桌面窗口时主进程调用 `host.dispose()`，所有编译态 Worker 进程 0 残留；
7. **视觉实景截图交付**：提供深色欢迎页、深色对话+停驻卡、浅色主题+模型选择器、设置/搜索弹窗的真实 Electron/浏览器实景截图，以及 `arch:guard` + `typecheck` + 单测全绿。
8. **Markdown 与系统组件**　对照[对话流](./m2-s1-review/stream.md)检查流式和历史正文、离线高亮与复制范围。按[双主题规范](./ui-design-tokens.md)检查 Tooltip、Message、菜单和弹窗，留存深浅主题实景截图。
