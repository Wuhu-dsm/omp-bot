# 本轮回复底部文件改动卡（TurnDiffCard）

## 1. 产品目标与位置

在一轮对话（`Turn`）存在真实且成功的文件改动时，于助手最终正文之后、轮次底部操作栏（复制 / 点赞 / 点踩 / 分支 / 用量统计）之前，展示一张可原地展开和收起的**本轮文件改动汇总卡**。

- **统计范围（全树全工具 · 零并发串台）**：
  - 仅统计**当前这一轮 `Turn` 内**产生的文件改动，每轮独立计算；本轮无文件改动则不渲染卡片。
  - 底层直接消费 OMP 19.7.1 原生 `ChangeJournal`（`<artifacts>/changes.jsonl` + `<artifacts>/blobs/`，零 `bun patch`），天然覆盖：
    - 主 Agent 结构化写入：`write`、`edit`、`apply_patch`、`ast_edit`、`conflict://`；
    - 内嵌 `bash`（含后台任务）：Rust 内嵌 Shell 内建命令与重定向（`sed -i`、`mv`、`rm`、`cat > file`）及其中启动的 Python / Node / Bun 脚本写盘；
    - `eval` 内核：JS Worker / Python 内核及其派生的 Python / Node / Bun 进程写盘；
    - 1..N 层递归子代理（共享根会话 `artifactsDir`）与隔离工作树子代理（`isolated: true` 合并回父仓时自动调用 `recordFileChange`）。
  - 同目录并发运行多个会话时，每个会话独占独立的 `artifactsDir` → 独立的 `ChangeJournal`，**绝不跨会话串台，也不受用户同时手改文件影响**；非 Git 目录同样可用。
  - **已知边界**：`bash` 中直接调用非内建且非 Python/Node/Bun 的外部原生二进制（如 `cargo fmt`、`tar` 等）时，写钩子不拦截当次外部写盘，这类改动会在右上角实时分支 Git Diff 中完整可见。
- **与右上角「会话概览」的关系**：
  - 右上角「会话概览 → 改动审阅」在 Git 仓库下展示整个工作区/分支的实时只读 Git Diff（见 [m2-s2-overview.md](m2-s2-overview.md)）；
  - 本轮底部 Diff 卡展示当前轮次净改动，点击单行文件或「审阅」按钮直接打开同一右侧「改动审阅」抽屉并切入「本轮改动」视图精准定位该文件。
- **只读、脱敏与真实证据边界**：
  - 按路径从 `ChangeJournal` 最近 `base` 完整链重放后截取本轮写入区间；若记录间存在外部未记录 `gap`，不把外部变动计入本轮增删行；改后又改回原内容（净差异为空）不误报。
  - 所有离开 Worker 的路径和文本均经过 `redactSdkText` 脱敏，触发脱敏的文件标注 `redacted` 且不虚报未脱敏增删行数；单文件快照上限 `256 KiB`、单轮总预算 `1.5 MiB`，二进制或超大记录保留路径并标注 `二进制文件` / `文件过大` / `待核验`。
  - 无持久化目录的内存会话或旧历史记录自动回退到事件工具快照聚合（`sessionReview([turn], cwd)`）。

## 2. 展示时机与后台任务/子代理迟到刷新

一轮 `Turn` 内部可能经历多次模型循环，或伴随长时间后台任务与异步子代理（SDK 发出 `agent_pause` 保持轮次未结算，暂未发出 `agent_end`）。卡片展示遵守以下状态规则：

1. **实时活跃轮（`turn.ended === undefined`）**：
   - 模型消息结束（`message_end`，`role === "assistant"`）且确认**无后续工具调用**（`payload.toolUse === false`、无 `error` 且本条消息产出非空可见正文）时，将瞬态标记 `turn.diffReady` 置为 `true`，同时 Worker 立即采样 `ChangeJournal` 推送 `turn_diff`。
   - 若本轮无运行中的前台工具（`blocks` 中无 `status === "running"` 的工具块）且 `turn.diffReady === true`，**立即展示**本轮 Diff 卡——**不受后台命令、项目服务或子代理仍在运行的影响**。
   - 若模型在调用工具前仅输出过渡句（`payload.toolUse === true`），不提前展示。
2. **后台任务唤醒或插话续写**：
   - 一轮底部始终只保留**一张**最新 Diff 卡。
   - 当后台任务结果交付唤醒模型，或用户插话触发新一轮推理（收到新的 `turn_start`、`message_start(assistant)`、`tool_call` 或 `tool_start`）时，清空 `turn.diffReady` 暂收起旧卡；待新一次无工具调用的最终正文完成后，以本轮合并后的最新改动重新展示。
3. **后台任务 / 递归子代理迟到落盘与冷重开（`turn.ended !== undefined`）**：
   - 当本轮所属的后台作业或任意层级子代理在正文已输出、甚至主轮已结算后才完成写盘时，Worker 再次采样该轮 `ChangeJournal` 并推送更新的 `turn_diff`；已结算轮次经 `omp-bot.turn-diff.v1` 自定义条目追记落盘。
   - 收到 `agent_end` 及冷重开历史（`historyTurns`）时，由 `ColdReadService` 合并 `omp-bot.turn.v1` 与最新 `omp-bot.turn-diff.v1`，零 Worker、零 Git 调用直接恢复完整本轮 Diff 卡。
   - 本地命令行轮次（`turn.localShell`）不展示该卡片。

## 3. 视觉与交互契约

严格遵循 [ui-design-tokens.md](ui-design-tokens.md) 与全系统简体中文展示规范：

- **折叠态（默认）**：
  - 单行圆角卡片（`--radius-lg`、`1px` `--border-control`；深色主题使用 `82%` `--surface-popover` 与 `16px` 磨砂玻璃，浅色主题使用柔和中性表面）。
  - 左侧整段靠左对齐、可点击切换展开/收起（`aria-expanded`），依次显示：`{N} 个文件已改动`、可核验总增删（`+{added}` / `-{removed}`，缺失可核验计数时显示 `待核验`）、展开箭头（收起指向右，展开旋转向下）。
  - 右侧独立按钮：`[FileDiff 图标] 审阅`，点击打开右侧「改动审阅」抽屉并切入「本轮改动」视图定位本轮首个改动文件。
- **展开态**：
  - 卡片下方以 `1px` `--border-hairline` 分隔，展开独立可滚动文件列表（最大高度 `min(320px, 42vh)`，滚轮不穿透外层对话流）。
  - 每行依次显示：文件类型图标（`FileMark`）、文件名、左侧省略目录路径（保持字符顺序不反转，悬浮显示完整路径）、该文件增删行（`+{added}` / `-{removed}`；二进制/超大/脱敏/无基线分别标注中文降级标签）。
  - 点击任意文件行打开右侧「改动审阅」抽屉「本轮改动」视图并精准定位该文件；按 `Esc` 或关闭抽屉后，键盘焦点归还至原触发按钮。
- **状态记忆与适配**：
  - 展开/收起状态保存在本窗口轮次视图记忆（`TurnViewState.diffOpen`），跨虚拟列表卸载和切换会话保留。
  - 窄窗（容器宽 `≤ 500px`）优先保证文件名、增删计数与「审阅」按钮完整显示不被裁切；系统开启 `prefers-reduced-motion: reduce` 时关闭箭头旋转和悬停过渡动画。

## 4. 验收场景

1. **全树与多工具追踪**：主 Agent 仅编排并派发多层递归子代理写盘、`bash` 重定向/脚本（含后台任务）与 `eval` 写盘，本轮底部 Diff 卡准确汇总全部文件与净增删；同目录并发其他会话写盘绝不串入本轮。
2. **后台并发与迟到追记**：后台任务仍在运行时无工具正文结束后卡片立即显现；后台任务写新文件完成后自动刷新本轮卡片并在冷重开后仍保留。
3. **跨轮重放与降级**：多轮连续改同一文件从 `ChangeJournal` 最近 `base` 正确重放且各轮独立统计；脱敏、二进制、超大文件按规则降级标注，非 Git 目录正常工作。
4. **视觉与抽屉联动**：点击文件行或「审阅」打开抽屉「本轮改动」并精准定位，可一键切至「未提交改动 / 对比分支」，`Esc` 关闭回焦；通过深浅双主题、窄窗及冷重开离屏实景截图验收。
