# omp-bot 桌面 UI 参考资源（按阶段汇总 · 最新版）

本目录按阶段归集现行设计稿和历史交接包中的有效版本。打开 [index.html](index.html) 可以浏览全部阶段入口。原型只用于评审，客户端代码不直接引用这里的资产。

**[十一景交互原型](00-brand-shell/scenery/preview/games.html)**　按 `G` 选景，`1` 至 `4` 直达四款游戏。按 `F` 隐藏工作台，`E` 触发彩蛋。可直接查看[会话与透明双栏](00-brand-shell/scenery/preview/games.html?view=chat#toussaint)或阅读[互动说明、取景资料与提示词](00-brand-shell/scenery/preview/game/README.md)。

> 动工与核图纪律仍以 `docs/ui-spec.md` 为准：严禁把原型里的画廊包装页或 `.spec-bar` 评审栏当作产品画面。

## 目录结构

| 目录 | 阶段与范围 | 入口与说明 |
| --- | --- | --- |
| `00-brand-shell/` | 品牌壳层、Catboy 欢迎页、三款图标、七景定稿与四款游戏草案、配色与字体 | [欢迎页预览](00-brand-shell/welcome/index.html) · [图标总览](00-brand-shell/icons/catboy-icons.png) · [十一景配色预览](00-brand-shell/scenery/preview/palette.html) · [色值 JSON](00-brand-shell/theme-colors.json) |
| `M0-M1-baseline/` | Rune `fe9b5cfd` 升级后离屏基准帧与 G-SDK 端到端帧 | `post-rune/dark/`、`post-rune/light/`、`e2e/` |
| `M2-conversation/` | M2.2–M2.7 完整对话与输入体验（R2 + R8） | [M2 总入口](M2-conversation/m2/index.html) · [M2.2 R2](M2-conversation/m2-2/index.html) · [M2.3–M2.7 R8](M2-conversation/m2-3/index.html) · [M2 决议](M2-conversation/m2-ui-decisions.md)（HTML 直接按代码块组件渲染，已移除 R9 预览卡） |
| `M3-tools/` | M3.1–M3.5 完整工具与交互定稿 | [M3.1 R3 布局](M3-tools/m3-1-tool-stream/signed-r3.html) · [M3.1 R4 柔显](M3-tools/m3-1-tool-stream/index.html) · [M3.2 R2 审阅](M3-tools/m3-2-resource-review/signed-r2.html) · [M3.3 R2 审批](M3-tools/m3-3-approval/index.html) · [M3.4 R2 表单](M3-tools/m3-4-ask-forms/signed-r2.html) · [M3.5 R3 计划](M3-tools/m3-5-plan-review/signed-r3.html) · [M3 决议](M3-tools/m3-ui-decisions.md) |
| `M4-workbench/` | M4.1–M4.6 完整会话与工作台定稿 | [M4.1 R1 草稿](M4-workbench/m4-1-workspace-r1-draft/index.html)（R6 见决议） · M4.2 A 见决议 · [M4.3 B](M4-workbench/m4-3-session-tree/signed-b.html) · [M4.4 A](M4-workbench/m4-4-multi-window/signed-a.html) · [M4.5 A](M4-workbench/m4-5-context/signed-a.html) · [M4.6 A](M4-workbench/m4-6-memory-export/signed-a.html) · [M4 决议](M4-workbench/m4-ui-decisions.md) |
| `M5-setup-draft/` | M5.1 模型首配与账号（现存草案） | [M5.1 草案](M5-setup-draft/m5-1-onboarding/index.html) |

## 说明

- 已剔除被覆盖的历史版本（如旧版 M2 R2 分片、M3.2 R1、M3.3 R1、M3.4 R1、M3.5 R2、旧版 `d1fca94`/`5dd6fce` 源码快照、上一代 `previous-rune-5200024` 背景与 `dev` 早期实验页）。
- M4.1 R6 与 M4.2 A 的签收 HTML 在现有本地存档中缺失，最终规范以 [M4 决议](M4-workbench/m4-ui-decisions.md) 为准。
- [MANIFEST.json](MANIFEST.json) 记录阶段目录内的来源与 SHA-256 校验值。
