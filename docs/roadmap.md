# 路线图（4.0）

> 2026-12-27 采用现有架构与 Worker 预编译。M0–M9 的里程碑与原型状态保持不变。

**最终目标是用户在 Oh My Pi TUI 中能完成的操作、能获得的体验，在 omp-bot 原生 Windows 桌面端都能完成并获得。** 桌面采用 **Rust + Rune**、简体中文与统一动效，基于 **4.0 原生单进程底座（`crates/supervisor` + `crates/protocol` + `crates/app`）+ 零修改只读 `vendor/oh-my-pi` + 双模 Bun Worker 池（`runtime/omp-compat/` + `runtime/omp-worker/`）**（详见 [技术架构](architecture.md) 与 [技术选型](tech-selection.md)）。

> **原型先行强制门禁**：凡路线图中尚未确立对应视觉/交互设计的功能，开工前必须先用 HTML + JS 完成原型图与原型稿确认，实际代码再用 Rust 复刻，未确认原型前不得开工。

## 里程碑总览（M0–M9）

4.0 架构与门禁下，**全部里程碑验收状态重置为 `待验`**，不再沿用任何历史 2.0 验收记录。逐项通过条件与最新状态见 [功能验收表](acceptance.md)，原型状态矩阵见 [UI 规格](ui-spec.md#原型状态矩阵prototype-gate)。

| 阶段 | 目标范围 | 4.0 核心对齐重点与架构约束 |
| --- | --- | --- |
| M0 | 4.0 底座与契约冻结 | 纯只读锁定 `vendor/oh-my-pi`（`3766207235cff9469925705895436938820722e6`）；落地 `crates/protocol`（8 类 `RenderBlock`、`SwitchGate`、Blob 分块、`SessionStartMeta`）、`crates/supervisor`（无 Rune 依赖、`winsqlite3.dll` MTP `< 16 ms`、`ApprovalArbiter` 500 ms 守卫、WorkerPool 与全局 `2–3` 并发 LSP 限制）、`runtime/omp-compat` + `runtime/omp-worker`（双模 Worker 与 5 处全局冲突绕过）及 4.0 隔离基准验证。 |
| M1 | 最小可用客户端与品牌壳层 | 打通 `crates/app` ↔ `crates/supervisor`（Dual-Plane `ReadView`/`CommandSink`）↔ `runtime/omp-worker` 真实端到端链路；落地 `00-brand-shell` Catboy 欢迎页、30 px 全宽底栏、三款图标、纯只读切会话、会话归属 `ApprovalArbiter`、`hasUI` 真实工具审批、连续模型对话、停止、拒绝与重启 `宿主 待机` 续聊。 |
| M2 | 完整对话与输入体验 | M2.1–M2.7：多行伸缩编辑框、全量 M2.2 补全/七类引用/预测、长文本胶囊与 `local://` 附件、8 类 `RenderBlock`/SVG 预览切换/60 s 状态行、万条虚拟化（`El::virtual_rows`）+ 搜索与双平台原生 WebView 抽屉、稳定 ID 队列与重试、侧问旁注（排除 R9 与 Vim/Emacs，详见 [用户决策](decisions.md)）。 |
| M3 | 完整工具与交互 | M3.1–M3.5：全部内置/隐藏/特殊/Vibe/MCP/扩展工具投影为 8 类 `RenderBlock`、柔显与自动收拢、资源审阅与行间批注、审批绑定 `ApprovalArbiter`（500 ms 防误触）、Ask 逐题表单、Plan 审阅与冲突处理。 |
| M4 | 完整会话与工作台 | M4.1–M4.6：支撑 **3–5 个并行仓库**与 **单仓 10+ 并行 Worktree**（`BatchWorktree` `spawns: ""` + `FullRepo` 双模调度）、`Hot`/`Cold-MTP` 无漏内存回收与瞬时重建、`winsqlite3.dll` MTP `< 16 ms` 会话切换、只读 Git 审阅、快速恢复、会话树分叉回退、多窗只读接管、上下文压缩及记忆导出。**M4.1（R6）与 M4.2（A）当前为 `TextDecisionOnly`，视觉细节若有歧义须先补齐并确认 HTML + JS 原型再编码。** |
| M5 | 模型与运行配置 | M5.1（当前 `Draft` 草案，须定稿签收后再编码）与 M5.2–M5.5（当前 `Unprototyped`）：首次向导、OAuth/密钥、Model Hub/预设、十页签设置与额度用量。严格受原型先行门禁约束。 |
| M6 | Agent 与高级工作流 | M6.1–M6.5（当前 `Unprototyped`）：Agent Hub、后台作业、Todo、Goal/Vibe/Precise/全局暂停/定时与协作，原生对接 `BatchWorktree` / `FullRepo` 与上游 `__omp_worker_daemon` 14 模块。严格受原型先行门禁约束。 |
| M7 | 命令与扩展生态 | M7.1–M7.5（当前 `Unprototyped`）：全量内置/文件/技能命令、市场插件、MCP 管理与扩展 UI。严格受原型先行门禁约束。 |
| M8 | 系统集成与特殊能力 | M8.1–M8.6（当前 `Unprototyped`）：PTY、外部编辑器、语音/STT/Live、录制直播、统计看板与纯行扩展（严格受原型先行门禁约束）。 |
| M9 | 全量对标与发布 | M9.1–M9.3：跨阶段组合与 F01–F17 全量重验、多仓库/10+ Worktree/Hot-Cold/LSP/MTP 长期稳态复核、安装升级回退与正式签收。 |

### 能力覆盖矩阵

**主** 表示当期完成该域对标，**基** 表示交付必要子集，**回** 表示纳入回归，**全** 表示发布重验。实际完成情况以 [功能验收表](acceptance.md) 为准。

| 用户任务 | M1 | M2 | M3 | M4 | M5 | M6 | M7 | M8 | M9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 从启动到真实续聊 | 主 | 回 | 回 | 回 | 回 | 回 | 回 | 回 | 全 |
| 编辑、消息流、附件、队列 | 基 | 主 | 回 | 回 | 回 | 回 | 回 | 回 | 全 |
| 工具、审批、表单、计划 | 基 | 回 | 主 | 回 | 回 | 回 | 回 | 回 | 全 |
| 会话、多仓/Worktree、上下文 | 基 | 回 | 回 | 主 | 回 | 回 | 回 | 回 | 全 |
| 模型、账号、设置、权限 | 基 | 回 | 回 | 回 | 主 | 回 | 回 | 回 | 全 |
| 代理、模式、后台与协作 | | | 基 | 回 | 回 | 主 | 回 | 回 | 全 |
| 命令、扩展及动态 UI | 基 | 基 | 基 | 基 | 基 | 基 | 主 | 回 | 全 |
| 系统、媒体与独立应用 | | 基 | 回 | 基 | 回 | 回 | 基 | 主 | 全 |
| 对标、回归、原型门禁与发布 | 主 | 主 | 主 | 主 | 主 | 主 | 主 | 主 | 全 |

## 4.0 演进顺序（Stage 0–4）

1. **Stage 0（预研、底座与基准验证）**：在 `dev4.0` 锁定纯只读 `vendor/oh-my-pi`、构建 `crates/protocol` + `crates/supervisor` + `crates/app` 骨架与 `runtime/omp-compat/` + `runtime/omp-worker/` 双模引擎，执行 `scripts/bench_4_0.py` 验证多仓库/10+ Worktree 内存、`Hot`/`Cold-MTP` 回收、LSP 2–3 并发上限与 `winsqlite3.dll` MTP `< 16 ms` 切换，并完成文档体系与 `scripts/gate.py` 门禁闭环。
2. **Stage 1（M0–M1 核心运行时与品牌壳层）**：打通 Dual-Plane `ReadView`/`CommandSink` + `SupervisorFrontendBoundary` 跨进程 Worker 真实通信与离线打包（含嵌入式 Loopback SSE 自检），交付 `00-brand-shell` 欢迎页、30 px 底栏、三款图标与 M1 最小真实对话闭环（过 `L2.5` 全栈旅程与 `L3.5a`/`L3.5b` 双轨真机审核）。
3. **Stage 2（M2–M4 已定稿切片实现）**：按 `Signed` 原型实现 M2.1–M2.7、M3.1–M3.5 与 M4.3–M4.6；在动工 M4.1（R6）与 M4.2（A）前，如遇视觉细节歧义先补齐并确认 HTML + JS 原型，再落地多仓库/Worktree/Hot-Cold 完整工作台。
4. **Stage 3（M5–M8 原型先行推进）**：对所有 `Draft` / `Unprototyped` 切片严格按「HTML + JS 原型图/原型稿确认 -> 更新 [UI 规格](ui-spec.md) 原型状态为 `Signed` -> Rust + Rune 复刻 -> 门禁与实测验收」推进；未确认原型前，`crates/app` 不得出现对应功能模块。
5. **Stage 4（M9 全量回归与发布）**：运行同一候选包的三档门禁（`--milestone` 含 `l3_*` 与 `scripts/bench_4_0.py`）、F01–F17 全清单复核、L3.5a/L3.5b 双轨复核、4.0 性能与回收稳态验收及安装升级回退演练，完成发布签收。

## 范围之外

- Android / iOS 移动端已选定 Flutter，多网关及远程 Bot 接入仅预留 3 处零成本底座接缝（`crates/supervisor` 无 Rune 边界、`ApprovalArbiter`、`SessionStartMeta`），不在 M0–M9 内实施 Bot 业务。
- 明确排除的功能（Vim/Emacs、`/copy`、`/open`、`/wrapped` 年度回顾、暂停/继续发送按钮、R9 HTML 预览卡与离线沙箱、`omp predict` UI、提权 ETW 门禁等）见 [用户决策](decisions.md)。
