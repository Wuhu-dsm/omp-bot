---
name: omp-bot-ui-qa
description: >-
  Run dual-track real-device Windows UI verification (L3.5a deterministic
  --inspect-socket + Loopback SSE, L3.5b real-model kimi-code/k3.2-flash smoke),
  reusable E2E JSON assets, WebP capture, 12-dimension prototype review, and
  independent defect reporting (max 2 rework rounds). Skip for non-UI tasks.
---

# omp-bot 4.0 真机截图、双轨 E2E 与 UI 审核（L3.5a / L3.5b · 单一权威源）

## 1. 适用、豁免与职责分离

- **必须执行**：涉及用户可见前端界面/交互变更的切片（`M1.*–M9.*` 对应 UI 项）。
- **直接豁免**：无可见 UI 变更的需求（如 `M0.1`、`M0.2` 离屏底座、纯 `crates/supervisor` / `crates/protocol` / `runtime/` / `scripts/` / 文档改动），在 `docs/acceptance.md` 标为 `不涉及 UI`。
- **独立验真与改删分离（硬红线）**：`omp-bot-ui-qa` **仅作为独立验收与取证者**。允许修改 `.agents/skills/omp-bot-ui-qa/` E2E/探针资产、`docs/evidence/` WebP 截图及 `docs/acceptance.md` QA 列，**严禁直接修改 `crates/` 或 `runtime/` 业务源码**；发现缺陷一律附 `file:line` 与截图报回主开发 Agent 修复后再复验（返工上限 **2 轮**，同缺陷连续 2 次无改善提前熔断交人审）。

## 2. 双轨 L3.5 流程（L3.5a 主力真窗 + L3.5b 实模冒烟）

### 轨道 A：L3.5a 确定性真窗全流程 E2E（每次可见 UI 切片必跑）
1. **构建与启动**：使用 `cargo build -p omp-app --features qa-tooling --locked --offline`（启用 Rune 第一方 `--inspect-socket`，正式发布包不开启该特性）。
2. **驱动器**：调用 [ui_probe.ps1](./scripts/ui_probe.ps1)（配合 [inspect_socket.ps1](./scripts/inspect_socket.ps1)），传 `-UseInspectSocket -LoopbackLlm -TempBase <非系统盘临时目录>` 驱动 `.agents/skills/omp-bot-ui-qa/e2e/<wave>_full_flow.json`。
3. **强制断言**：
   - 使用语义 `.key(...)` 与确定性条件等待（`inspect_wait` / `inspect_action` / `inspect_input` / `inspect_find` / `inspect_a11y` / `inspect_resize` / `inspect_snap`），**禁止脆弱 `rx/ry` 坐标与 `wait_ms: 12000` 盲等**；
   - 覆盖 `docs/manual-acceptance/m<N>.md` 对应切片的全部 `L3.5a` 条目（含 `>= 2` 轮超 160 字+思考回复、`A -> B -> A` 纯只读切换、`< 1 s` 流式中断、真实 `bash` 审批 `500 ms` 守卫 + 拒绝零副作用 + 放行 1 次、冷启 `宿主 待机`）；
   - 必须通过 `assert_mtp_sql`（只读查 `mtp.db` 校验条目与零 `asst-*` 占位）、`assert_clean_logs`（核验进程 `stderr` 与 `$OMP_BOT_HOME/logs/worker.log` 无 panic/fatal、零本地控制类 `[slow-rpc]` 如 `open_session`/`evict_cold`/`probe_auth`/`abort_turn`/`resolve_approval`，且 `$OMP_BOT_HOME/.omp/logs/*.log` 零 `Session lease request timed out` / `Cannot find module` / `Usage: bun runtime/omp-worker`）、`assert_sentinel` 及 SLA `max_ms` 耗时校验。

### 轨道 B：L3.5b 真实模型便携包冒烟（里程碑收口 / 发包前必跑）
1. **对象**：正式 release 便携包 `omp-app.exe`（不启用 `qa-tooling`，经 `bun run package:portable` 构建并已通过嵌入式 Loopback 自检）。
2. **模型与隔离**：优先使用 **`kimi-code/k3.2-flash`**（`-UseDotEnv` 本地直读 `.env.local` 中 `KIMI_API_KEY` 写入临时 `auth.db`，零回显；无 `.env.local` 时才可显式传 `-SeedAuthFrom` 只读拷贝并销毁；`finally` 必删临时 `auth.db`，零回写 `~/.omp/`；若源库含 `salt IS NOT NULL` 密文行会调用 Windows 系统凭据保险库，不得误称为纯目录隔离）。
3. **范围**：仅跑 1–2 句实模冷启/流式/优雅退出冒烟 + `assert_clean_logs` + `verify_clean_exit`（`omp-app=0, bun=0`），验证真实 HTTPS/鉴权/线上 SSE 协议兼容，不再用实模跑海量长回归。

## 3. 6 步 SOP

1. **以对应 HTML 原型为唯一基准（禁信原型目录静态图片）**：查阅 `docs/ui-spec.md`、`docs/acceptance.md` 与 `ui-reference/` 中对应切片的 **HTML 文件**（含 CSS/JS、`theme-colors.json`、`.svg`、`.wgsl`）。必须同时**读 HTML/CSS/JS 源码**并**实时渲染该 HTML 查看视觉效果**（剥离 `.spec-bar` / `.spec-note` / `.review-rail`）。**`ui-reference/` 内的静态截图不是事实，严禁作为校对基准**。若入口 HTML 仅为画廊页（如 `00-brand-shell/welcome/index.html`、`scenery/preview/palette.html`），改读复用外壳的真实 HTML 原型（如 `M2-conversation/m2-3/index.html`）并在报告注明缺口。
2. **复用全流程 E2E 资产**：每个里程碑只维护 **1 个** `.agents/skills/omp-bot-ui-qa/e2e/<wave>_full_flow.json`（见 [e2e/README.md](./e2e/README.md)），并与 `docs/manual-acceptance/m<N>.md` 1:1 追溯。
3. **3 秒预检 + 单通道串行采集（WebP）**：确认 `py -3 -X utf8 scripts/setup.py --check` 通过；`ui_probe.ps1` 内置 Named Mutex、Per-Monitor V2 DPI、`-TempBase` 磁盘隔离、`RedirectStandardError`、`quality=92, method=6`（每切片 `<= 6` 张、单张建议 `<= 300 KB`，禁含凭据）与 `finally` 孤儿清理。
4. **12 维前端还原审查（可并行蜂群读图）**：对照真机 WebP 截图与实时渲染 HTML 原型及其源码（不做像素级 RGBA/SSIM 差分；未落地里程碑标 `N/A`）：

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

5. **缺陷回传与 Clean 复验（禁自改业务代码）**：出现 `P0 阻断` / `P1 必改` 时，整理缺陷清单（维度、文件定位或行为现象、截图路径）报回主开发 Agent 修复；待主开发 Agent 修复并过 `L2/L2.5` 后，再由本 QA 执行复拍复审（上限 2 轮，第 2 轮仍未过或同缺陷 2 次无改善即熔断标 `待人工接管（已达返工上限）`）。
6. **回填证据**：仅留最终 WebP 至 `docs/evidence/<milestone>/<slice>-<state>.webp`（`git add` 入库跟踪后合入），回填 `docs/acceptance.md` 第 6 列，确认 `omp-app=0, bun=0`。

## 4. 并行防冲突

- 同一桌面严禁并发运行多个 `ui_probe.ps1`（Named Mutex 也会强制拒绝）。
- 仅在截图完成后可并行执行多切片/多维度的只读读图审查；禁止 QA 与主开发 Agent 在未同步重编的情况下交叉读写同一临时目录。
