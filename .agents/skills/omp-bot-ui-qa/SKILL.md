---
name: omp-bot-ui-qa
description: >-
  Run real-device Windows UI screenshots (WebP), reusable full-flow E2E JSON
  assets, 12-dimension frontend fidelity reviews (non-pixel-level), and Clean
  rework loops (max 2 rounds) for omp-bot 4.0 UI slices. Skip for non-UI tasks.
---

# omp-bot 4.0 真机截图、全流程 E2E 与 UI 审核（L3.5 · 单一权威源）

## 1. 适用与豁免

- **必须执行**：涉及用户可见前端界面/交互变更的切片（`M1.*–M9.*` 对应 UI 项）。
- **直接豁免**：无可见 UI 变更的需求（如 `M0.1`、`M0.2` 离屏底座、纯 `crates/supervisor` / `crates/protocol` / `runtime/` / `scripts/` / 文档改动），在 `docs/acceptance.md` 标为 `不涉及 UI`。

## 2. 6 步 SOP

1. **以对应 HTML 原型为唯一基准（禁信原型目录静态图片）**：查阅 `docs/ui-spec.md`、`docs/acceptance.md` 与 `ui-reference/` 中对应切片的 **HTML 文件**（含关联 CSS/JS 及结构化源码 `theme-colors.json`、`.svg`、`.wgsl`）。必须同时**读 HTML/CSS/JS 源码**（结构、层级、Token、透明度、边框、泛光、阴影、过渡动效、`:hover`/`:active`/`:focus-visible`/`:disabled`）并**实时渲染该 HTML 查看视觉效果**（如通过 `browser` 子 Agent 或无头浏览器打开本地 `.html`；剥离 `.spec-bar` / `.spec-note` / `.review-rail`）。**`ui-reference/` 内的静态截图不是事实，严禁作为 UI 校对或还原基准**（例如 `catboy-*.png`、`scenery/preview/frames/*.png`、`scenery/rendered-1440p/*.png`、`M0-M1-baseline/**/*.png`、`M2-conversation/screenshots-*/*.png`）。若某入口 HTML 只是包裹静态图的画廊页（如 `00-brand-shell/welcome/index.html` 与 `scenery/preview/palette.html`），须改读复用外壳的真实 HTML 原型（如 `M2-conversation/m2-3/index.html`）及 `theme-colors.json`、`.svg`、`.wgsl`，并在报告中显式注明该缺口，禁止回退去对照静态图片。
2. **复用/编写全流程 E2E 资产**：每个波次/里程碑只维护 **1 个**端到端 `.agents/skills/omp-bot-ui-qa/e2e/<wave>_full_flow.json`（见 [e2e/README.md](./e2e/README.md)），严禁拆成多个碎脚本。纯代码级 L2 断言仍追加到对应 crate 唯一 `tests/suite/main.rs`。
3. **3 秒预检 + 单通道串行真窗采集（WebP）**：
   - **启动前预检**：先确认 `py -3 -X utf8 scripts/setup.py --check` 通过（`ui_probe.ps1` 也会自动拦截缺失的 `runtime/*/node_modules` 与 `pi_natives.*.node`）。跑真实模型前优先确认仓库根目录 `.env.local` 已填入 `KIMI_API_KEY`（无过期 OAuth 风险）；若只能走 `-SeedAuthFrom`，先确认源库凭据未过期且未被单次刷新令牌轮换失效，再启动分钟级采集。
   - 统一由 [scripts/ui_probe.ps1](./scripts/ui_probe.ps1) 执行（内置 Named Mutex、Per-Monitor V2 DPI、前台焦点守卫、先抓 raw PNG 收尾批量转 WebP、`finally` 必跑孤儿进程与临时目录清理）。
   - **真实模型与隔离限制**：优先选用上游已登记的 **`kimi-code/k3.2-flash`（思考强度保持默认）**，运行器支持 `-DefaultModel "kimi-code/k3.2-flash"` 注入 `OMP_DEFAULT_MODEL`（无配置时 `auth_bridge.ts` 回退取 `getAvailable("chat")[0]`；未授权或无效时 fail-closed 不静默换模）。`ui_probe.ps1` 支持 `-UseDotEnv` / `-EnvFile <path>`（经 `scripts/pack/auth_inject.py` 本地直读 `.env.local` / `.env` 中 `KIMI_API_KEY` 写入临时 `auth.db`，全程零回显不进对话上下文；`worker_client.rs` 已传 `--no-env-file` 阻断 Bun 自动加载 `.env.local`）。传入 `-SeedAuthFrom` 且未加 `-NoDotEnv` 时也会优先使用 `.env.local` / `.env` 中的 `KIMI_API_KEY` 替代易过期的 OAuth 行；未命中才退回只读拷入 `auth.db` + `-wal` + `-shm`。若 `auth_credentials` 行带 `salt IS NOT NULL`（密文），`credential-cipher.ts` 在 Windows 上会读取系统凭据保险库（`sh.omp.agent` / `credential-key`），**不得误称为纯临时目录完全隔离**；`finally` 仍必须无吞错销毁临时 `auth.db` 副本，零回写 `~/.omp/`。
   - **截图预算**：默认 `.webp`（`quality=92, method=6`，可选 `-Lossless`），每切片 `<= 6` 张、单张建议 `<= 300 KB`，重拍覆盖原文件，禁含凭据。
   - **已核实退出行为**：`PostMessageW(WM_CLOSE)` 在当前托盘配置下直接退出进程并清理子进程（不缩入托盘）。
4. **12 维前端还原审查（可并行蜂群）**：
   - 将真机 WebP 截图与**实时渲染的对应 HTML 原型及其源码**对照（**禁止对照 `ui-reference/` 静态图片**）；不做像素级 `px` / RGBA / SSIM 差分比对；按切片适用性逐项检查（未落地里程碑能力标 `N/A`，不得口头跳过或制造假 P1）：

| # | 维度 | 适用性 | 重点检验项 |
| --- | --- | --- | --- |
| 1 | 布局结构与响应式重排 | 每切片必检 | 无重叠/裁剪/越界/遮挡；`30 px` 全宽实底底栏（右侧空白）；`1280×820` 与 `640×480` 不坍塌；宽窗抽屉并排挤占 |
| 2 | UI 稿组件形态与还原度 | 每切片必检 | 不把复合卡片降级为文字横条；图标/按钮/层级对齐原稿；彻底剥离 `.spec-bar` / `.review-rail` |
| 3 | 材质、透明度、边框、泛光与景深 | 每切片必检（`spotlight` 随 M1/M2） | 透明度与毛玻璃层次、hairline 边框、泛光/内描边/Focus 外晕、阴影景深分离 |
| 4 | 过渡动效与着色器表现 | 随功能启用（欢迎页必检） | 柔显（`240/200 ms`）、自动收拢（`260 ms`）、呼吸/眨眼/风景着色器、按下微缩放过渡连贯；失焦停钟；统一动效无减弱开关 |
| 5 | 点击 / 按下交互与状态闭环 | 每切片必检 | 热区准确、`:active` 反馈可见、状态真实推进、审批 `500 ms` 防误触、只读/禁用态零副作用、防重 |
| 6 | Hover 交互与光标语义 | Hover 必检（`col-resize`/重试随 M2–M4） | 悬停变色/提亮/边框强化/图片放大 `1.075`、移出不粘滞、重试按钮悬停不误加紫框、光标形态语义正确 |
| 7 | 文字溢出、排版与字体回退 | 每切片必检 | 中文/长路径/长 URL/Token 省略或折行、行高不切字、`Geist`/`IoskeleyMono`/中文回退无方框、数字不抖动 |
| 8 | 居中、对齐与留白节奏 | 每切片必检 | 主视觉/弹窗/空态水平垂直居中、图标与文字基线齐平、内边距对称、多列对齐、留白协调 |
| 9 | 主题色板、对比度与高对比度兜底 | 色板每切片必检（`forced-colors` 接线后启用） | 浅色奶油/深色烟紫 + 7 景 Token 一致无散落硬编码错色、文字对比度充足、高对比度语义可读 |
| 10 | 键盘焦点、快捷键与可达性 | 每切片必检 | `:focus-visible` 清晰不被裁切、`Tab` 顺序合理、关闭浮层还焦、快捷键不冲突 |
| 11 | 边界态、空错态、只读态与中文文案 | 按切片态必检（`60 s` 连接行随 M2.4） | 未配置/空/加载/流式/断线/只读接管/错误提示；简体中文（技术标识符保留原文），无占位符或凭据泄露 |
| 12 | 层叠秩序、滚动条、DPI 与切态稳定性 | 每切片必检（`virtual_rows` 随 M2.5） | 浮层不被正文遮挡、无双滚动条、滚动锚点稳定、切页无白闪残影、`1x/1.25x/1.5x` SVG 与文本清晰 |

5. **Clean 修复闭环与返工熔断**：`P0 阻断` / `P1 必改` 必须修复并复拍复审清零，`P2 建议` 可记录不阻断。互不重叠文件可**并行蜂群修复**后统一重编、串行复拍、并行复审。**返工上限 2 轮**（Round 0 首拍 -> Round 1 -> Round 2）；若 Round 2 仍有 `P0/P1` 或**同一缺陷连续 2 次无明显改善**，立即熔断标 `待人工接管（已达返工上限）` 并附截图交人审。
6. **回填证据**：仅留最终 WebP 至 `docs/evidence/<milestone>/<slice>-<state>.webp`（`git add` 入库跟踪后合入），回填 `docs/acceptance.md` 第 6 列（`不涉及 UI` / `待验` / `待真机审核` / `整改中（P0/P1: N，第 R/2 轮）` / `待人工接管（已达返工上限）` / `UI 审核通过（Clean）`），确认 `omp-app=0, bun=0`。

## 3. 并行蜂群防冲突

- 同一桌面严禁并发运行多个 `ui_probe.ps1`（Named Mutex 也会强制拒绝）。
- 并行仅用于：截图完成后的多切片/多维度读图审查、互不重叠 `crates/app/src/` 文件的 Clean 修复。
