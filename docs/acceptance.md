# 功能验收表（M0–M9 · 4.0）

> 2026-12-27 [M1 便携包 Worker 启动专项](manual-acceptance/m1.md) · **不涉及 UI**。沿用 Rune、Rust Supervisor 与 OMP SDK，验证便携包拆包和字节码预编译，独立记录启动、交互和内存数据。[4.0 源码门禁复查](tech-selection.md#40-源码门禁复查)中 Workload B 冷态私有物理增长 18.89 MiB，超过 16 MiB 上限，原提交也复现。历史签收和局部复验不解除该阻断。

> 2026-12-26 [Pi Roam 中间层改造预研](proposals/pi-roam/README.md) · **不涉及 UI**。已归档。保留审计、隔离实测、[实测异常与覆盖范围](proposals/pi-roam/results.md)及原 M0/M1 签收记录。迁移方案未进入实现或验收。

[路线图](roadmap.md) · [技术架构](architecture.md) · [技术选型](tech-selection.md) · [测试规格与门禁](testing.md) · [UI 规格](ui-spec.md)

本表只记录 4.0 的正式结论。M0 已通过底座与隔离基准验收。M1（含 F01、F11）原版双轨结论、后续复查与缺口见 [M1](#m1-最小可用客户端与品牌壳层)。[行为规格和用户签收](manual-acceptance/README.md)按版本追溯。M2–M9 待验，未定稿界面遵循[原型矩阵](ui-spec.md#原型状态矩阵prototype-gate)。

> 独立 QA 按[双轨审核规则](../.agents/skills/omp-bot-ui-qa/SKILL.md)提供证据，主 Agent 在本表记录结论。无可见变更写 `不涉及 UI`。可见切片用 `待验`、`待真机审核`、`整改中` 或 `待人工接管` 标明进度。`UI 审核通过（Clean）` 须有对应审核和仓库内截图。`--fast` 只核对规格结构、状态与证据链接。实际执行范围以当轮摘要为准。

## M0 4.0 底座与契约冻结

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M0.1 | 只读上游锁定、协议契约与 Supervisor 边界 | `vendor/oh-my-pi` 0 修改文件/0 补丁锁定 `3766207235cff9469925705895436938820722e6`；`crates/protocol` 覆盖 8 类 `RenderBlock`、`SwitchGate`、`<= 512 KiB` Blob 分块与 `SessionStartMeta`；`crates/supervisor` 零 `rune*`/`procwatch` 依赖且 `winsqlite3.dll` MTP 切换 p95 `< 16 ms` | 通过（L1/L2/L3 + 4.0 隔离基准实证） | `py -3 -X utf8 scripts/gate.py --milestone --require-l3` 通过（`--fast` 0.76s / `--pr` 5.70s / L3 19.89s）；`omp-protocol` 8 项单测（`maps_full_upstream_tool_surface_into_8_categories`、`switch_gate_rejects_stale_window_root_seq_or_epoch`、`blob_chunking_respects_512kib_bound_and_roundtrips`、`wave1_session_io_and_supervisor_events_roundtrip` 等）；`omp-supervisor` 13 项单测 + `l3_worker_handshake_and_render_blocks`；`bench_4_0.py` Workload D `winsqlite3 3.34.1` 2400 turns/12000 blocks 切换 `p50=0.2835 ms`、`p95=0.2949 ms`、`user_omp_untouched=true` | 不涉及 UI |
| M0.2 | 双模 Worker、隔离基准与 Rune 离屏壳层 | `runtime/omp-worker` 跑通 `FullRepo` 与 `BatchWorktree`（`spawns: ""` 10+ worktree 隔离、5 处全局冲突绕过）、`Hot`/`Cold-MTP` 完整 `dispose()` 与新建 `EditStore`、全局 LSP `2–3` 上限；`crates/app` `rune-headless` 离屏窗口与 `SwitchGate` 输入归属反例通过 | 通过（L1/L2/L3 + 4.0 隔离基准实证） | `bun --cwd=runtime/omp-worker test`（10 pass / 83 expect）+ `bun run smoke:worker`；`l3_multi_worktree_isolation_and_lsp_cap`、`l3_hot_cold_mtp_dispose_and_rehydrate`；`omp-app` 2 项单测 + 10 项 `rune-headless` L2 用例；`bench_4_0.py` `overall_passed=true`、`user_omp_untouched=true`：Workload A 10 `batch_worktree` 单进程 `WorkingSetPrivate=213.9 MiB` / `PrivateUsage=507.24 MiB` / `WorkingSet=250.74 MiB`（4 `full_repo` `WorkingSetPrivate=201.84–202.65 MiB` / `PrivateUsage=512.34–522.74 MiB` / `WorkingSet=239.85–240.57 MiB`，`warm_reuse_count=20/20`），Workload B R20 `Hot 280.37/580.80/320.40 MiB -> Cold-MTP 252.95/565.54/292.98 MiB`（R5→R20 漂移 `11.84 / 4.88 MiB`、`4/4` `edit_store_verified=true`），Workload C LSP `max_observed_os_lsp_pids=3`（5 次驱逐 0 存活、退出 0 孤儿） | 不涉及 UI（仅含离屏壳层，无可见 UI 变更） |

## M1 最小可用客户端与品牌壳层

下表原签收对应 `refactor/dual-plane-supervisor` 的 `dist/catboy-dev4.0-wave1-win32-x64`，历史截图中的“重启后新建”只证明新会话。

**2026-12-27 验证工具改造 · 不涉及 UI**。`81f3e3f` 工作区，源码摘要 `3bddcfc492f1`。本次只验证工具与对应行为，未重验产品视觉、正式包实模或 L4。

- 源码门禁 `20261227-051933-3d120dd9ea` 通过 PR、3 条 L3 和 A–D。B 冷态第 5 至 20 轮的 `WorkingSetPrivate` 从 231.59 增至 242.93 MiB，变化 11.34 MiB，限值 16 MiB。`PrivateUsage` 为 536.46 → 543.71 MiB，`WorkingSet` 为 269.98 → 282.86 MiB。保留前次超限记录，尚未查明波动原因。
- L2.5 与独立 L3.5a 均通过[五个检查点](manual-acceptance/m1.md)。拒绝未写文件，放行只追加一次。原 A 追问后再启动仍恰好多一问一答，重启后新建也单独通过。真窗 `qa-tooling` 构建 `ea23e7bfeaa6`，完整流程 `0fde60cd` 通过 265 步，恢复复验 `e5f844b8` 通过 67 步。故意查找不存在控件的反例 `07580b67` 在第 5 步如期失败并留存诊断帧。

**2026-12-27 M1.2-09 跨角色复制复验通过**。修复前，从 `first question` 拖到 `second answer` 时只复制到第一条，中文追问也只复制到用户消息。助手内部跨段一直通过。修复后，三条 L2 用例对正反向拖选的选区和 Ctrl+C 逐字比对，覆盖预览、下一轮提问、折叠与展开的思考正文以及 Markdown 段落换行。

独立 L3.5a 定向复验 `f4407d14`（源码 `53ee313c1653`，构建 `7340266abbd1`）通过 26 步。正反向各从[三段高亮正文](evidence/m1/m1-2-copy-across-roles.webp)复制并粘回 323 个字符，换行一致，未复制按钮或误收起思考。拖选均呈现在窗口中。使用 Rune 内存剪贴板，未测系统剪贴板。思考按钮原有的无障碍名称与可见文字不完全匹配，仍有 `label-in-name-mismatch` 提示。

同一构建另跑默认完整流程 `d606db77`，265 步和五个检查点均通过。此前 `f8b96021` 在第 187 步等待巴黎彩蛋结束时超时，原因未定。本次单独运行，正文在 8.742 秒内恢复，保留原 10 秒上限，草稿与先前回复均在。

2026-12-26 按 [M1.1-06 至 06b](manual-acceptance/m1.md) 追加十一景验收。Windows 真窗完成 `m1_full_flow.json` 249 步，保存 30 张 WebP。巴黎跳跃在 1919、3062、3911 ms 捕获展臂、俯冲与落草车，动画结束后原会话及草稿恢复。重启后 MTP 有 3 个会话、16 条记录、24 个内容块，重复与异常助手记录均为 0。独立便携包在庞镇夜雨下用 `kimi-code/k3.2-flash` 完成一轮实模对话，写入 2 条记录、3 个内容块。两轮均通过日志与进程清理检查。当时的窗口为 1280×820 和 640×480，缩放 150%。`m1_kimi_smoke` 是该次实模场景名，尚无同名可复用入口。原 M1.1 的截图保留原版七景基线。

本期关联专项：`F01` `F11` `P01` `P02` `P03`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M1.1 | 启动、Catboy 欢迎页、30 px 底栏、三款图标、无配置与错误提示、十一景及交互 | 空配置可取消或配置到可发，取消零请求，空闲探针 Worker `20 s` 自动退出回 `宿主 待机`；底栏全宽 30 px 左侧仅用量与内存，18 pt 左上角猫脸点击回欢迎页。M1.1-06、06a、06b 覆盖全部主题、玻璃层次、彩蛋及草稿与阅读位置恢复。 | 原版通过（L1/L2/L2.5/L3/L3.5a/L3.5b，L4 见 `m1.md`） | `omp-app` L2 `m1_1_*` + L2.5 `l25_m1_fullstack_journey`；`omp-supervisor` L1 `idle_reaper_shuts_down_probe_worker_after_probe_threshold`；`runtime/omp-worker` `worker.test.ts`；L3.5a `m1_full_flow.json`（`a11y.audit issues=0`）+ L3.5b `kimi-code/k3.2-flash` 冒烟；[人工验收表](manual-acceptance/m1.md#m11-启动catboy-欢迎页30-px-底栏三款图标与无配置提示)。十一景补充 `scenery_timeline`、`scenery_landmarks_map_to_actual_art`、`scenery::*`。 | UI 审核通过（Clean）：[light](evidence/m1/m1-1-welcome-light.webp) · [hover](evidence/m1/m1-1-welcome-hover.webp) · [dark](evidence/m1/m1-1-welcome-dark.webp) · [popover](evidence/m1/m1-1-landscape-popover.webp) · [neon](evidence/m1/m1-1-welcome-scenery-neon.webp) · [640dp](evidence/m1/m1-1-welcome-narrow-640dp.webp)。十一景增补 [选景器](evidence/m1/m1-1-eleven-picker.webp) · [双栏](evidence/m1/m1-1-conversation-toussaint.webp) · [风暴](evidence/m1/m1-1-egg-commonwealth.webp) · [实模](evidence/m1/m1-1-wulin-kimi.webp) · [跳跃](evidence/m1/m1-1-unity-leap.webp) · [彩虹](evidence/m1/m1-1-egg-farm.webp) |
| M1.2 | 真实对话、草稿、中文 IME 合成、换行、发送、增量、停止、再发 | 连续问答两轮引用上轮且 `entryId` 互异不覆写，`Enter` 发 / `Shift+Enter` 换行，IME 组合期不触发快捷键与发送，`< 1 s` 中断后可再发，`A -> B -> A` 纯只读切会话零写/零唤醒且保留后台状态 | M1.2-09 已通过 L2 和 L3.5a 定向复验。L4 见 `m1.md` | `omp-app` L2 `m1_2_*`、`cr_error_notice_*` + L2.5 `l25_m1_fullstack_journey`；`omp-supervisor` L1 `read_view_2400_entries_*`；`runtime/omp-worker` `worker.test.ts`；L3.5a `m1_full_flow.json`（A→B→A 48ms/11ms、`<1s` 中断 11ms）+ L3.5b 实流；[人工验收表](manual-acceptance/m1.md#m12-真实对话草稿中文-ime-合成换行发送增量停止与再发)。新版 L2.5 和 L3.5a 单列重启新建 `#new_after_restart`。 | [跨角色选区](evidence/m1/m1-2-copy-across-roles.webp) · 原版 [reply](evidence/m1/m1-2-conversation-reply.webp) · [narrow](evidence/m1/m1-2-conversation-narrow.webp) |
| M1.3 | `ApprovalArbiter` 基础确认、运行中、拒绝、失联、重连、只读 | `hasUI: true` 真实 `extensionRunner` 触发工具审批，待决审批归属 `SessionActor` 切会话不销毁、切回重计 `500 ms` 可见防误触，拒绝零副作用，未支持交互阻断，失联先查 MTP/宿主记录不重发 | 原版通过（L1/L2/L2.5/L3/L3.5a，L4 人工项见 `m1.md`） | `omp-app` L2 `m1_3_*`、`challenger_regression_reconcile_*` + L2.5 `l25_m1_fullstack_journey`；`omp-supervisor` L1 `approval_arbiter_*`、`background_approval_survives_*`；`runtime/omp-worker` `worker.test.ts`；L3.5a `m1_full_flow.json` 真实 `bash` 拒绝零副作用 + 500ms 守卫解锁允许一次；[人工验收表](manual-acceptance/m1.md#m13-approvalarbiter-基础确认运行中拒绝失联重连与只读)。新版 L2.5 和 L3.5a 单列拒绝与恰好一次 `#deny`、`#allow_once`。 | UI 审核通过（Clean）：[approval](evidence/m1/m1-3-approval-card.webp) |
| M1.4 | 退出、重启、MTP 秒开与同根续聊 | 隔离目录启动构建产物（含 `package_portable.py` 嵌入式 Loopback SSE 自检），退出无残留进程与孤儿 worktree/LSP，重启依托只读 `ReadView` 秒开回上次会话并保持 `宿主 待机`，同根续聊不丢不重 | 原版通过（L1/L2/L2.5/L3/L3.5a/L3.5b，L4 人工项见 `m1.md`） | `omp-app` L2 `m1_4_*`、`cr_restore_*` + L2.5 `l25_m1_fullstack_journey`；`omp-supervisor` L1 + L3 3 项；`package_portable.py` Loopback 自检；L3.5a `m1_full_flow.json` SQL/日志断言 + 冷重启 `宿主 待机` + 重启后新建会话实流 + L3.5b 退出零残留；[人工验收表](manual-acceptance/m1.md#m14-退出重启mtp-秒开与同根续聊)。新版 L2.5 和 L3.5a 单列只读恢复与原会话追问 `#restore`、`#resume_same`。 | UI 审核通过（Clean）：[restore](evidence/m1/m1-4-relaunch-restore.webp) · [new-session](evidence/m1/m1-4-relaunch-new-session.webp) |

## M2 完整对话与输入体验

本期关联专项：`F04` `F05` `F06` `F07` `P04` `P05` `P06` `P08`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M2.1 | `rune-edit` 编辑、光标、选区、分词、跳转、删除、剪切环、撤销重做、历史、快捷键帮助（排除 Vim/Emacs） | 逐键对照长按、组合键、中文候选、表情、焦点、窄窗与缩放，取消搜索恢复原稿 | 待验 | — | 待验 |
| M2.2 | 补全、路径与七类引用、命令候选、预测与反馈、提示历史、空/错/只读 | 键鼠选同候选，含空格路径/中文/无匹配/过期；预测采纳拒绝均回传不跳行 | 待验 | — | 待验 |
| M2.3 | 长文本/原样粘贴、胶囊、`local://`、文件、图片、拖放、密钥弹窗、非视觉拦截 | 99/100/999/1000 行与单行 1000/1001 字符、末尾 `\n`、侧问粘贴、解码失败、密钥打码 | 待验 | — | 待验 |
| M2.4 | 流式思考、8 类 `RenderBlock` 富内容、SVG 预览切换、超链接、30 px 底栏、上下文环、60 s 连接状态行 | 增量与最终历史一致，不漏段；SVG 默认预览且可切代码；HTML 仍按普通代码块渲染；超链接直开右侧抽屉 WebView（非 HTML 的 `local://` 走阅读抽屉）；底栏左仅用量内存 | 待验 | — | 待验 |
| M2.5 | `El::virtual_rows` 万条锚定、跟随、跨屏选择、居中搜索、链接提示、右侧非模态抽屉与 `webview.rs` | 万条流式锚点不漂移；宽窗抽屉挤压正文且正文可操作；点击超链接直开抽屉且退出零残留（边界见 [decisions.md](decisions.md)，macOS 仅骨架未实测） | 待验 | — | 待验 |
| M2.6 | 中断、重试、引导、后续消息、队列栏（提前发送/编辑/撤回）、`/usage`（排除暂停/继续按钮） | 忙闲、关自动重试下手动重试仅发 1 次、带图重建与撤回不误删重名消息；队列项绑定稳定 ID | 待验 | — | 待验 |
| M2.7 | 侧问、便笺、追问、确认注入、侧问历史与取消 | 概览详情互斥、独立草稿、并行不互停、未确认不入主历史、确认仅写一次 | 待验 | — | 待验 |

## M3 完整工具与交互

本期关联专项：`F03` `F13`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M3.1 | 30 内置 / 4 隐藏 / 4 特殊 / 5 Vibe / MCP / 扩展工具卡、8 类 `RenderBlock`、柔显与自动收拢 | 对照启动/流式/成功/失败/取消及副作用，隐藏项不增入口；柔显与自动收拢符合 `ui-spec.md` | 待验 | — | 待验 |
| M3.2 | 资源抽屉、搜索、变更、Diff、行间批注 `a`/`A`、诊断、媒体、只读终端输出、内部 URI | 按原资源加载，验截断/缺失/过期/越权/只读，旧 `SwitchGate` 不可操新资源 | 待验 | — | 待验 |
| M3.3 | `ApprovalArbiter` 审批、记忆范围、拒绝、撤销信任、超时、钩子、工具意图与敏感输入 | 同路径双审批、重放、重复答复与重连均绑定原 `(window, root_id, switch_seq, epoch, request_id, tool_call_id)` 且受 500 ms 守卫保护，拒绝零写入 | 待验 | — | 待验 |
| M3.4 | Ask 逐题切换表单、补充、跳过、选择、搜索、确认、输入、多字段与可拒绝表单 | 默认值/必填/校验/键鼠/取消/超时/焦点/回传类型，拒绝与空值可区分 | 待验 | — | 待验 |
| M3.5 | 计划模式、首条输入、提案、重开、编辑、批注、保存、细化、退出与执行档位 | 批准前不执行，拒绝和崩溃保留原态，切根回原提案不重写入 | 待验 | — | 待验 |

## M4 完整会话与工作台

本期关联专项：`F02` `F08` `F10` `P07` `P09` `P10`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M4.1 | 3–5 并行项目、10+ 并行 Worktree（`BatchWorktree` / `FullRepo`）、附加目录、切换迁移、只读 Git 审阅（须先确认补充原型若有歧义） | 两项目同名文件隔离正确，10+ worktree 单进程复用与卸载零残留；迁移失败不误清原目录；只读审阅不触发暂存/提交 | 待验 | — | 待验 |
| M4.2 | 新建、恢复、导入（Claude/Codex/Antigravity）、无项目会话、搜索、排序、重命名、置顶、删除（须先确认补充原型若有歧义） | 列表由 MTP 驱动且不预启写宿主，损坏历史与删除路径回读一致，无项目隔离有效目录 | 待验 | — | 待验 |
| M4.3 | 会话树、家族、图谱、分支切换、原位回退、标签、检查点、分叉与返回原会话 | 分支互不污染，中断与恢复后父链日志正确；用户气泡仅显时间/复制/「回退到这里」 | 待验 | — | 待验 |
| M4.4 | 多根、多窗、平等只读观测与串行幂等提交、跨 OS 进程只读保护、刷新、断线保护、崩溃恢复与退出协商 | F02/F08/F10 全过，单进程多窗平等观测且按 `request_id` 串行幂等提交，跨进程写冲突进入只读保护，旧 `worker_incarnation`/过期 `SwitchGate` 拒收，各窗草稿独立 | 待验 | — | 待验 |
| M4.5 | 编辑框圆环浮层、16×16 分布格、清空、重置连接、压缩策略、图文与思考裁剪、交接与自动压缩 | 同窗外框四边固定；忙态/取消/失败/重开符合原行为，换模重算用量 | 待验 | — | 待验 |
| M4.6 | 记忆、规则、16 KiB 笔记、诊断、同步、重建、队列、清理、脱敏导出与确认分享 | 清理前确认，分享可审阅脱敏，拒绝不上传 | 待验 | — | 待验 |

## M5 模型与运行配置（须经原型先行门禁）

本期关联专项：`F15`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M5.1 | 首次向导、供应商、端点、OAuth、密钥、登录/切换/解绑/退出与凭据管理 | 先完成 `Draft` 签收再编码；空环境/失败/取消/过期处理正确，凭据不进历史日志截图 | 待验 | — | 待验 |
| M5.2 | 模型中心、筛选、轮换、角色、预设、降级链、采样、速度、思考与顾问 | 先完成 HTML+JS 原型确认；下轮实际请求一致，覆盖不可用与上下文缩小 | 待验 | — | 待验 |
| M5.3 | 十个页签全部设置、条件显隐、主题、输入框、字体、状态栏与快捷键 | 先完成 HTML+JS 原型确认；来源/有效值/条件/搜索/重置/只读/持久化重启一致 | 待验 | — | 待验 |
| M5.4 | 专用内部路径、配置层级、权限、信任、密钥与变更确认 | 先完成 HTML+JS 原型确认；区分只读/专用 UI/文件/策略，拒绝不扩大可写范围 | 待验 | — | 待验 |
| M5.5 | 用量、余额、账号优先级、配额周期、限额、重置、热力图与降级 | 先完成 HTML+JS 原型确认；数值/单位/时区/暂停/降级与重开选择一致 | 待验 | — | 待验 |

## M6 Agent 与高级工作流（须经原型先行门禁）

本期关联专项：`F09` `F12`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M6.1 | Agent Hub、代理定义、订阅、查看线程、切焦点、定向发信、团队与接管 | 先完成 HTML+JS 原型确认；生成中切代理零误投，主根草稿完好，权限/切模跟随目标 | 待验 | — | 待验 |
| M6.2 | 作业、后台 Shell、服务、等待、终止、进度、Todo 全部动作 | 先完成 HTML+JS 原型确认；关末窗仍完成，取消不误杀邻项，状态与文件一致 | 待验 | — | 待验 |
| M6.3 | 目标、引导目标、预算、精确复核、Vibe、Ratchet、预走、按会话暂停、定时 | 先完成 HTML+JS 原型确认；暂停/恢复走会话门控不冻结邻根，重启由 `omp-worker` 驱动 | 待验 | — | 待验 |
| M6.4 | 安全扫描、审阅、反馈转规则、清理任务与高级任务面板 | 先完成 HTML+JS 原型确认；权限/工具不可用/忙态不绕过原限制 | 待验 | — | 待验 |
| M6.5 | 协作、房间、邀请、加入、角色、断线、离开与远程连接 | 先完成 HTML+JS 原型确认；会话身份/写权限/来宾拒绝与断开清理正确 | 待验 | — | 待验 |

## M7 命令与扩展生态（须经原型先行门禁）

本期关联专项：`F14`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M7.1 | 内置命令全表、别名、子命令、内联、帮助与更新 | 先完成 HTML+JS 原型确认；发现/补全/参数/忙态/子代理白名单/内联保稿一致 | 待验 | — | 待验 |
| M7.2 | 文件命令、模板、技能、MCP 提示、扩展命令、覆盖顺序与热更新 | 先完成 HTML+JS 原型确认；同名冲突/带图/侧问/刷新/卸载无旧入口 | 待验 | — | 待验 |
| M7.3 | 市场、安装/升级/卸载、插件、Skills、学习、钩子与重载 | 先完成 HTML+JS 原型确认；隔离工作区实装验证启停/回滚/卸载干净 | 待验 | — | 待验 |
| M7.4 | MCP 添加、发现、授权、资源、提示、通知、重连与移除 | 先完成 HTML+JS 原型确认；正常/拒绝/断线/失效复验一致，全局门面隔离不串根 | 待验 | — | 待验 |
| M7.5 | 扩展 UI 成员、部件、状态、编辑器、补全、弹窗与动态工具 | 先完成 HTML+JS 原型确认；回调/焦点/超时/刷新/销毁/重挂正常 | 待验 | — | 待验 |

## M8 系统集成与特殊能力（须经原型先行门禁）

本期关联专项：`F16` `P11`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M8.1 | PTY、交互式 Shell、进程查看器、SSH、浏览器、电脑操作 | 先完成 HTML+JS 原型确认；输入/ANSI/尺寸/信号/回收正常，无权限可取消 | 待验 | — | 待验 |
| M8.2 | 外部编辑器、本地文件、提示、粘贴块、计划、批注、URI、通知与剪贴板 | 先完成 HTML+JS 原型确认；保存/取消/缺编辑器/焦点返还正确 | 待验 | — | 待验 |
| M8.3 | 语音、听写、按住说话、实时对话、静音、设备切换与挂断 | 先完成 HTML+JS 原型确认；单音频所有者，设备拔出/拒绝/结束释放正常 | 待验 | — | 待验 |
| M8.4 | 直播、发布、录制、回放、剪辑、时序、尺寸与脱敏 | 先完成 HTML+JS 原型确认；原播放器回放非空、脱敏准确，直播独立验证 | 待验 | — | 待验 |
| M8.5 | 统计、追踪、性能、调试、日志、独立看板与基准 | 先完成 HTML+JS 原型确认；筛选/导出/暂停/退出返焦点正常 | 待验 | — | 待验 |
| M8.6 | 纯行扩展、指针、画布、特殊媒体与非结构化终端交互 | 先完成 HTML+JS 原型确认；真窗口命中/重排/原回调一致，无通用占位卡 | 待验 | — | 待验 |

## M9 全量对标与发布

本期关联专项：`F17`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M9.1 | 全清单重验、动态发现、跨阶段组合、差异归零 | 同一候选包重验全部切片与 F01–F17 | 待验 | — | 待验 |
| M9.2 | 稳定性、资源回收、性能、弱网、异常退出与长跑 | 复测多仓/10+ Worktree/`Hot`↔`Cold-MTP`/LSP `2–3` 上限/MTP `< 16 ms`，无丢历史/重发/残留 | 待验 | — | 待验 |
| M9.3 | 安装、升级、回退、兼容、发布说明与最终签收 | 干净安装/升级/回退各一次，只读上游锁定可追溯，3 处 Bot 接缝无回归 | 待验 | — | 待验 |

## 跨功能回归用例（F01–F17）

| ID | 全验 | 核心场景 | 通过条件 | 状态 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| F01 | M1 | 无终端首启、取消登录、发一句、查代理 | 空启探针 20 s 空闲退回 `宿主 待机`，取消零请求，输入后目标日志与请求各 1，不触碰 `~/.omp/` | 通过（L1/L2/L2.5/L3.5a/L3.5b） | UI 审核通过（Clean）：[welcome](evidence/m1/m1-1-welcome-light.webp) |
| F02 | M4 | 切根、切回（A→B→A）、多仓/10+ Worktree 切换、刷新与失权后延迟发送 | 切会话为 100% 纯只读（0 SQLite 写、0 锁变动、0 Bun 唤醒、不破坏后台运行态与 `SessionActor` 挂起审批），旧 `worker_incarnation` 拒收且重计 `500 ms` 守卫；MTP 切换 p95 `< 16 ms` | 待验 | 待验 |
| F03 | M3 | 双审批同路径、旧答复重放、拒绝、重复答复与 500 ms 防误触 | `ApprovalArbiter` 500 ms 内拒绝批准，旧 `worker_incarnation`/旧请求拒收，两次拒绝零写入，允许一次仅写一次 | 待验 | 待验 |
| F04 | M2 | 万条消息上翻、跨屏选择、搜索与复制 | `El::virtual_rows` 锚点不漂移，命中与复制一致，回底继续跟随 | 待验 | 待验 |
| F05 | M2 | 流式追加、尾段回写、8 类 `RenderBlock` 超长代码、图片、大 Diff、重建 | 无重复/缺段/截断/旧内容复活 | 待验 | 待验 |
| F06 | M2 | 中文 IME 合成取消、表情、撤销、多行粘贴 | 候选框跟随、合成零请求、提交一次光标准确 | 待验 | 待验 |
| F07 | M2 | 带图排队并在生成中重建表面再放行 | 队列（稳定 ID）与 `<= 512 KiB` 分块附件保留，图文各到达目标一次 | 待验 | 待验 |
| F08 | M4 | 同会话多窗并发观测与发送、跨 OS 进程只读锁定与重连 | 同进程多窗平等观测且串行幂等提交，跨进程写同一 `.jsonl` 冲突时只读零写入，未知结果先查 MTP/宿主记录 | 待验 | 待验 |
| F09 | M6 | 作业未完关末窗后重看 | 作业恰好完成一次，审批/草稿/队列不丢 | 待验 | 待验 |
| F10 | M4 | `Hot` -> `Cold-MTP` 回收与退出重开后按原文件恢复追加 | 完整 `dispose()` 释放内存，`Cold-MTP -> Hot` 重建 `EditStore`，根 ID 与历史一致且只追加 1 条，邻根不变 | 待验 | 待验 |
| F11 | M1 | 原生界面、依赖隔离与上游只读审查 | 简体中文、无 Electron/wry/CEF/Web UI、`crates/supervisor` 零 `rune*`/`procwatch`/`tokio`、原生 WebView 仅限 `crates/app/src/webview.rs`（边界见 [decisions.md](decisions.md)）、`vendor/oh-my-pi` 0 修改 | 通过（`--pr` + L3.5a/L3.5b） | UI 审核通过（Clean）：[scenery](evidence/m1/m1-1-welcome-scenery-neon.webp) · [approval](evidence/m1/m1-3-approval-card.webp) |
| F12 | M6 | 生成中切代理、定向发送、审批、回草稿 | 零串发，主草稿完好，含真实模型验证 | 待验 | 待验 |
| F13 | M3 | 计划、工具卡、审批与恢复 | 批准前不执行，拒绝/崩溃不重写入 | 待验 | 待验 |
| F14 | M7 | 多仓、Worktree、历史、分叉、队列、任务、代理、LSP 上限与命令 | 列表不预启写 Worker，机器级 LSP `<= 3` 并发且退出 0 残留，隔离目录有日志 | 待验 | 待验 |
| F15 | M5 | 模型、账号、设置、快捷键与中文界面 | 原型先签收后实现；生效/持久化/取消/权限一致 | 待验 | 待验 |
| F16 | M8 | 独立应用、统计、设备、终端与插件 | 原型先签收后实现；非内嵌网页充数，权限与回调一致 | 待验 | 待验 |
| F17 | M9 | 录制、直播、升级与发布 | 原播放器回放，性能与回收基线达标，差异收口 | 待验 | 待验 |
