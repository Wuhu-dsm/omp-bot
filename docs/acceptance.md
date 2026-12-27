# 功能验收表（M0–M9 · 4.0）

> 2026-12-27 [M2 完整对话与输入体验](#m2-完整对话与输入体验) · Windows x64。大图预览器定向 10/10 项、独立真窗 104/104 步通过。此前 RC2b 的五项 P2 和 M2 完整流程通过，M1 在退出检查处失败。后续只复核预览器，未重新整体验收。三项 L4 待签收。

> 2026-12-27 [M1 自动化 Case 复核](manual-acceptance/m1.md) · 本次只改测试、门禁及说明，**不涉及 UI**。30 条均有本轮通过的源码断言，`--pr` 运行 `20261227-074625-8a67fd118d`。独立真窗复验运行器，完整 `9836e1e0a75e467c9dff4143a01f1f48` 覆盖 18 条，定向恢复 `fa4e39ee13854eb2be9d0f81c5a9bbda` 只覆盖 12 条。无凭据打包 Worker 通过回环自检和 L2.5 全链路。正式包实模和 4 条 L4 未跑，原验收及基准结论保持不变。

> 2026-12-27 [M1 便携包 Worker 启动专项](manual-acceptance/m1.md) · **不涉及 UI**。沿用 Rune、Rust Supervisor 与 OMP SDK，验证便携包拆包和字节码预编译，独立记录启动、交互和内存数据。[4.0 源码门禁复查](tech-selection.md#40-源码门禁复查)中 Workload B 冷态私有物理增长 18.89 MiB，超过 16 MiB 上限，原提交也复现。历史签收和局部复验不解除该阻断。

> 2026-12-26 [Pi Roam 中间层改造预研](proposals/pi-roam/README.md) · **不涉及 UI**。已归档。保留审计、隔离实测、[实测异常与覆盖范围](proposals/pi-roam/results.md)及原 M0/M1 签收记录。迁移方案未进入实现或验收。

[路线图](roadmap.md) · [技术架构](architecture.md) · [技术选型](tech-selection.md) · [测试规格与门禁](testing.md) · [UI 规格](ui-spec.md)

本表只记录 4.0 的正式结论。M0 已通过底座与隔离基准验收。M1（含 F01、F11）原版双轨结论、后续复查与缺口见 [M1](#m1-最小可用客户端与品牌壳层)。[行为规格和用户签收](manual-acceptance/README.md)按版本追溯。M2 见下方分项结论，M3–M9 待验，未定稿界面遵循[原型矩阵](ui-spec.md#原型状态矩阵prototype-gate)。

> 独立 QA 按[双轨审核规则](../.agents/skills/omp-bot-ui-qa/SKILL.md)提供证据，主 Agent 在本表记录结论。无可见变更写 `不涉及 UI`。可见切片用 `待验`、`待真机审核`、`整改中` 或 `待人工接管` 标明进度。`UI 审核通过（Clean）` 须有对应审核和仓库内截图。`--fast` 核对规格、改动范围、断言入口和证据链接。实际执行范围以当轮摘要为准。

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

### R8 大图预览器定向复核

**2026-12-27，Windows x64，预览器通过定向检查。** 对照 R8 的 HTML、交互脚本和实时渲染，按本轮授权只检查[预览器与文件名归属](manual-acceptance/m2.md)（M2.3-10、M2.3-11）。源码 `1fb0eb9c1f1a`，规格 `c01d7b51698e`，调试程序 `b656a23f63f1`，定向流程 `2443b7bc25a9`。本次未重跑里程碑、M1、完整双轨真机验收或重新打包。下方 RC2b 与 RC1 的结果只适用于各自版本。

- **定向自动化 10/10**。应用 8 项、Supervisor 2 项。先复现缺文件名、读图引用只显示“图片”、重读 JSONL 丢失名称等问题。放大后用双轴滚轮输入验证滚动位置能保留，避免每次布局回到中心。Esc 先收缩放菜单再关预览，关闭恢复原图焦点和主题色，重开恢复 100%。旧记录缺少名称时保留“图片”。
- **独立真窗 104/104**。运行 `6af58fcee919464582fb1d61b083f09f`，20 个检查点、10 张 WebP、47.64 秒，退出无残留。1280×820 与 640×480 下，预览区位于 44 px 标题栏下，背景 `#0b0b0b`，工具栏高 48 px，底部留 30 px。单张无翻页按钮，五图从点选的第 3 张打开。宽窗五档实测图宽依次为 553、829.5、1106、1659、2212 px，200% 翻页仍保留倍率。鼠标和键盘均可翻页，左右键可首尾循环。
- **已发图片**。一次真实 Worker 回环请求中，5 张不同图片的字节摘要与源文件逐一相符。只读核对 MTP 中的图片内容、顺序和文件名。标题只取文件名，不将原路径加到模型请求。关闭后焦点回到草稿附件或已发消息中原来选中的图片。
- **标题栏对比度**。首轮 `850ca9fcdf444a2e9bf51469998a977e` 的功能步骤通过，10 张图均显示浅色主题的深色窗口图标叠在黑底上。新增断言在修复前失败。改为仅在预览期间使用白色图标后，用同一套定向流程复查。三个按钮最亮像素与背景的对比度从约 1.54–1.63∶1 提升至约 19.8∶1。该值为截图局部取样。

真窗截图使用 1.5 倍显示比例。长文件名省略、放大后滚轮平移及重读 JSONL 的名称保留由定向自动化验证，未在本次真窗中单独复测。

[单图](evidence/m2/viewer/01-single.webp) · [缩放菜单](evidence/m2/viewer/03-zoom-menu.webp) · [200% 与双轴滚动条](evidence/m2/viewer/07-zoom-200.webp) · [已发第 3 张](evidence/m2/viewer/09-sent-third.webp) · [窄窗](evidence/m2/viewer/10-sent-narrow.webp)

### 五项原型差异复验（RC2b）

Windows x64，`dev4.0` 的 `389fce1` 工作区。沿用已有的 M1 用例、断言和门禁改动。以下结果对应调整大图预览器**之前**的源码 `c46044cc1474`、规格 `b8e5ca024579` 与调试程序 `6d18874b5473`。R8 的 HTML 摘要为 `0a86dfbb5269`。本节各用例的真窗证据均来自同一次 M2 完整流程。

| 行为 | 原型与实测 | 真窗证据 |
| --- | --- | --- |
| M2.2-05 命令 | 10 行真实候选按命令显示图标。图标 15 px、行高 32 px。 | [命令列表](evidence/m2/rc2b/m2-2-command.webp) |
| M2.3-09 失败附件 | 有效图片、解码失败、超限按序同排。可单独和批量移除，发送忽略失败项。 | [混合队列](evidence/m2/rc2b/m2-3-error-capsules.webp) · [发送前](evidence/m2/rc2b/m2-3-error-before-send.webp) |
| M2.4-05 五图悬停 | 五格 106.8 × 142.4，间隔 3 px。中图倍率实测 1 → 1.0749 → 1，目标 1.075。外框和四张邻图固定，点开为第 3 张，关闭还焦原图。 | [原位](evidence/m2/rc2b/m2-4-gallery.webp) · [悬停](evidence/m2/rc2b/m2-4-gallery-hover.webp) · [移出](evidence/m2/rc2b/m2-4-gallery-reset.webp) |
| M2.5-07 搜索摘要 | 只显示命中段的可见文字。标题不带标记，链接命中只显示链接文字。Esc 后草稿和焦点均保留。 | [标题](evidence/m2/rc2b/m2-5-search.webp) · [链接](evidence/m2/rc2b/m2-5-search-links.webp) |
| M2.7-04 侧问概览 | 去掉额外开关。查看主会话、返回活动侧问、新建侧问按条件出现。独立 Worker 仍按 `steeringTarget: aside` 分流，`/usage` 仍走主线。 | [有活动标签](evidence/m2/rc2b/m2-7-topics-active.webp) · [关闭标签后](evidence/m2/rc2b/m2-7-topics.webp) |

- **里程碑门禁通过**。运行 `20261227-174955-de5622b851` 覆盖 Python 26、Bun 28、Rust L1–L2.5 145 和 L3 三项，共 202 项。两包类型检查、A–D 和用例映射全部通过。PR 阶段 88.17 秒，超过 60 秒提示线。39 条 M2 自动化行为共 100 处源码断言。
- **M2 真窗通过**。独立 L3.5a 运行 `972056abf08a4b39b607e4c9725f722f` 完成 474/474 步、21 条行为、42 个检查点、37 张 WebP。3 次无障碍审计均为 0 项。停止操作 111 ms，随后 14 ms 确认。回环共 9 次请求、6 张图片。末次 5 张图逐一核对源文件、回环和 MTP。重启时 1 个会话、13 条消息、20 个块，末次为 1、15、28，无重复、异常助手消息或退出清理错误。
- **M1 回归未通过**。同一程序运行 `08418bf39ebf44a7bae1413d4f29f433` 完成 267/268 步。拒绝未写入、放行仅一次，两次重启前后消息数依次为 14、14、16、16、18。最后一步 `verify_clean_exit` 首次快照仍见 `conhost.exe:26904`，清理复查无残留。隔离对照中单独控制台可在父进程退出约 7 ms 后结束，但未复现原快照，不能据此断定首错原因或改判。按用户最新范围停止整轮复验，未启动 L3.5b。
- **发包边界**。RC2b 正式格式和 JS 兼容格式均通过内嵌回环自检和各 3 条 release L2.5。正式格式 ZIP 的 5 个文件已核对 CRC 和解压前后散列。该包不含后续预览器改动，不作为当前交付包。

### RC2 与 RC2b 的首错与反例

五条原型断言在 RC1 均先失败。窄窗悬停初测遇到侧栏收拢尚未结束，随后只在采集初始位置前稳定布局，逐帧检查悬停、移出与邻图位置。RC2 的自动化结果未覆盖以下两个真窗问题，修复后均在 RC2b 从头复验。

- 搜索结果稳定后直接按 Esc，第 194 步崩溃。复现栈指向焦点同步引发的布局回滚。现在首轮测量前同步输入框焦点，保留草稿和选区。`m2_history_after_focused_modal` 修前失败、修后通过。额外的 346 步定向诊断和 17 次关闭还焦单独记录。
- 会话网页关闭后，第 226 步仍有 1 个临时配置目录。`m2_webview_profile_reclaimed_after_late_write` 用目录被重新写入的反例拦住过早完成。依照 [WebView2 用户数据目录清理说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder#wait-for-browser-processes-to-exit-before-deleting-the-udf)，等待本预览实例的进程结束并复查目录。真窗中本地、会话、外链三个入口关闭后均为 0 个进程、0 个配置目录。

### 分项结果与截图

**L4** 中的 M2.1-04 真实中文候选跟随、M2.5-04 跨屏 DPI 和 M2.5-05 高刷长对话流畅度待用户签收。合成 IME、固定缩放的真窗和离屏耗时只覆盖对应自动化行为。

本期关联专项为 `F04` `F05` `F06` `F07` `P04` `P05` `P06` `P08`。

| 切片 | 对标范围 | 可复现的通过条件 | 状态 | 证据 | 真机截图与 UI 审核 |
| --- | --- | --- | --- | --- | --- |
| M2.1 | `rune-edit` 编辑、光标、选区、分词、跳转、删除、剪切环、撤销重做、历史、快捷键帮助（排除 Vim/Emacs） | 逐键对照长按、组合键、中文候选、表情、焦点、窄窗与缩放，取消搜索恢复原稿 | RC2b 自动项和真窗通过，L4 待签收 | `m2_editor_and_ime`、`m2_jump_grapheme_and_kill_ring` 覆盖预编辑取消、上屏、组合表情、选区和轮换粘回。万条提示历史可恢复原稿与焦点。真窗复核 13 行、缩回与窄窗。 | RC2b 真窗 [快捷键](evidence/m2/rc2b/m2-1-shortcuts.webp) · [提示历史](evidence/m2/rc2b/m2-1-history.webp) · [多行](evidence/m2/rc2b/m2-1-tall.webp) · [窄窗](evidence/m2/rc2b/m2-1-compact.webp) |
| M2.2 | 补全、路径与七类引用、命令候选、预测与反馈、提示历史、空/错/只读 | 键鼠选同候选，含空格路径/中文/无匹配/过期；预测采纳拒绝均回传不跳行 | RC2b 通过 | `m2_completion`、`m2_prediction` 和 L2.5 的 `mention`、`secret_candidates`、`models`、`word`、`prediction` 覆盖迟到结果、按轮模型、仅返回密钥 ID、词预测和整句开关。M2.2-05 对照 10 行命令的语义图标、15 px 尺寸、32 px 行高和键鼠选择。 | RC2b 真窗 [命令图标](evidence/m2/rc2b/m2-2-command.webp) · [七类引用](evidence/m2/rc2b/m2-2-scope.webp) · [模型面板](evidence/m2/rc2b/m2-2-model.webp) |
| M2.3 | 长文本/原样粘贴、胶囊、`local://`、文件、图片、拖放、密钥弹窗、非视觉拦截 | 99/100/999/1000 行与单行 1000/1001 字符、末尾 `\n`、侧问粘贴、解码失败、密钥打码 | RC2b 附件通过，预览器定向通过 | `m2_paste_boundaries`、`m2_paste`、`m2_delayed_raw_paste_keeps_draft_ownership`、`m2_native_paste_does_not_follow_a_switched_session`。L2.5 校验带空格路径、保护值与大图字节。真窗校验 20 MiB 越界及相邻有效项。M2.3-09 校验混排、逐件与批量移除、序号稳定，以及发送请求只含有效附件。M2.3-10 与 M2.3-11 核对缩放、滚动、关闭还焦及文件名归属。 | RC2b 真窗 [同排失败胶囊](evidence/m2/rc2b/m2-3-error-capsules.webp) · [发送前](evidence/m2/rc2b/m2-3-error-before-send.webp)。预览器定向复核 [单图](evidence/m2/viewer/01-single.webp) · [五档缩放](evidence/m2/viewer/03-zoom-menu.webp) · [放大到 200%](evidence/m2/viewer/07-zoom-200.webp) · [窄窗草稿](evidence/m2/viewer/08-draft-narrow.webp) |
| M2.4 | 流式思考、8 类 `RenderBlock` 富内容、SVG 预览切换、超链接、30 px 底栏、上下文环、60 s 连接状态行 | 增量与最终历史一致，不漏段；SVG 默认预览且可切代码；HTML 仍按普通代码块渲染；超链接直开右侧抽屉 WebView（非 HTML 的 `local://` 走阅读抽屉）；底栏左仅用量内存 | RC2b 图集通过，预览器定向通过 | `m2_rich_content`、`m2_formula_finishes_without_user_input`、`m2_stall`、`m2_usage_breakdown_select_and_refresh` 和 L2.5 的 `rich`。真窗校验流式、思考折展、SVG 双向切换与上下文。M2.4-05 对照悬停前、悬停中和移出后。仅中图在原框内放大 1.075 倍，预览从第 3 张开始。M2.3-10 的已发图片检查覆盖跨页保留缩放。 | RC2b 真窗 [富内容](evidence/m2/rc2b/m2-4-rich.webp) · [五图原位](evidence/m2/rc2b/m2-4-gallery.webp) · [悬停中图](evidence/m2/rc2b/m2-4-gallery-hover.webp) · [移出复原](evidence/m2/rc2b/m2-4-gallery-reset.webp)。预览器定向复核 [已发第 3 张](evidence/m2/viewer/09-sent-third.webp) · [窄窗正文](evidence/m2/viewer/10-sent-narrow.webp) |
| M2.5 | `El::virtual_rows` 万条锚定、跟随、跨屏选择、居中搜索、链接提示、右侧非模态抽屉与 `webview.rs` | 万条流式锚点不漂移；宽窗抽屉挤压正文且正文可操作；点击超链接直开抽屉且退出零残留（边界见 [decisions.md](decisions.md)，macOS 仅骨架未实测） | RC2b 自动项和真窗通过，L4 待签收 | `m2_long_history_drag_and_follow`、`m2_search_during_stream`、`m2_webview_resource_boundary` 和 L2.5 的 `cold`。真窗校验三类网页的正文、脚本、样式、图片、关闭与临时目录回收。M2.5-07 校验标题、链接和代码的可见摘要，保留大小写和字面符号。直接按 Esc 恢复草稿、选区和焦点。 | RC2b 真窗 [标题命中](evidence/m2/rc2b/m2-5-search.webp) · [链接命中](evidence/m2/rc2b/m2-5-search-links.webp) · [窄窗阅读](evidence/m2/rc2b/m2-5-reading-compact.webp) · [本地网页](evidence/m2/rc2b/m2-5-local-html.webp) · [会话网页](evidence/m2/rc2b/m2-5-session-html.webp) · [外链](evidence/m2/rc2b/m2-5-online.webp) |
| M2.6 | 中断、重试、引导、后续消息、队列栏（提前发送/编辑/撤回）、`/usage`（排除暂停/继续按钮） | 忙闲、关自动重试下手动重试仅发 1 次、带图重建与撤回不误删重名消息；队列项绑定稳定 ID | RC2b 回环通过，实模未重跑 | `m2_queue`、`m2_rpc_failure_and_stale_end_cannot_release_the_queue`、`m2_manual_retry_inputs` 和 L2.5 的 `delivered`、`steer`、`retry`、`shutdown`。真窗校验停止、队列图片与落盘顺序。 | RC2b 真窗 [用量](evidence/m2/rc2b/m2-6-usage.webp) · [同名项](evidence/m2/rc2b/m2-6-duplicates.webp) · [带图编辑](evidence/m2/rc2b/m2-6-edited.webp) |
| M2.7 | 侧问、便笺、追问、确认注入、侧问历史与取消 | 概览详情互斥、独立草稿、并行不互停、未确认不入主历史、确认仅写一次 | RC2b 通过 | `m2_aside` 和 L2.5 的 `stop_aside`、`retry_aside`、`branch`。真窗分别核对取消、确认及重启后的会话 ID、消息顺序和唯一性。M2.7-04 查看主会话、返回活动侧问和新建侧问按条件出现。独立 Worker 旅程验证配置分流和即时命令。 | RC2b 真窗 [侧问](evidence/m2/rc2b/m2-7-aside.webp) · [有打开标签](evidence/m2/rc2b/m2-7-topics-active.webp) · [关闭后](evidence/m2/rc2b/m2-7-topics.webp) · [确认注入](evidence/m2/rc2b/m2-7-inject.webp) · [重启后](evidence/m2/rc2b/m2-7-reopen.webp) |

<details>
<summary>RC1 历史记录，包括原版真窗、便携包、实模和资源测量</summary>

本次验收使用 **2026-12-27 的 Windows x64 RC1**，基于 `dev4.0` 的 `389fce1` 工作区，源码摘要 `458df847584f`，规格摘要 `b2d1269ac92e`。保留并发的 M1 用例、断言与门禁改动。范围按[原型矩阵](ui-spec.md)和[决策](decisions.md)执行，麦克风禁用，录音归 M8.3。macOS 只预留 WKWebView 骨架，未编译或实测。

- **源码门禁通过**。运行编号为 `20261227-115740-4267da3f83`（`--milestone --base 389fce1`）。Python 26 项、Bun 28 项、Rust L1–L2.5 共 134 项和 L3 三项，合计 191 项。两个 TypeScript 包的类型检查和 A–D 均通过。PR 阶段 75.46 秒，超过 60 秒提示线。64 条行为都有本轮通过的源码断言，其中 [M2 的 34 条](manual-acceptance/m2.md)对应 89 处源码检查。真窗、实模与便携包单列。
- **独立 L3.5a** 使用调试程序 `2495cad2c232`，运行 `8430e7637fe440218e303daaa9b65d5a`。M2 完整流程 321/321 步，16 条行为的 37 个检查点逐一匹配。停止操作耗时 111 ms，随后等待 11 ms 确认状态。回环共 8 次请求，只有目标消息收到 1 张图片。重启后只读核对 1 个会话、13 条消息、20 个块，无重复记录和异常助手消息。3 次无障碍审计均为 0 项，退出清理无错误。
- **Windows 便携包** 为 `catboy-dev4.0-m2-rc1-win32-x64.zip`，236,393,034 字节，SHA-256 为 `66319aa291b3ce7a463f27304096f74cad5ed88c887c30478bfed9b9bcc8ab87`。5 个文件的 CRC 与解压前后散列一致，已核对原生库来源，未打包凭据。主程序 `57921a6cf119`，程序与运行时摘要 `5d3e1c012865`。包来源摘要 `cfbdfcadf774` 按门禁规则排除开发目录原生库。
- **正式包和同源 JS 兼容包** 均通过内嵌回环自检及 M1、M2 的 release L2.5。万条历史中 50 条尾页读取 p95 分别为 0.1932 与 0.2044 ms，首次搜索含全量读取分别为 82.82 与 82.41 ms。
- **正式包 L3.5b** 运行 `1fff99e7640e44acaeb9cf91466e9453` 通过 91/91 步。独立 QA 从解压包冷启动，向 `kimi-code/k3.2-flash` 发送 1 条中文消息，未启用 inspect 或回环。第 5 帧在思考，仅第 24 帧捕获未完正文，有 8 行正文和第 9 行序号，仍显示“流式回复中”和“中断”。末帧有完整 12 行，发送按钮恢复。只读检查 1 个会话、2 条消息、3 个块，无重复或异常助手消息，临时认证库随隔离目录销毁。

**M1 回归** 使用同一调试程序。完整流程 `4ecce72e9a5f4fab8f2e7a71b4cdb3be` 通过 268/268 步，匹配 [M1 规格](manual-acceptance/m1.md)的 18 条真窗行为。拒绝未落盘，放行只写一次，退出后再次核对。两次重启前后记录数依次为 14、14、16、16、18，末次 3 个会话、27 个块。此前思考按钮的无障碍名称不一致已修复，折展前后都有反例断言。M1 的风景实模和外部目录启动实模未在本轮重验。

独立 QA 按 **12 个维度** 复核三轮共 99 张真窗截图，已测路径未发现 P0 或 P1。M2 主要覆盖浅色、1.25 倍缩放、1280×820 和 640×480。未穷举所有主题、强制高对比、光标及 Tab 次序。60 秒连接状态行在 L2 验证。

RC1 发现的五项界面差异已在 RC2b 复核。后续新增的预览器检查以本节开头的定向结果为准。

### 本次拦截过的错误

- 在聚焦过弹层后打开历史搜索会崩溃，Windows 恢复富内容时有栈溢出。分别用 `m2_history_after_focused_modal`、`m2_windows_stack_for_restored_rich_transcript` 和真实重启复查。可执行文件主线程栈预留 4 MiB，初始提交 4 KiB。
- 异步粘贴曾写入切换后的输入框。`m2_delayed_raw_paste_keeps_draft_ownership` 与 `m2_native_paste_does_not_follow_a_switched_session` 区分会话、队列项、侧问和用户已改动的草稿。
- JS 兼容包在空缓存下曾另取原生包，词预测超时。离线解析测试修复前找不到模块。两种成品现均在空缓存自检，`pleas` 补成 `please`，立即退出仍留下非空预测快照。各测 6 个退出时点，Windows 作业对象均无残留，日志无反馈丢弃或租约释放错误。
- 旧退出断言只检查内存，Worker 数仍可为 1。修前单测得到 `(0, 1)`。现核对读平面及末次通知均为 `(0, 0)`，两条真实旅程均在有活跃 Worker 后执行退出检查。

### Windows 资源与响应时间

内存单位为 MiB。使用 `scripts/bench_4_0.py` 采样。源码 B 使用 10 个重会话，每个 200 轮，循环驱逐与恢复 20 次。4 个检查点的冷态私有工作集均低于同轮热态，恢复后 4 次都能编辑。

| 采样场景 | WorkingSetPrivate | PrivateUsage | WorkingSet |
| --- | ---: | ---: | ---: |
| A，单进程 10 个 Worktree | 209.15 | 505.80 | 246.03 |
| B，第 5 轮冷态 | 251.46 | 554.96 | 289.85 |
| B，第 20 轮热态 | 279.65 | 575.00 | 319.58 |
| B，第 20 轮冷态 | 263.40 | 565.01 | 303.34 |
| 长对话，尾页 | 10.37 | 11.73 | 37.00 |
| 长对话，首次展开 | 46.73 | 49.91 | 76.61 |
| 长对话，第 5 轮 | 49.71 | 53.22 | 79.69 |
| 长对话，第 20 轮 | 53.81 | 57.21 | 83.81 |

- B 冷态私有工作集和提交量分别增加 11.94 和 10.05，限值为 16.00 和 27.75。保留[历史 18.89 MiB 超限记录](tech-selection.md#40-源码门禁复查)。从本次基线到 RC1 的 6 次独立里程碑运行，私有工作集增量为 11.94–12.50 MiB。各候选均按原阈值通过，历史波动原因尚未确定。
- A 的 4 个独立仓库热复用 20/20。C 观察到的 LSP 进程峰值为 3，5 次驱逐后目标进程存活数为 0，退出后无孤儿进程。D 用 2,400 轮、12,000 个块切换 100 次，p50 为 0.6087 ms，p95 为 0.7734 ms，低于 16 ms。

**长对话与复用** 使用 [conversation 套件](testing.md) 独立测量 3 批。每批两份历史，每份 10,000 条、50,000 个块。共 120 次只读切换，0 命令、0 Worker。63 次后台展开全量记录的中位数 204.32 ms，p95 为 222.90 ms。P04 / P05 分别记录 300 次中文输入和 360 次滚轮事件到 Rune 离屏帧完成的耗时，p95 为 1.33 / 2.41 ms，p99 为 2.02 / 3.42 ms。输入阶段的 300 条命令均为本机词预测。物理屏幕呈现延迟和刷新间隔未测。

P06 / P08 以窗口所在进程树为范围。每阶段静置 3 秒取 3 个样本，各批先取中位数再跨批取中位数。第 5 至 20 轮三列配对增量的中位数为 4.06 / 3.99 / 4.08 MiB。本次不沿用旧架构的专项阈值，也不能由 20 轮推出长期内存恒定。

**公式成本** 按同源 release 构建实测。关闭公式时主程序为 71,683,072 字节，启用后 73,906,176 字节，增加 2,223,104 字节（2.12 MiB）。启用版散列与解压包相同。三批离屏测试均在 0 Worker 下完成，公式就绪耗时为 35.85、35.49、35.55 ms。每阶段静置 3 秒后取 3 个样本，总计 27 个。下表为每批中位数的中位数，单位 MiB。

| 同一窗口内的阶段 | WorkingSetPrivate | PrivateUsage | WorkingSet |
| --- | ---: | ---: | ---: |
| 纯文本代码 | 8.67 | 9.82 | 36.33 |
| 公式排版完成 | 11.71 | 13.45 | 41.62 |
| 回到纯文本代码 | 9.46 | 10.83 | 39.46 |

**便携包冷热回收** 独立于源码 B，使用各自包内的 Worker 和标准输入输出。每包 3 批，每批 10 个重会话、20 轮驱逐与恢复。每 5 轮核对 4,000 条消息的 ID、顺序与答复归属，共 24 个检查点，均通过。热态和冷态各静置 2 秒后取 3 个样本。以下只计 Worker，按批内及跨批中位数报告，单位 MiB。

| 包及阶段 | WorkingSetPrivate | PrivateUsage | WorkingSet |
| --- | ---: | ---: | ---: |
| 正式包，第 5 轮冷态 | 154.19 | 395.22 | 213.68 |
| 正式包，第 20 轮热态 | 183.82 | 426.18 | 243.81 |
| 正式包，第 20 轮冷态 | 168.01 | 409.98 | 228.00 |
| JS 兼容包，第 5 轮冷态 | 211.58 | 503.20 | 246.17 |
| JS 兼容包，第 20 轮热态 | 246.63 | 528.41 | 281.43 |
| JS 兼容包，第 20 轮冷态 | 226.14 | 515.17 | 260.94 |

同批配对，第 5 至 20 轮冷态三列增量中位数为正式包 13.89 / 19.25 / 14.40 MiB，JS 包 14.41 / 11.97 / 14.62 MiB。所有检查点退冷后私有工作集下降，正式包下降 15.04–19.68 MiB，JS 包下降 16.65–21.25 MiB。

### Windows 便携包对照

**双包交互** 使用固定安装目录和本机回环，每包 12 批。两包合计 312 个请求和 576 次切换，切换均为 0 命令且 Worker 数不变。24 次停止均可再发。下表单位为 ms，首段正文从按下发送键算起，切换计至下一次离屏帧完成。p95 取升序样本第 ⌈0.95n⌉ 项，12 个样本时即最大值。

| 场景 | 正式包 | JS 兼容包 |
| --- | ---: | ---: |
| 首次发送至正文，中位数 | 425.27 | 1,040.55 |
| 热会话续问至正文，中位数 | 20.41 | 20.30 |
| 重启后续问至正文，中位数 | 678.14 | 1,657.91 |
| 切换会话，p95 | 4.29 | 4.37 |
| 停止至结束，最大值 | 24.56 | 23.98 |

按[历史说明](tech-selection.md)区分持久化温度与真实存活数。24 次重启后，侧栏 A 的 `was_hot` 仍为真，B 为假。切回两者前后均为 0 Worker，追问 A 时全部进入唤醒状态，启动 1 个 Worker 并携带上轮历史。

另用 0、100 和 1,000 个纯冷会话测试启动。两包在后两档分别切换 100 次，合计 400 次，命令和 Worker 均为 0。1,000 个会话时，选择至离屏帧完成的 p95 分别为 0.70 ms 和 0.60 ms。

**新目录首启波动** 单独测量。正式包在 3 个新目录的离屏首帧分别用时 82、78、68 ms，从启动到首次正文为 5.22、1.43、1.37 秒。JS 兼容包到首次正文为 2.91、6.99、7.25 秒。另用 `startup-probe` 直接测 Worker，正式包最慢一次在 7.13 秒后完成鉴权，其中创建进程 4.19 秒、首次 ping 2.82 秒、鉴权 0.12 秒。同一目录第二次共 0.26 秒。两组测量独立，未确定波动原因。

**并发和退出** 通过真实 Supervisor 调用两种包内 Worker。每种并发度各测 3 批，90 路回复都按会话核对流式内容和最终记录。下表为持续输出时整个作业进程树的中位数，单位 MiB。WorkingSet 含可共享页面。

| 同时输出 | WorkingSetPrivate | PrivateUsage | WorkingSet |
| --- | ---: | ---: | ---: |
| 正式包，1 路 | 128.17 | 367.68 | 202.93 |
| 正式包，4 路 | 495.75 | 1,461.15 | 752.54 |
| 正式包，10 路 | 1,228.98 | 3,696.55 | 1,849.92 |
| JS 兼容包，1 路 | 193.17 | 480.13 | 242.21 |
| JS 兼容包，4 路 | 750.34 | 1,868.21 | 904.73 |
| JS 兼容包，10 路 | 1,850.58 | 4,568.73 | 2,215.05 |

空启鉴权完成后，探针 Worker 分别在 20.18 秒和 20.20 秒退出。另测 4 路正常对话完成后的空闲回收。使用生产超时，最后一个 Worker 分别在 241.86 秒和 241.62 秒后退出。再等 5 秒，两个包均为 0 热会话、0 Worker。进程树的 WorkingSetPrivate / PrivateUsage / WorkingSet 为正式包 6.72 / 7.73 / 20.48 MiB，JS 兼容包 6.88 / 8.09 / 20.64 MiB。

7 项独立测量（`conversation`、`math`、`recycle`、`all`、`startup-probe`、`fresh-path`、`reap`）共 76 组隔离试验，均运行完整。复核了 291 份进程树样本和 144 份独立 Worker 样本。

</details>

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
| F04 | M2 | 万条消息上翻、跨屏选择、搜索与复制 | `El::virtual_rows` 锚点不漂移，命中与复制一致，回底继续跟随 | RC2b 通过（L2、L2.5、L3.5a） | 万条历史的跨虚拟行拖选、流式锚定和 103 条逐条复制由 L2 检查。真窗核对[搜索与草稿](evidence/m2/rc2b/m2-5-search.webp)。 |
| F05 | M2 | 流式追加、尾段回写、8 类 `RenderBlock` 超长代码、图片、大 Diff、重建 | 无重复/缺段/截断/旧内容复活 | RC2b 通过（L1、L2、L2.5、L3.5a） | 按块核对长正文回写和重建，真窗复核[富内容](evidence/m2/rc2b/m2-4-rich.webp)和[重启后的图片](evidence/m2/rc2b/m2-7-reopen.webp)。 |
| F06 | M2 | 中文 IME 合成取消、表情、撤销、多行粘贴 | 候选框跟随、合成零请求、提交一次光标准确 | RC2b L2 合成取消与确认通过，真实候选跟随待 L4 | `m2_editor_and_ime`、`m2_jump_grapheme_and_kill_ring`、`m2_clipboard_and_submit_once` 和[多行编辑](evidence/m2/rc2b/m2-1-tall.webp)。 |
| F07 | M2 | 带图排队并在生成中重建表面再放行 | 队列（稳定 ID）与 `<= 512 KiB` 分块附件保留，图文各到达目标一次 | RC2b 通过（L1、L2、L2.5、L3.5a） | L2.5 在生成中重建窗口，逐条检查同名项和图文送达。真窗复核[队列缩略图](evidence/m2/rc2b/m2-6-edited.webp)和重启后的同一张图片。 |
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
