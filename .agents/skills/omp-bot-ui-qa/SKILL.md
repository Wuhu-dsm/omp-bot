---
name: omp-bot-ui-qa
description: >-
  Run dual-track real-device Windows UI verification (L3.5a deterministic
  --inspect-socket + Loopback SSE, L3.5b real-model kimi-code/k3.2-flash smoke),
  reusable E2E JSON assets, WebP capture, 12-dimension prototype review, and
  independent defect reporting (max 2 rework rounds). Skip for non-UI tasks.
---

# omp-bot 真窗验收

遵守[独立 QA 权限](../../agents/omp-bot-ui-qa.md)。非可见变更免产品 UI 审核。验证运行器自身时只报告实际行为，不能签收产品。使用[现有运行器和动作手册](e2e/README.md)，同一桌面串行，独立 D 盘临时目录，禁交叉读写。先核对构建、依赖和对应[验收规格](../../../docs/manual-acceptance/README.md)。

## 按阶段选择

- **L3.5a** 在可见 UI 合入前使用 `cargo build -p omp-app --features qa-tooling --locked --offline`，以 Rune inspect + 本地 Loopback 验证分配给真窗的行为。语义定位、条件等待、SLA、只读 SQL、哨兵次数、日志和退出清理都按对应步骤核对。仅等待后可点不能证明提前点击被拦。跨章节影响不明或里程碑收口跑完整流程。禁止接入真实凭据。
- **L3.5b** 里程碑收口及发包前使用通过内嵌 Loopback 的实际 release 便携包，禁开 `qa-tooling`。实模只跑 1–2 句，检查冷启、鉴权、流式、日志与退出。优先 `kimi-code/k3.2-flash`，其次 `xai-oauth/grok-4.6`、`xai/grok-4.6`。`-UseDotEnv` 只将本地 `.env.local` 的 `KIMI_API_KEY` 注入临时 `auth.db`，零回显。仅无该文件时可显式 `-SeedAuthFrom` 只读复制源库连同 `-wal` / `-shm`，密文行可能依赖 Windows 凭据保险库。严禁回写 `~/.omp/`。退出必须销毁临时库。

## 视觉审核

核对[矩阵](../../../docs/ui-spec.md)与已确认 HTML 的源码、CSS/JS 和实时渲染，剥离说明层。画廊页改查复用外壳的真实原型并注明缺口。禁以静态参考图或 RGBA/SSIM 差分作结论。逐项检查适用维度，仅展开缺陷和未覆盖项。

| # | 维度 | 适用性 | 重点检验项 |
| --- | --- | --- | --- |
| 1 | 布局结构与响应式重排 | 每切片必检 | 无重叠/裁剪/越界/遮挡，`30 px` 全宽实底底栏（右侧空白），`1280×820` 与 `640×480` 不坍塌，宽窗抽屉并排挤占 |
| 2 | UI 稿组件形态与还原度 | 每切片必检 | 不把复合卡片降级为文字横条，图标/按钮/层级对齐原稿，彻底剥离 `.spec-bar` / `.review-rail` |
| 3 | 材质、透明度、边框、泛光与景深 | 每切片必检（`spotlight` 随 M1/M2） | 透明度与毛玻璃层次、hairline 边框、泛光/内描边/Focus 外晕、阴影景深分离 |
| 4 | 过渡动效与着色器表现 | 随功能启用（欢迎页必检） | 柔显（`240/200 ms`）、自动收拢（`260 ms`）、呼吸/眨眼/风景着色器、按下微缩放过渡连贯，失焦停钟，统一动效无减弱开关 |
| 5 | 点击 / 按下交互与状态闭环 | 每切片必检 | 热区准确、`:active` 反馈可见、状态真实推进、审批 `500 ms` 防误触、只读/禁用态零副作用、防重 |
| 6 | Hover 交互与光标语义 | Hover 必检（`col-resize`/重试随 M2–M4） | 悬停变色/提亮/边框强化/图片放大 `1.075`、移出不粘滞、重试按钮悬停不误加紫框、光标形态语义正确 |
| 7 | 文字溢出、排版与字体回退 | 每切片必检 | 中文/长路径/长 URL/Token 省略或折行、行高不切字、`Geist`/`IoskeleyMono`/中文回退无方框、数字不抖动 |
| 8 | 居中、对齐与留白节奏 | 每切片必检 | 主视觉/弹窗/空态水平垂直居中、图标与文字基线齐平、内边距对称、多列对齐、留白协调 |
| 9 | 主题色板、对比度与高对比度兜底 | 色板每切片必检（`forced-colors` 接线后启用） | 浅色奶油/深色烟紫 + 已确认场景的 Token 一致无散落硬编码错色、文字对比度充足、高对比度语义可读 |
| 10 | 键盘焦点、快捷键与可达性 | 每切片必检 | `:focus-visible` 清晰不被裁切、`Tab` 顺序合理、关闭浮层还焦、快捷键不冲突 |
| 11 | 边界态、空错态、只读态与中文文案 | 按切片态必检（`60 s` 连接行随 M2.4） | 未配置/空/加载/流式/断线/只读接管/错误提示，简体中文（技术标识符保留原文），无占位符或凭据泄露 |
| 12 | 层叠秩序、滚动条、DPI 与切态稳定性 | 每切片必检（`virtual_rows` 随 M2.5） | 浮层不被正文遮挡、无双滚动条、滚动锚点稳定、切页无白闪残影、`1x/1.25x/1.5x` SVG 与文本清晰 |

## 回传

按角色约定返回范围和结果。正式证据每切片选至多 6 张无凭据 WebP（建议单张 ≤300 KB），放 `docs/evidence/<milestone>/`。首个失败点、必要脱敏画面与复现条件保留后清理。清理、日志、截图失败均不能判通过。验证资产修改后重验相应路径。主 Agent 汇总，L4 只引用用户原记录。
