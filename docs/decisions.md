# 用户决策（4.0）

本文件汇总已拍板的产品、界面、架构与治理决策。未在此变更的排除项不得擅自加入实现。

## 1. 架构与治理（4.0 重建裁决）

| 主题 | 决策 | 说明 |
| --- | --- | --- |
| 目标架构 | **4.0 单体原生 Rust 进程 + 零修改双模 Bun Worker** | 主程序为原生 Rust 进程，内部拆分 `crates/supervisor`、`crates/protocol` 与 `crates/app`（[技术架构](architecture.md)）。后台通过 `runtime/omp-compat/` 与 `runtime/omp-worker/` 驱动双模 Bun Worker 池（`FullRepo` 单仓全能模式 + `BatchWorktree` `spawns: ""` 批处理工作树模式），并直接复用上游 `__omp_worker_daemon` 14 个共享模块。 |
| OMP 对齐基线 | **`vendor/oh-my-pi` 纯只读锁定于 `upstream/main`** | 子模块锁定 `3766207235cff9469925705895436938820722e6`（`19.8.14` + Merge PR `#24243`）。**0 个修改的上游源码文件**、**0 个 `.patch` 文件**、**0 个本地超前提交**（详见 [Fork 台账](fork-ledger.md)）。所有兼容性垫片外置于 `runtime/omp-compat/` 与 `runtime/omp-worker/`。 |
| Rune 框架基线 | **对齐 `anomalyco/rune` 最新 `dev` HEAD** | 桌面 UI 锁定 `anomalyco/rune` 最新已验证 `dev` 版本（Edition 2024），启用 `rune-kit` / `rune-kit-core`、`El::virtual_rows`、`rune-edit`、`rune-headless`、`rune-url` 与 `procwatch`（版本与 Cargo 特性矩阵见 [技术选型](tech-selection.md)）。 |
| Supervisor 解耦与 MTP 读平面 | **`crates/supervisor` 无 Rune 依赖 + `winsqlite3.dll` MTP** | `crates/supervisor` 严禁依赖 `rune`、`rune-*` 或 `procwatch`，通过 `SupervisorFrontendBoundary` trait / 本地 IPC 与 `crates/app` 解耦。冷切与列表读平面通过 `libloading` 动态加载系统 `winsqlite3.dll`（WAL + 预处理语句缓存）实现 `< 16 ms` SQLite MTP 投影查询，`--locked --offline` 编译零 C 工具链依赖。 |
| Bot 扩展接缝 | **保留 3 处零成本接缝，本期零 Bot 实现** | 本期不实现任何 Bot 业务，仅在底座保留：（1）`crates/supervisor` 无 Rune 依赖边界；（2）`ApprovalArbiter` 审批仲裁边界（含 `500 ms` 可见防误触与 `SwitchGate` 校验）；（3）`SessionStartMeta` 可选会话启动元数据（本地桌面启动为 `None`）。 |
| 门禁与测试体系 | **L1–L4 分层验证 + L3.5 真机 UI 审核 + 唯一 `scripts/gate.py` + 原型先行门禁** | 自动化侧含 L1 单测、L2 离屏 UI、L3 硬封顶 `<= 3` 条冒烟与隔离基准；可见 UI 切片合入前经 L3.5 `omp-bot-ui-qa` 真机 WebP 审核（非像素级比对、全流程 E2E 资产复用、返工上限 2 轮熔断交人审、细则见 [.agents/skills/omp-bot-ui-qa/SKILL.md](../.agents/skills/omp-bot-ui-qa/SKILL.md)）；L4 留给用户终验。`scripts/gate.py` 提供 `--fast` / `--pr` / `--milestone` 三档校验（见 [测试规格与门禁](testing.md)）。强制执行 **HTML + JS 原型先行门禁**（见 [UI 规格](ui-spec.md)）。 |
| 便携打包临时鉴权注入 | **暂定默认注入 `.env.local` 中的 `xai` / `xai-oauth` / `kimi-code` 凭据，长期默认模型为 `kimi-code/k3.2-flash`（2026-12-26）** | 在 M5.1/M5.2 供应商与模型配置界面落地前，所有便携包构建统一经 `bun run package:portable`（`scripts/pack/package_portable.py` + `scripts/pack/auth_inject.py`）本地读取 `KIMI_API_KEY`、`XAI_OAUTH_TOKEN`、`XAI_API_KEY`（优先级：`--no-auth` / `--no-kimi-auth` > `--env-file` / `.env`+`.env.local` > 环境同名变量（仅在 dotenv 为空时回退），缺失即 fail-closed 报错），将全部已配置项写入 `dist/<pkg>/data/agent/auth.db` 的无加密 `api_key` 行。长期默认 `OMP_DEFAULT_MODEL` 与 L3.5 真机模型均为 `kimi-code/k3.2-flash`（可用 `--default-model` 覆盖；注：`scripts/pack/auth_inject.py` 当前优先级代码仍为 `xai-oauth > xai > kimi-code`，开工实现时同步更新）。模板见 `.env.example`（推荐复制为 `.env.local`；`worker_client.rs` 启用 `--no-env-file` 防 Bun 自动加载）。严禁将 `.env`、`.env.local`、`dist/` 或任何凭据提交入库，也严禁让 AI Agent 直接读取明文 `.env`；待 M5.1/M5.2 支持配置功能后移除此临时默认注入。 |
| M0–M9 验收状态 | **全部清零重置（`待验`）** | 放弃全部历史 2.0 验收记录与证据，M0–M9 按 4.0 架构、4.0 基准与新门禁从头验收（详见 [功能验收表](acceptance.md)）。 |

## 2. 桌面技术栈、品牌与动效

- **技术栈**：当前桌面交付目标为 Windows（**Rust + Rune**），简体中文界面，技术标识符保留原文；主工作台禁止 Electron、wry、CEF 及 Web 前端依赖（macOS 仅在 `crates/app/src/webview.rs` 预留 `WKWebView` 骨架，不做全栈承诺）。
- **统一动效**：桌面使用统一动效，运行时不跟随系统减弱动效，不提供对应开关或设置。
- **Catboy 品牌与图标**：欢迎页采用浅色奶油 / 深色烟紫配色，保留场景着色、呼吸与眨眼动效，省略 `omp-bot` 文字。底部状态栏全宽 `30 px` 实底，左侧仅用量与内存，右侧空白无入口。图标三件套：`18 pt` 左上角主题着色猫脸（点击返回欢迎页）、彩色透明圆角桌面/窗口多尺寸 ICO、简化描边托盘 ICO。
- **M2.2–M2.7 设计基线**：以本地原型 `ui-reference/M2-conversation/m2-3/index.html`（R8 最终稿，全阶段总览见 `ui-reference/index.html`）为准。M2.2（`ui-reference/M2-conversation/m2-2/index.html`）与 R8 冲突处统一采用 R8，未冲突的 R2 预测/引用细节继续适用。
- **M2–M3 范围补充（2026-12-26）**：M2.2 全量实现不删减（含本机单词预测守护进程与退出清理；整句预测默认关闭、可显式开启）；M2.3 麦克风按钮留原型外观与禁用提示（归属 M8.3）；M2.4 SVG 代码块支持「预览 / 代码」切换渲染，默认预览；M3.1 原型已设计的工具做精修卡片，其余走默认 8 类 `RenderBlock` 折叠卡。（注：M1 按会话 ID 隔离草稿已于提交 `75c7354` 落地。）

## 3. M2.4/M2.5 系统原生 WebView 抽屉边界（2026-12-26）

本节为双平台原生 WebView 抽屉的唯一权威规则（主工作台仍保持纯 Rust + Rune，零禁用 crate）：

- **双平台策略**：Windows 动态加载系统 Edge WebView2 Runtime（COM，零新增 crate、禁 `webview2loader.dll`）；macOS 预留 `#[cfg(target_os = "macos")]` 原生 `WKWebView` 骨架（当前仅 Windows 实测，未在 macOS 编译或真机验证）。
- **直接打开与静态资源**：外链（`http`/`https`）、本地 `.html` 及 `local://` HTML 超链接点击后直接打开右侧抽屉 WebView 渲染，无二次确认弹窗（非 HTML 的 `local://` 走原生 Rune 阅读抽屉）。目标静态资源（CSS/JS/图片/字体）按只读方式提供，允许内联 `<script>` 与 `<style>`。
- **Sandbox、CDP 与零宿主底线**：使用独立临时用户数据目录（关闭/退出即清理）；通过 sandbox 与 CDP（`CallDevToolsProtocolMethod`，不开 DevTools UI 窗口）控制隔离，不做过多前置拦截校验，但坚守零宿主 IPC 与零凭据暴露，继续禁用 `AddHostObjectToScript`、`add_WebMessageReceived`、`PostWebMessageAsJson`、`PostWebMessageAsString`、`SetVirtualHostNameToFolderMapping`、`webview2loader.dll` 及 COM 虚表槽位 `34/35/36/37/49/50`，并阻断路径穿越及 `.env*` / `auth.db` / `~/.omp` 读取。
- **实现前核验项**：`CallDevToolsProtocolMethod`、`add_WebResourceRequested` 与 `AddWebResourceRequestedFilter` 的精确 COM vtable 索引须在编写 `crates/app/src/webview.rs` 前对照官方 `WebView2.h` 实证，避免调用错槽或误触静态禁槽。

## 4. 明确排除与不做清单

| 范围 | 裁决 | 备注 |
| --- | --- | --- |
| Vim / Emacs 编辑键位 | 不做（2026-12-20） | 常规键位与中文 IME 保持完整。 |
| `/copy` 选择器浮层 | 不做 | 保留常规跨屏文本选择和复制。 |
| `/open` 命令 | 不做 | 外链、本地 `.html` 与 `local://` HTML 超链接点击直接走右侧抽屉 WebView（见第 3 节）。 |
| 暂停投递 / 继续发送队列按钮 | 不做 | 队列行仅保留提前发送、编辑、撤回 3 个动作。 |
| R9 HTML 预览卡与 HTML 离线沙箱 | 不做（2026-12-25；2026-12-26 再次确认） | HTML 围栏与裸 HTML 文档统一按普通 `html` 代码块渲染；超链接打开方式见第 3 节。 |
| `omp predict` 引擎对比页 | 不做桌面 UI | 仅保留 CLI 入口；整句预测默认关闭（`composer.predictions: false`，可显式开启）；M2.2 本机单词预测守护进程照常实现。 |
| 提权 `PresentMon` / ETW 性能门禁 | 永久不作门禁（2026-12-22） | 仅作可选专项诊断；正式与日常内存严格分列 `WorkingSetPrivate`、`PrivateUsage`、`WorkingSet` 三列。 |
| 移动端（Flutter）与多网关 | 暂不纳入 M0–M9 | 移动端已选定 Flutter，多网关待后续扩展。 |
| `/wrapped` 年度回顾 | 不做（2026-12-25） | 上游已移除，已从 M8（原 M8.7）正式移出并排除。 |
