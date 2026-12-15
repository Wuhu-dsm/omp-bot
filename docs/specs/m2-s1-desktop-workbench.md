# M2-S1 技术与交互规格：Electron 桌面壳与核心对话工作台闭环

> **状态**：逐项原型审阅中（已完成 2/9 项：第 1 项顶栏、第 2 项左侧栏与全局底部状态栏已通过；待审阅第 3–9 项后放行编码）  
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
   - 技术栈：**React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand + `@tanstack/react-virtual`**；
   - 视觉继承 `s1-prototype` 深色曜石（`#070708`）/ 浅色纯白（`#ffffff`）双主题、顶部 2px OMP 三段棱镜流光（`#f84fcc` / `#9362f4` / `#00dbe4`），**保留深色欢迎页 WebGL2 月面粒子与 π 雕塑**；
   - **零空壳按钮原则**：不渲染右侧抽屉，不渲染 M3–M6 占位入口（定时任务、扩展与能力、事件与能力图鉴、外部终端导入、Git 工作树分支切换等）。
3. **自定义无边框顶栏（✅ 第 1 项已通过）**：
   - 纯平一体 `38px` 无竖分割线，顶部保留 2px 棱镜流光；
   - 左区：`π` 图标（回欢迎页）+ 折叠/展开左侧栏双态无箭头图标（展开实心左条 / 收起空心线框，`Ctrl+B`）+ 全局搜索放大镜（`Ctrl+K`），无前进/后退按钮、无版本徽标；
   - 中区：纯文本 `项目名 / 会话标题`（无 PID/状态徽标），空白区拖拽、双击最大化；
   - 右区：深浅主题切换 SVG 图标 + Windows 11 矢量线条窗口控制（最小化 / 最大化还原 / 关闭），无后台待确认胶囊。
4. **左侧栏与全局底部状态栏（✅ 第 2 项已通过）**：
   - 严格消费 [ui-design-tokens.md](./ui-design-tokens.md) 设计 Token（克制中性灰阶、字重 450/500、标题右边缘平滑渐隐）；
   - 顶部仅保留单枚全宽柔和 `＋ 新建会话` 药丸按钮；
   - `置顶` 与 `项目` 清晰分组（置顶项不重复出现在项目组内，项目头无行尾计数与 `＋` 按钮），左栏底部提供「添加工作区」（原生目录选择弹窗）与「设置」；
   - **三态主题色指示灯**（`7px` 实心圆点 + 柔光外环）：运行青灯（`--status-active`）、后台待确认琥珀灯（`--status-attention`，安静提示且不抢焦点）、**冷态休眠紫灰主题灯（`--status-idle`）**；
   - **悬停信息气泡与 `⋮` 操作菜单**：悬停行右侧隐藏时间露出圆形 `⋮` 按钮并在左栏右侧浮出完整信息气泡卡片（完整标题 / 项目 / 更新时间 / 内核态）；点击 `⋮` 展开分组操作菜单（重命名、置顶/取消置顶 `Alt+Shift+P`、复制会话路径、休眠内核释放内存、从列表隐藏）；
   - **全局底部状态栏（`26px` 全宽贯穿窗口底部）**：左段展示活跃内核数（如 `内核 2 / 6`，点击打开内核管理与手动休眠弹窗）与冷态数（`冷态 N`），预留后续配额指标位；右段展示当前发送快捷键与运行中发送模式快捷入口。
4. **欢迎页 / 新建会话态**：
   - WebGL2 月面粒子背景 + 居中 π 雕塑与 `omp-bot` 字标；
   - 工作区目录选择器（下拉已记录项目 + 「选择其他目录…」原生弹窗）；
   - 首条任务输入器（含双级模型/思考档位选择），发送首条消息时才按需激活该目录的编译态 Worker。
5. **中央对话流与基础工具卡片**：
   - 32 ms 帧窗口事件批处理，虚拟滚动自动吸底（用户手动上滚立即解除吸底，底部出现「回到底部」胶囊）；
   - Markdown + 代码高亮、Thinking 计时折叠卡；
   - **基础工具卡片**（`read` / `write` / `edit` / `bash` + 其余工具通用兜底卡）：
     - **执行中**：默认折叠为单行活态摘要（青色脉冲点 + 工具名徽标 + 目标路径/命令摘要，点击随时展开实时输出）；
     - **成功完成**：保持单行完成态（绿色勾选 + 工具名 + 摘要，点击可展开参数与输出）；
     - **执行失败**：**自动展开并标红**，高亮报错摘要。
   - 单轮状态/指标条（耗时、输入/输出 Token、费用估算）。
6. **输入器（Composer）与运行中队列**：
   - 默认 **`Enter` 发送 / `Shift+Enter` 换行**（IME 中文输入法组字期间 `isComposing` 不触发发送）；可在设置中切换为 `Ctrl+Enter` 发送；
   - **运行中发送**：默认走 **Steer（插话引导）**，可在设置中一键切换默认行为为 **Follow-up（排队续跑）**；发送后在输入框上方以轻量「待发队列胶囊」展示（标明「插话」或「排队」），支持单条撤回；
   - 提供停止按钮与「空输入框按 `Esc`」中断当前流式运行；
   - **模型与思考档位双级选择器**：直连当前 Worker `session.list_models`（冷态使用最近缓存列表），主菜单按 Provider 分组 + 搜索过滤，次级浮层选择思考档位（低 / 中 / 高 / 极高）。
7. **停驻交互区（Pinned Dock）与跨 Tab 不抢焦点**：
   - 所有阻塞交互（`extension_ui_request` 审批确认 / Ask 单选与自定义回复 / HTML 表单 / 文本输入，以及 `WORKER_CRASHED_UNKNOWN_OUTCOME` 断连写保护提示）统一平滑升起停驻在**输入框正上方**，不弹出全屏遮罩挡住对话记录；
   - 当**后台非当前 Tab** 收到阻塞交互请求时，当前页面仅在顶栏右侧出现轻提醒胶囊（如「`[项目/会话]` 等待你的确认」），**绝不抢占当前输入焦点**，点击胶囊直接定位切换。
8. **精简设置弹窗（仅包含 M2-S1 真实生效的 3 项偏好）**：
   - 外观主题：深色曜石 / 浅色纯白；
   - 发送快捷键：`Enter 发送` / `Ctrl+Enter 发送`；
   - 运行中发送默认模式：`插话引导 (Steer)` / `排队续跑 (Follow-up)`。

### 1.2 明确留待 M2-S2 及后续里程碑的内容（本切片不做）
- ❌ Top 12 专项工具精修卡片（`read` 连续折叠分组、可视化 Diff 视图、`computer` 截图卡、`ast_grep`/`lsp`/`task`/`todo`/`web_search` 专用卡）→ 留 **M2-S2**；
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
| 后台 Tab 待处理交互提醒 | 渲染层 `useTabStore`（派生自 `pendingUiByTab`） | 仅维护非当前激活 Tab 的 `pendingUi`，点击顶栏胶囊仅切 Tab，自动到达时不抢焦点 |
| 本地偏好（主题、发送键、Steer/Follow-up 默认值、收藏工作区） | 主进程 `preferences.ts` | 落盘于 Electron `app.getPath("userData")/preferences.json`，启动同步注入 |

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

1. **冷态首屏 0 Worker**：启动桌面端进入欢迎页，左栏自动聚合本地历史会话并按项目折叠分组，底部内核胶囊显示 `0 活跃内核`，`Ctrl+K` 检索中文正文毫秒级命中；
2. **原生选目录 + 真模型流式对话**：通过原生弹窗选择项目目录，在欢迎页选择真实可用模型并发送提示词，按需拉起编译态 `omp-bot-worker.exe`（`< 1.2 s`），流畅输出 Thinking 折叠块与 Markdown 回复；
3. **基础工具卡全状态**：触发 `read` / `bash` 工具，验证执行中单行脉冲摘要、点击展开实时输出、成功收起、失败自动展开标红；
4. **运行中 Steer / 停止中断**：流式输出期间输入新指令验证 Steer 队列与撤回；空输入框按 `Esc` 或点击停止按钮正常中止；
5. **停驻交互卡与后台不抢焦点**：触发 `ui_request`（确认/选择/输入）在输入框正上方停驻展示并正常回传 Worker；后台 Tab 触发待确认时仅顶栏轻提醒、不抢焦点；
6. **优雅退出零残留**：关闭桌面窗口时主进程调用 `host.dispose()`，所有编译态 Worker 进程 0 残留；
7. **视觉实景截图交付**：提供深色欢迎页、深色对话+停驻卡、浅色主题+模型选择器、设置/搜索弹窗的真实 Electron/浏览器实景截图，以及 `arch:guard` + `typecheck` + 单测全绿。
