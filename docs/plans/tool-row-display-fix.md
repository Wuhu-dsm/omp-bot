# 工具行展示修复计划

> **现行裁定**：读取行当前代码是图标在前，见 `apps/desktop/src/renderer/stream/read-row.tsx`。下文「修复 2」要把顺序改成动作在前，该计划未按原文落地；不要为对齐去改代码。样式文件 `stream/tool-row.css`、`stream/stream.css` 已不存在，现行样式在同目录 `*.styles.ts`。

涉及两项改动：英文工具意图被过滤、读取行图标位置。

## 前置事实

- 英文意图被丢弃的判定在 `apps/desktop/src/renderer/stream/tool-data.ts` 的 `safeIntent`：正则要求首字符为汉字，后续只允许汉字、`a-z`、数字和少量中文标点；长度上限 40 字符。
- 当前 HEAD 源码中，读取行的 DOM 顺序在 `apps/desktop/src/renderer/stream/read-row.tsx`：`图标 → 动作（读取了） → 文件名 → 范围`。
- 运行端可能仍在用旧构建：`apps/desktop/dist/renderer` 需要先重新生成，再验证视觉。

## 修复 1：允许英文意图进入标题

**根因**：`safeIntent` 用 `^[\p{Script=Han}]...` 把英文意图整体判为非法。Worker 侧 `packages/worker/src/adapter/session-events.ts` 已把 SDK 分离出的 `intent` 脱敏后原样传递进来，不需要改协议或 Worker。

**改法**（`tool-data.ts`）：

1. 重写 `eligible`：
   - 只接受单行、trim 后非空、长度不超过 **60 字符**的文本。
   - 字符白名单改为：任意 Unicode 字母、数字、空格及常见中英文标点；禁止换行、控制字符、`/`、`\`、`:`、`=`、`$`、引号等容易混进 URL、路径或命令的符号。
   - 文本必须至少包含一个字母（汉字或拉丁字母）。
   - 保留现有的入参泄漏保护：意图若与 `command`、`code` 等内容相同，或是其他参数的原样复制，仍拒绝。
2. 中文意图行为不变；`i`、`summary`、`title`、`description` 的取值优先级不变。
3. 同步注释与 `docs/specs/m2-s1-review/tools.md` 中 Bash / Eval 的“简短任务摘要”描述：明确支持中文或英文单行意图，并写明长度与安全过滤规则。
4. 测试更新 `apps/desktop/src/renderer/stream/tool-data.test.ts`：
   - 英文 `intent` 通过：`Check project environment`。
   - `args.i` 为英文时也能作为回退标题。
   - 仍拒绝：换行、超过 60 字符、与命令原文相同、包含 URL 或参数值的意图。
   - 中文旧用例一并更新长度边界。
   - `groups.test.ts` 补一条断言：英文意图会进入 `actionTitle`。
5. 不改 `packages/worker/src/adapter/tool-approval.ts` 的汉字判定，该处用于拼接“允许…？”中文问句，不属于工具行展示。

**验收**：英文 `i`（如 `Checking image generation deps`）的 Bash 行在运行中和完成后显示意图，不再回退为“终端命令”。

## 修复 2：读取行图标紧贴文件名前方

**目标顺序**：`动作（读取了/查看了/浏览了） → 文件/来源图标 → 文件名 → 范围或结果`，与 Write/Edit 行“动作 → 文件图标 → 名称”一致。

**改法**：

1. `read-row.tsx`
   - 有 `label.name` 时按 `tool-verb → 图标 → ToolTarget → tool-range` 渲染。
   - 无目标的结果（批量读取、无目标失败等）保持图标在动作前，因为没有文件名可依附。
   - 图标仍在同一个 `.tool-read` 按钮内，保留“整句可点击打开右侧预览”的既有交互。
2. 样式 `stream/tool-row.css`、`stream/stream.css`
   - 动作成为按钮首元素后，去掉 `.tool-read .tool-verb` 的 `padding-left: 6px`，让它与行首对齐。
   - 保证动作与图标之间约 3px、图标与文件名之间约 6px 的间距；窄窗下仍由 `ToolTarget` 中部省略，图标 `flex-shrink: 0`。
3. 规格与原型先行
   - 更新 `docs/specs/m2-s1-review/tools.md` 的 **Read** 条目，写清排列顺序与无目标时的例外。
   - 同步 `prototypes/m2-s1-review/tools/rows.js` 的 `readRow` 模板顺序，避免评审原型与实现分叉。
4. 验证
   - `bun run typecheck`、`bun run arch:guard`。
   - 定向单测：`bun test apps/desktop/src/renderer/stream/tool-data.test.ts apps/desktop/src/renderer/stream/groups.test.ts`。
   - 端到端：在 `apps/desktop/e2e` 的读取行用例中增加 DOM 顺序断言（`tool-verb` 在 `svg.tool-mark` 之前，图标在 `.tool-name` 之前）；无目标失败行保持图标在前。
   - 重新构建 renderer 后，用无头浏览器或离屏 Electron 截取读取行在明暗主题、窄窗以及 `读取了`、`正在读取`、`读取失败` 三种状态下的实景截图。
   - 回归文件预览点击、键盘聚焦与悬停说明，确认整句仍可打开预览。

## 执行顺序

1. 更新两份 spec 与评审原型（Spec 先行）。
2. 改 `tool-data.ts` 及其测试。
3. 改 `read-row.tsx` 与样式，补 DOM 顺序断言。
4. 重新生成 renderer 构建，跑定向测试、类型检查、架构检查，并交付截图。

## 注意点

- 读取行的范围后缀 `.tool-range` 排到图标和文件名之后，仍需保持 `max-inline-size` 截断逻辑。
- 英文意图放开后，`actionTitle` 在运行中显示纯意图、完成态加“已完成：”前缀，行为与中文一致。
