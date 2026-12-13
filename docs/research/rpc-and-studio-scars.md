# RPC 与 OMP Studio：真实故障伤疤

查询日 2026-12-13。只用 GitHub API / `gh search` 的现场结果，以及当日从 `master` 读到的源码。议题里的文件行号是报告者或维护者在该版本写下的，没有在当日 `main` 上逐行复验；能复验的路径单独标明。已关闭不等于已修好：下面凡是「拒绝做」「只修了一半」「修完又复发」都按评论原文写。

## 快照

| 仓库 | 查询时尖端 | 用途 |
| --- | --- | --- |
| [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi) | `main` `ae9815625f6bf6db8259618b88b2966dde5d6036`（2026-12-13 13:10:21 UTC） | Issues / PRs。未重读当日 `rpc-mode.ts` |
| [FaqFirebase/pi-desktop](https://github.com/FaqFirebase/pi-desktop) | `master` `caeaece60e89d0876c427f701f055a38f7aeefcd`（2026-12-11 22:19:55 UTC，说明文字为 `docs(site): set version to 0.2.4-alpha`） | 读了 `src/main/pi-rpc-manager.ts`、`process-tree-kill.ts`、`session-claims.ts`，并检索了 `pi-binary-resolution.ts` |
| [the-snowpear/omp-studio](https://github.com/the-snowpear/omp-studio) | `main` `65dac4078bd74ae7da4e9d10d37c7da09892af12`（2026-12-13 12:54:33 UTC，`Prepare OMP Studio 0.2.17…`） | Issues / PRs。未克隆补丁树 |

桌面宿主在议题里反复出现，不是猜测：Refract（`omp --mode rpc-ui`）、Paseo、Herdr Core、Orca 的 ACP Chat UI、oh-my-claude。pi-desktop 是公开源码里仍走原版 `--mode rpc` 的 Electron 客户端。

## 结论

1. **原版 RPC 会在宿主全速读 stdout 时自己退出。** 一条约 21 MB 的工具结果被复制进 5 个帧，再经 v2 base64 分块放大；128 MiB 的 spool 上限量的是 OMP 自己的泵落后，不是宿主没读。进程以 code 1 死在回合中途。[#22690][o-22690]
2. **Plan / pause / formDialog / 多数 TUI-only 斜杠命令仍然到不了 RPC。** `/plan` 没有 `set_mode`；`/pause` 没有 `pause`/`resume`；`formDialog` 未实现，`ask` 的 option notes 丢失；`/vibe`、`/loop`、`/collab` 被维护者明确拒绝接到 RPC，发成 `prompt` 文本会进模型而不是进命令。[#5380][o-5380] · [#17371][o-17371] · [#20156][o-20156] · [#18719][o-18719] · [#18079][o-18079]
3. **审批帧曾经和普通 `select` 无法区分；修完仍缺关联键。** [#22046][o-22046] 由 [#22406][o-22406] 合入 `approval: true`（2026-12-11）。带 `toolCallId` 的 [#22135][o-22135] 在查询时仍 open。宿主只能靠时序对工具调用。
4. **pi-desktop 的硬墙是「进程启动参数 + 通用对话框」，不是一套审批/计划协议。** 当日源码把 mode 写死为 `rpc`（仓库内检索 `rpc-ui` 为零命中）。权限模式靠重启进程改 `--tools`；Windows 要自己改 TEMP、等句柄、用 `taskkill /T`；会话互斥是自己的 claim 文件，不是上游 lease。
5. **Studio 的补丁换来另一组 Windows / 升级 / 审批伤疤。** smoke 的 `finally` 在删 daemon 目录时 `EBUSY`，失败候选进隔离目录且反复解压；Bridge 目录 `icacls` 失败后快照仍像在线，发送落入 `OUTCOME_UNKNOWN`；渲染进程堆到 3.76 GB 后窗口纯色空白。升级要重放 seam，打包会漏 peer、漏 `+x`、沙箱 preload 拉进 `node:child_process`。

## 1. 原版 `oh-my-pi`：RPC / 租约 / Windows

### 1.1 出站回压：从撑爆磁盘到误杀健康会话

[#16139][o-16139]（2026-10-18 起，2026-12-03 以 `completed` 关闭）记录桌面宿主把 agent 以 `--mode rpc` 拉起后，一条 353 KB 的 `edit` 流了 25 分钟，spool 涨到 99 GB；强制杀掉进程（Windows `TerminateProcess` / SIGKILL）不跑 `exit` 清理，留下 `omp-rpc-output-*`。维护者 2026-10-25 写明当时**没有 PR**，上限和清扫还在等决定。同线程指出 `messageUpdates: "delta"` 只能去掉会话自己的 `partial`，去不掉重复快照。

[#21437][o-21437]（2026-12-04 关闭）把未交付 spool 定为 128 MiB：超过则删 spool、dispose 会话、exit 1。这是给「宿主停止读 stdout」准备的。

[#22690][o-22690]（2026-12-12 仍 open；OMP 19.5.1 与 19.4.9，`rpc` 与 `rpc-ui`，协议 v2）证明这个上限会打在**仍在全速读**的宿主上：

- 一条结果进 5 个帧：`tool_execution_end`、`message_start`、`message_end`、`turn_end`、`agent_end`。`compactTerminalFrame` 用 deep-equal，而 `message_end` 给助手消息打了 `completedAt`，`agent_end` 里没有，匹配在第一条助手消息处停下，后面的工具结果再送一遍。
- v2 对超过 1 MiB 的帧做 base64 `rpc_chunk`，线放大约 1.334×。5 份约 6.67×。128 MiB / 6.67 ≈ 19.2 MiB JSON。实测 20 MB 通过，21 MB exit 1；宿主当时只读到 0.4–0.7 MiB。
- `rpc-output.ts` 的 `#unread` 计的是「已进 spool、还没写入管道」的字节。`#pump` 每次 64 KiB 且要等事件循环。大结果刚产生时循环正忙，泵在头 0.35 s 只挪了 0.5 MiB。上限在这一窗口把整段突发算进去。
- 真实现场是 `git worktree add` 三次，bash 把 2,829 张 `write` 卡放进 `details.changes`（22.4 MB）。[#22291][o-22291] 在 19.4.10 收掉了 bash/eval 的 change card 触发器；扩展和 MCP 结果仍无上限。作者用 `set_event_filter` 丢掉 `turn_end` 把天花板从约 20 MB 抬到约 25 MB；进程中途退出后，在同一会话文件上重启并发送 `resume`（19.1.0+）继续该回合。

相邻：[#21680][o-21680]（open，19.4.1/19.4.2）worker 子代理对主线程的同步 RPC 期限 120 s。主线程卡住时，会话按 120 s 一个个失败，日志要等主线程恢复才落盘。19.4.2 去掉了「终端 stall」这一种触发，任何超过 120 s 的主线程阻塞仍会拆掉 worker。

### 1.2 交互缺口：GUI 宿主反复撞上的同一面墙

| 议题 | 状态（查询日） | 伤疤 |
| --- | --- | --- |
| [#5380][o-5380] | open（2026-07-14 开，2026-11-13 仍更新） | 没有 `set_mode`。Paseo 用 `omp --mode rpc`，无法在会话中途进出 plan。议题里的「36 条命令 / plan 与 rpc 互斥」是 2026-07 的描述，行号未在当日 `main` 复验 |
| [#17371][o-17371] | open（2026-10-29，2026-12-13 仍更新） | `/pause` 只在 TUI。RPC 只有 `goal` 的 pause。`abort` 会取消在途工作。Refract 在 18.13.3 上要求安全边界暂停。关联 #13281（TUI-only builtin） |
| [#20156][o-20156] | open（2026-11-22，18.22.2） | RPC UI 没有 `formDialog`。`ask` 退回逐字段，option notes 到不了模型。单选还拒绝 `selectedOptions` 与 `customInput` 并存。Refract 跟踪 stuarthopwood/refract#1989 |
| [#22046][o-22046] / [#22406][o-22406] / [#22135][o-22135] | 议题 2026-12-11 `completed`；#22406 同日合并；#22135 仍 open | 审批 `select` 不带 `approval`。collab 路径已经转发。#10427、#9547 曾把结构化审批挂起问题标成 stale。#22406 只加 `approval: true`。宿主 dprRobo（2026-12-10）写明没有 `toolCallId` 就只能靠时序对上工具调用 |
| [#19523][o-19523] / [#19527][o-19527] | 2026-11-17 关闭并合并 | `login-warning` 在 `onAuth` 之前被 RPC 拒绝，Antigravity 无法从 RPC 登录。修复后风险确认走普通 `extension_ui_request` `input`（`placeholder: "yes"`）。**帧上没有 `riskAcknowledgement`**，宿主只能把警告当普通输入 |
| [#21554][o-21554] / [#21556][o-21556] | 2026-12-04 关闭；PR 同日合并 | `antigravity-cli` 在 `open_url` 之后用 `prompt.secret`。RPC 拒绝 secret，提供者把错误改写成「try signing in again」。合并的 PR 标题是 *preserved masked oauth input errors*。未重读 diff，不能说 secret 粘贴已经可用，只能说掩盖后的错误被保住 |
| [#18719][o-18719] | 2026-11-27 关闭 | 维护者：Vibe/Loop 依赖 interactive-mode，「We are not extending their lifecycle to RPC at this time。」`/vibe`、`/loop` 作为 `prompt` 会变成用户消息；曾有模型自己起了一个后台 bash，并没有进入 loop |
| [#18079][o-18079] / [#22726][o-22726] | 议题 2026-11-27 关闭；PR 2026-12-13 仍 open | 「Collab hosting currently belongs to interactive sessions。」`get_available_commands` 不含 collab；`collab.autoStart` 不在 RPC 触发。#22726 想从 rpc/rpc-ui 挂 collab，查询时未合并 |
| [#21766][o-21766] / [#8007][o-8007] | 均 open | 非 TUI 前端不能 `runCommand`、不能替用户答对话框（plan review 的 `resolvePlanReview` 是例外）、不能任意 `invokeTool`。oh-my-claude 的 E2E 里 `ask` 必须有人守在终端 |
| [#17029][o-17029] | open（18.12.6） | Cursor `AskQuestion` 被无条件 `rejected`（`Interactive questions are not implemented by this client`）。绕过是让模型改调 omp 自己的 `ask` |
| [#9846][o-9846] | open（2026-08-26） | 仍只有 stdio JSONL。HTTP/SSE/WebSocket 传输未被接受。远程或浏览器宿主必须自己包住子进程 |
| [#19021][o-19021] | open（18.19.0） | 会话层 `fork(entryId)` 能从任意轮切开；ACP `session/fork` 没有切点，总是从尖端分叉。Orca 对 Claude/Codex 能「从这条回复分叉」，对 omp 只能分最新一条 |
| [#22464][o-22464] | open（2026-12-10） | `/schedule` 的添加/列表/取消没有 RPC 面。宿主自建计时器会和 TUI 的限流重置调度不一致 |
| [#21958][o-21958] | open（标题，正文未全文核对） | 标题称 2025 代 MCP server 的 elicitation 全部坏：initialize 只声明 roots，`elicitation/create` → MethodNotFound。TUI 同样中招，不是 RPC 独有 |

登录修复留下的宿主义务：风险确认看起来像普通 `input`，答的不是 `yes` 就取消。secret 提示仍是另一类失败，错误文本曾经被提供者吞掉。

### 1.3 租约、共享 daemon、Windows 进程树

[#16944][o-16944]（open，2026-10-24 开，2026-12-08 仍更新）`FileSessionStorage.claimSession()` 捕获 `tryAcquireSessionLease()` 的运行错误后返回空 release。接口把「有 release 函数」当成「已获得所有权」，于是 journal 在没有租约时继续写。报告指向 `packages/coding-agent/src/session/session-storage.ts`（blob `f99022ea`）。这是桌面多开或 daemon 不可用时的静默双写，不是 UI 问题。

[#22618][o-22618]（2026-12-12 关闭，[#22619][o-22619] 同日合并；Paseo getpaseo/paseo#7845）`Bun.spawn({ detached: true })` 在 POSIX 只 `setsid()`，共享 `__omp_worker_daemon` 仍是拉起它的那个会话的子进程。宿主按 PPID 砍进程树会带走 daemon。连接已丢时 `LeaseHandle.release()` 仍要发 `release`，`assertConnected` 从 `SessionManager.close()` 抛出。修复是 POSIX double-fork 重新挂到 init，丢失连接的 `release()` 本地完成。维护者写明**只在 Linux 复现，未在 macOS 验证**。Windows 侧更早的同类问题是 [#20722][o-20722] / [#20723][o-20723]（2026-11-27 合并）：`UV_PROCESS_DETACHED` 不含 `CREATE_BREAKAWAY_FROM_JOB`，关掉拥有者终端的 job 会杀掉 daemon 和其他会话的服务。Herdr Core 是报告方。修复走原生 `spawnBreakaway`；若 job 禁止 breakaway，daemon 仍留在 job 里。维护者当时没有 Windows 主机，没跑 Herdr 的复现。

[#22121][o-22121]（2026-12-07 由 can1357 关闭，#22124）`omp gc --archive` 只看状态和 mtime，不拿会话树租约。`--compress` / `--strip` 会 `tryAcquireSessionTreeLeases`，archive 不会。父会话或子会话还持有租约时，文件仍被搬走。已修：预览和执行都把持有租约的树算作 skipped active。

[#21726][o-21726]（2026-12-04 关闭，macOS，omp 19.4.3）Chrome 侧栏的 `omp --mode rpc` 子进程活了 8 天以上，`agent://peers` 仍把它当成普通会话。维护者未能在「stdin EOF / SIGTERM / SIGKILL native host」三条路径复现：子进程会随管道关闭退出。现场 `lsof` 显示 native host 的 stdio 仍连着 Chrome，所以宿主没有 EOF。结论指向 Chromium MV3 native messaging 不关端口，不是 OMP 在 EOF 后故意留进程。对桌面宿主的教训是：不能假设「面板关了，rpc 子进程一定没了」；要自己收进程树，不能只信 `agent://peers`。

## 2. pi-desktop：原版 `--mode rpc` 客户端的绕过和硬墙

源码锚点：`master` `caeaece`。`src/main/pi-rpc-manager.ts` 把 `RPC_MODE` 定为 `'rpc'`，`buildPiArgs` 始终 `--mode rpc`。2026-12-13 对仓库的 code search `rpc-ui` 无命中。因此内置 `ask` 的 HTML `form`（只在 `rpc-ui` 绑定）这条上游能力，这个客户端默认用不到。它实现了 v2 `rpc_chunk` 重组（默认 64 MiB / 1 MiB，等 `ready` 里的广告值），以及 30 s 命令超时、最多 64 个在途响应。阻塞 UI 期间，`prompt` 不设响应超时。

### 2.1 启动：沉默不是死亡，短超时会误杀

[#58][p-58]（2026-08-27，2026-08-29 关闭）：15 s 超时在本地 llama.cpp 上杀掉仍在 prefill 的进程。9 个包、41,058 token，prefill 22.5 s；冷缓存 34 s，热缓存约 7 s。所以「用着用着就起不来」。当时的错误文案把 Windows `shell:true` 管道坏掉和「在等输入」写在一起，误导了排查。

[#98][p-98]（2026-09-30，2026-10-15 关闭）：另一支是完全无 stdout。Windows 工作区初始化超过 20 s 沉默窗口；干净目录 1.27 s 就有输出。关掉扩展发现、skills、AGENTS.md 仍超过 22 s。MCP 是 lazy 的，不是启动时连接。

当日源码把这两条写进注释，并改成：

- 就绪探针是 `get_state`（O(1)），按请求 id 关联，成功或 unknown-command 都算活。探针每 750 ms 重发，防 stdin 还不可写。这是 [#16][p-16]（2026-07-10 合并）相对 `get_available_models` 的收紧。
- 20 s 只切到「仍在加载」提示；硬超时 120 s。**只有崩溃才重试一次**；超时不重试，避免再烧满一个窗口。
- 错误文案只描述流上实际看到的东西，避免再把 #58 说成管道坏了。

[#45][p-45]（2026-07-27 关闭）是解析失败：用户把可执行文件指到 nvm 下的 `cli.js`，仍报 `Pi binary not found at resolved path: pi`。`pi-binary-resolution.ts` 的注释写明桌面启动器 PATH 极瘦、版本管理器把全局包装在按版本目录里、Windows 用 shim。`OMP_FALLBACK_BINARY_WINDOWS` 是 `omp.exe`，`PI_FALLBACK_BINARY_WINDOWS` 是 `pi.cmd`。`cmd-escape.ts` 处理 `shell:true`（Node 自 CVE-2024-27980 起拒绝直接 spawn `.cmd`/`.bat`），并警告引号内的 `%` 仍会在 cmd 阶段 1 展开。

[#134][p-134]（2026-11-23，Windows，0.2.2-alpha，2026-11-27 关闭）：CLI 的 `.cmd` 包装只给子进程设 `PI_CODING_AGENT_DIR`。桌面索引读的是 Electron 主进程环境，回落到 `%USERPROFILE%\.pi\agent\sessions`，历史看起来是空的。把变量设进启动桌面的环境才出现。这是「GUI 和 CLI 不是同一个环境」的硬墙，不是会话格式问题。

### 2.2 Windows 进程：没有组、句柄不放、TEMP 被锁

当日 `pi-rpc-manager.ts` / `process-tree-kill.ts`：

- Windows 子进程 `detached: false`。注释：`shell:true` 时 `detached` 会弹出独立控制台。
- POSIX 用负 PID 杀进程组。注释写明 **OMP 子代理在自己的进程组里，组信号打不中**，所以杀之前用 `ps` 拍子进程，再逐个发信号。Windows 没有组，`taskkill /T` 自己走树；`taskkill` 失败才 `proc.kill()`。强制杀死前等 3 s。
- `stopAndWait` 的注释就是「等到 Windows 放开 cwd/句柄」。普通 `stop()` 对 UI 导航是发出即忘。
- Windows 把子进程 `TEMP`/`TMP`/`TMPDIR` 指到 GUI 数据目录下的 `tmp`，避免 pi-subagents 在被锁的 `%LocalAppData%\Temp` 上 `mkdir` `EPERM`。退出时尽力删这个目录，锁住的项留到下次。POSIX 仍用系统临时目录，好让 OS 清理。

[#2][p-2]（2026-07-04）标题是 Windows 上 node-pty 重建要清掉 `NoDefaultCurrentDirectoryInExePath`。未读 diff。[#1][p-1] 标题是 Recent Sessions 里 Windows 会话路径要解码。[#126][p-126]（0.2.1-alpha，Win11，2026-11-07 关闭）每次启动弹 `Unauthorized IPC sender`，远程方法 `terminal:start`。[#118][p-118]（open）要求去掉 SmartScreen 警告，说明 Windows 安装包没有被系统当成已签名软件。

[#149][p-149]（2026-12-04 关闭）标题：八个测试在 Windows 上失败，断言是 POSIX 路径，fixture 没隔离开 `HOME`。这是客户端自己的 Windows CI 债，不是 RPC 帧问题。

### 2.3 会话互斥是本地 claim 文件

`session-claims.ts` 不调用上游 lease。注释：不同数据目录的实例（`usesOwnInstanceLock`）仍会读同一会话库，两个 agent 写同一文件会把对话拆开。claim 是共享目录里的小 JSON（pid + 路径），20 s 刷新，60 s 不刷新即过期；先写临时名再 hard-link，避免读到半截文件。这是宿主侧对 [#16944][o-16944] 那类「所有权失败仍写入」的补救，但是 pid 文件，不是 daemon 租约。daemon 被树杀或 job 杀掉时（[#22618][o-22618]、[#20722][o-20722]），这份 claim 不会知道上游 writer 已经丢了。

`buildPiArgs` 的另一处伤疤：不注入 `--session-dir`。注释写明强行把 OMP 指到 Pi 的根目录只会搬走「恢复的会话」，新会话被 OMP 忽略该旗标，同一对话拆成两棵树。恢复已有会话时也不再附 `--model` / `--thinking`，避免用「别的会话里最后选的模型」覆盖会话自己记下的值。fork 走启动参数 `--fork <path>`，不是会话中途的 RPC `fork`，也没有 ACP 那种切点（对照 [#19021][o-19021]）。

### 2.4 权限、继续、diff、图片：协议里没有的，客户端就做不到

[#123][p-123]（2026-11-03，2026-11-05 关闭）和 [#127][p-127]（2026-11-10，2026-11-26 关闭）是同一面墙的两侧。议题指向 `setPermissionMode`：保存设置后若 `piStatus === 'running'` 就 `restartPi()`，不看 `isStreaming`，在途回合被丢掉。Settings 里改同一项却不重启，`--tools` 只在 `src/main/ipc/pi-start-options.ts` 启动时生成（议题所引，当日未重开该文件）。离开 Plan/Read-only 后，UI 已显示新模式，会话仍是只读，直到进程碰巧重启。测量：切到只读后 75 分钟内 `bash`/`edit`/`write` 为 0。原版 RPC 没有中途改工具集的命令，所以客户端只能重启进程。这和 [#5380][o-5380] 的 plan 切换缺口是同一类。

[#147][p-147]（2026-11-30，omp 19.4.0，pi-desktop 0.2.3-alpha `1182bd8`，2026-12-04 关闭）：TUI 把 `.` / `c` 当成 continue，RPC 有 `resume`。客户端把 `.` 当成 `{ type: "prompt", message: "." }`，模型回答一个句点。议题写 `src` 里没有任何 `resume` 发送。关闭后是否已补上，本次没有重读 `pi-handlers.ts`。

[#152][p-152]（2026-12-08，2026-12-11 关闭）：工具结果里的图片被丢掉，只留 `block.type === 'text'`。模型看得到图（回复在描述图片），聊天不画。TUI 会画。议题指向 `chat-session-state.ts` 与 `message-parsing.ts`。这和 [#22690][o-22690] 引用的 #13635（图片被复制进多个帧）是两端：上游重复发送大媒体，客户端却把非文本块滤掉。

[#70][p-70]（2026-09-21，2026-09-25 关闭）：约 1015 个改动文件时，`file-service.ts` 的 `git diff` 用 `execFile` 默认 1 MB `maxBuffer`，Diff Viewer 失败。status 能数出 1015。议题写 OMP GUI 对同一仓库按 1000 文件截断/流式处理。这是客户端自己拉 diff 的硬墙，RPC 并不提供「整仓 diff 控件」。

[#65][p-65]（2026-09-14 关闭）：工作区指到 `$HOME` 时 chokidar/FSEvents 逃出边界，约 22k FD，UI 冻结，`git status` `spawn EBADF`。[#132][p-132]（2026-11-15，2026-11-26 关闭）标题：非英文 locale 下 `git` 子进程的本地化报错匹配不上英文正则。

## 3. omp-studio：补丁宿主自己的伤疤

Studio 不走 `--mode rpc`。下面是它自己的 Bridge / Runtime / Electron 在议题里留下的伤，以及这些伤和上一节缺口的对应关系。对应是架构判断，议题本身没有一篇写「因为 #5380 所以我们打补丁」。

### 3.1 从议题能直接读出的动机

- 审批不能是布尔值。 [#32][s-32]（0.2.2，Runtime `18.20.2-studio.5`，2026-11-17 关闭）Renderer 对配置审批提交 `once` / `session`，Runtime 也接受，但 `DesktopInteractionHost.#resign` 把高风险确认凭据一律绑到 `value: true`。`consume` 返回 `NOT_OWNER: Confirmation token is bound to a different operation`。批准到不了 Runtime，然后超时。他们已经有 interactionId、commandId、owner、lease generation、runtime epoch 这一套，比上游 `select` 重；绑错值就整单失败。
- [#76][s-76]（0.2.11，macOS arm64，2026-11-26）同一类「本会话允许 / 允许一次」再次失败，红字是「提交失败，卡片已保留」，没有错误码，不能重新拉取。维护者 2026-11-28：v0.2.12 改为保留输入、显示原始错误、重新同步后可重试。失败体验修好了，不表示凭据绑定不会再错。
- 冷草稿没有 Runtime 清单时，斜杠命令消失。[#104][s-104]（open，2026-12-11）`neutralCommandManifest()` 是空命令列表；`composerSlashCatalog` 只在 `manifest === undefined` 时回退可见目录，空清单被当成真目录，菜单只剩 `/local`。`can("mode.vibe.enter")` 在冷草稿为 false。必须先发一条消息预热。上游 [#18719][o-18719] 是「RPC 根本没有 vibe」；Studio 是「有命令，但没会话就广告不出来」。
- 未合并的 [#23][s-23]（2026-11-10 关闭，`merged=false`）把 Runtime 换成 `step --mode rpc --include-live-events`，仍走 Studio Bridge，并用 Rust shell 换掉 Electron。正文给的 RSS：egui shell 118 MB、Rust adapter 2.8 MB，对照 Node adapter 64 MB。这不能当作已发布架构，只能说明有人试过「Bridge 后面接一个普通 rpc 进程」并认为 Electron 宿主本身太重。标题里的 “Windows-capable transport” 没有在本次读完实现。

[#52][s-52]（2026-11-20 合并）把 Studio 迁到 OMP 19.0.1。 [#86][s-86]（2026-11-28 关闭，API `merged=false`）正文仍是一份升级账单：钉 `v19.2.1`（`b55cd1bb66`），四组 seam 加 overlay 按新契约重生成（journal-before-details、delivered-queue window、gitlink whole-reason、prediction change notifications），patchset `studio.3`。`npm run omp:verify:patches` 要在全新 19.2.1 checkout 上重放干净。查询时 `main` 已在准备 0.2.17，说明钉版本继续往前走；#86 未合并，不能把 `studio.3` 说成当时落地的补丁号。

### 3.2 Windows：EBUSY、Bridge ACL、隔离目录

[#87][s-87]（2026-11-30，2026-12-01 关闭）：Windows 上激活捆绑 Runtime `19.2.1-studio.4` 几乎总是自检失败。worker 探针是过的，失败在 `finally` 里删除 `C:\Users\<user>\AppData\Local\Temp\omp-daemon-smoke-*`：

```text
EBUSY: resource busy or locked, rm '...\omp-daemon-smoke-XXXXXX'
```

`smoke-test: ok` 写在 `finally` 之后，所以清理异常替换了成功。候选被移到 `.quarantine-*`，`current.json` 不前进。每次启动重复约 270 MB 解压加约 30 s 自检。报告者有 11 个隔离目录、约 2.9 GB。维护者：0.2.13 / Runtime `19.2.1-studio.13` 让 smoke 自己管 daemon 生命周期，并记住相同的拒绝载荷，避免反复解压。

2026-12-05 的跟帖（Studio 0.2.14，Win11 22631，当前 `.13`，候选 `19.2.1-studio.17`）说自检再次失败，候选再次隔离，`.13` 仍能启动。这次日志是 `smoke-test: daemon 在探针完成前退出 (0)`，daemon 日志已经 `omp daemon listening`。哈希与 `checksums.json` 一致，不是包损坏。跟帖作者明确**没有看到 EBUSY**，不声称同一根因。所以：EBUSY 清理那一条在 `.13` 被宣称修好；Windows smoke 在更新候选上仍会把 Runtime 关进隔离目录，只是错误文案换了。

[#100][s-100]（open，2026-12-10，Studio 0.2.15 / Runtime `19.4.3-studio.1`，Windows）把「缓存的 session 快照」当成「Runtime 仍在线且会话仍绑定」。现场进程以 `1073807364`（`0x40010004`，议题称为外部终止）退出。Host 自动 respawn 时 `icacls` 给 `%APPDATA%\omp-studio\bridge` 授权失败，Runtime 没拉起来。重启后新 Runtime 已 `runtime.launch.ready`，该会话没有新的 `Agent start prepared`。再发送：UI 显示 `runtime lost (OUTCOME_UNKNOWN)`，消息不进 JSONL，随后的「继续」没有上文。无 live session 时 `@` 技能列表也被当成必须用 Runtime 列表，返回空。

[#103][s-103]（2026-12-12 关闭，正文关联 #100）写明恢复时核对握手、Runtime 身份、epoch 和快照；Bridge 在写入前检查连接；**写出后丢失回执的命令仍是 `outcome_unknown`，由用户决定是否重发**。Windows 上验证了写入前拒绝、写入后断线，以及现场 `icacls`。#100 在查询时仍 open。也就是说：危险命令不盲重放是故意的，用户看到的未知结果没有被定义成自动消失。Named Pipe 本身的断线在这条现场里表现为 Bridge 目录 ACL 失败导致根本连不上，而不是帧编解码错误。

[#92][s-92]（2026-12-08 关闭，Windows 11，`19.2.1-studio.17`）升级时提示有任务在跑（用户认为没有），退出再开后：`Runtime process exited before ready (code=1)`，重装后又是 `Session belongs to another workspace`。界面同时显示「签名：签名状态未知」。这是会话所有权和打包签名两件独立的不确定，叠在同一次升级上。

[#88][s-88]（v0.2.12，2026-12-01 关闭）WSL2 Host `instanceId` 变化后，提示「远端 Host 已更换实例；已重新读取状态，不能保证原任务仍在运行」在已连接状态下没有关闭入口。议题指向 `apps/desktop/src/remote/manager.ts` 与 `RemoteScopeNotice.tsx`。用户要的是能关掉提示，不是自动恢复远端任务。

[#91][s-91]（2026-12-03 关闭）Plan 执行时弹出「为这次任务创建 Worktree」，「创建并进入」和「留在当前工作区」都不关窗，底部是 `Worktree session changed`。用户无法判断后台是否真的建了 worktree。更早的 [#67][s-67]（2026-11-22 关闭）是新建会话时这两个按钮点击无反应。按钮无反应在 worktree 对话框上出现过两次，不能从一次关闭推断手势已经稳定。

### 3.3 渲染进程、迟到的工具结果、启动白屏

[#99][s-99]（open，2026-12-10，v0.2.14/v0.2.15，Windows）左右分屏两个会话（约 80 MB / 11,600 行 jsonl，含约 3,900 条 toolResult，另一份约 15 MB），1.5–2 小时后渲染进程 V8 堆单调涨到 3.76 GB（议题称为 64 位 Chromium 指针压缩堆上限）后消失。仅 2026-12-10 就 4 次。`render-process-gone` 只做清理回调，不记 `reason`/`exitCode`，不重载。`titlebar-overlay` 把背景色设进窗口，渲染进程没了就停在纯色空白；Windows close-to-tray 让关掉再开仍是空白。后台 `omp.exe` 继续跑。这是 Host 与 Runtime 分离的代价：Runtime 活着，用户看见的是一块色块，而且没有恢复 UI 的路径。

[#105][s-105]（2026-12-12 关闭，跟进 #99）v0.2.16 里后台工具晚于父回合结束才完成，最终输出留在 `liveTools`。空闲清理释放实时记录后，工具卡又读到历史里的「运行中」占位。修复是按工具调用 ID 把终态写回历史，并受历史行数和字节预算约束；消息已经移出窗口就丢掉晚到的实时结果。OOM 议题本身仍 open，这条只处理了「回合结束后的工具卡回退」。

[#8][s-8] / [#9][s-9] / [#11][s-11]（2026-10-27 至 10-28）：v0.1.12 Windows 白屏 `Studio client unavailable`。host 日志里 smoke 已成功，UI 挂不上。`preload.cjs` 因打包把 `node:child_process`、`node:util`、`Buffer` 卷进来，而 `createSecureWindow` 是 `sandbox: true`。沙箱在 `require("node:child_process")` 处中断，`contextBridge.exposeInMainWorld("ompStudio")` 没执行。#9 改成无 Node 依赖的客户端函数，并在打包时拒绝额外外部模块。#9 正文还写发布耗时：Release #33 的 macOS Intel 远程 Runtime 编译约 46 分钟（Rust 约 36 分钟）。

[#50][s-50]（v0.2.5，2026-11-19 发布，2026-11-20 关闭）Windows 主进程启动即崩：`app.asar` 漏了 `@peculiar/asn1-schema`（`@peculiar/x509` 的 peerDependency 没被收集）。0.2.4 能开，0.2.5 干净安装不能开。

[#18][s-18]（v0.1.16，2026-10-29 关闭）macOS arm64 发行包里托管 runtime 的 `omp` 是 `0644`，激活自检失败，候选进 `.quarantine-18.13.2-studio.10-*`，界面是 `no managed runtime is installed`。步骤里还要按 ad hoc 签名流程才能首次打开。和 [#87][s-87] 同一模式：自检失败就隔离，用户看到的是「没有 Runtime」，不是「二进制不可执行」。

[#31][s-31]（2026-11-17 关闭）标题：更新后工作区记录指向已不存在的旧目录，`workspace-unusable` 卡死 Runtime 启动，诊断中心没有恢复入口。正文未在本次全文核对，只引用标题。 [#29][s-29]（2026-12-03 关闭，Win11）标题是每次打开 runtime 报错、必须手动重连、模型无法选择；日志空，不能当成已定位的根因。

[#14][s-14]（2026-10-28 关闭）标题：登录 Codex 订阅提示找不到 OMP 可执行文件。未读正文。与 #18 的「包内二进制不可用」是相邻症状，不合并成同一 bug。

### 3.4 还在开着的、和本主题相关的

[#99][s-99]、[#100][s-100]、[#104][s-104] 查询时仍 open。 [#101][s-101]（open，2026-12-10）标题是发布 darwin-x64 产物并深度审计归档包，和 #18/#50 的打包面同一类，未读 diff。 [#75][s-75]（2026-11-26，2026-11-28 关闭）标题：Web 访问控制条挡住审批卡片操作区。只核对了标题；和 #32/#76 一起说明审批 UI 在 Web 与桌面都出过「点了不等于提交成功」。

## 4. 对照

| 伤疤 | 原版 RPC / pi-desktop | Studio 补丁侧 |
| --- | --- | --- |
| 大工具结果 | 5 份帧 + base64，128 MiB spool 误杀仍在读的宿主（[#22690][o-22690]）。pi-desktop 自己又把工具结果里的图片滤掉（[#152][p-152]） | 渲染堆涨到 3.76 GB 后窗口空白，Runtime 还在跑（[#99][s-99]）。迟到工具结果会把卡片打回「运行中」（[#105][s-105]） |
| 审批 | 曾与普通 `select` 无法区分；现有旗标、缺 `toolCallId`（[#22406][o-22406]、[#22135][o-22135]）。pi-desktop 改权限要重启进程（[#123][p-123]） | 自建确认凭据，`once`/`session` 被绑成 `true` 后批准失败（[#32][s-32]）。失败一度不可诊断（[#76][s-76]） |
| Plan / vibe / loop | RPC 明确没有，或被拒绝延伸（[#5380][o-5380]、[#18719][o-18719]） | 有模式命令，但冷草稿清单为空，菜单里没有（[#104][s-104]） |
| 所有权 | 租约后端出错被当成已获得所有权（[#16944][o-16944]，仍 open）。pi-desktop 用 pid claim 文件，不走 daemon lease | 快照 sessionId 被当成仍绑定；断线后发送是 `OUTCOME_UNKNOWN`（[#100][s-100]）。升级后「Session belongs to another workspace」（[#92][s-92]） |
| Windows 进程 | 终端 job 带走 daemon（[#20722][o-20722]，已合并修复，breakaway 失败则仍在 job 内）。pi-desktop 用 `taskkill /T`、改 TEMP、等句柄 | smoke `finally` `EBUSY` 把 Runtime 送进隔离目录（[#87][s-87]）；后续候选仍可能在探针前退出 daemon。Bridge 目录 `icacls` 失败则无法 respawn（[#100][s-100]） |
| 升级 / 打包 | 协议本身不要求重放补丁。客户端要跟着 secret 登录、审批旗标、spool 语义变（[#19523][o-19523]、[#21554][o-21554]、[#22690][o-22690]） | 每次钉新 OMP 要重生成 seam/overlay（[#52][s-52]、[#86][s-86]）。asar 漏 peer（[#50][s-50]）、macOS 缺 `+x`（[#18][s-18]）、沙箱 preload 卷进 Node 模块（[#8][s-8]） |
| 继续上一回合 | RPC 有 `resume`。pi-desktop 曾把 `.` 发给模型（[#147][p-147]） | 断线后的「继续」没有进入 JSONL 的上文（[#100][s-100]）。写出后丢失的命令故意保持未知，不自动重发（[#103][s-103]） |

## 核验范围

- 2026-12-13 用 `gh api`、`gh api graphql`、`gh search issues/prs/code` 读取上述仓库。搜索 API 配额紧，oh-my-pi 不是全库扫过的，只覆盖 rpc / rpc-ui / lease / spool / approval 及相关关闭评论。
- pi-desktop 源码是 `master` `caeaece` 上读到的文件，不是发行包反编译。
- 未启动任一客户端，未复现 EBUSY、OOM 或 spool exit 1。议题中的测量（21 MB、3.76 GB、2.9 GB 隔离目录、22k FD）是报告者的数字。
- 关闭原因只在 API 给了 `state_reason` 时写出（[#16139][o-16139] `completed`，[#22046][o-22046] `completed`）。其余关闭只引用维护者评论或合并的 PR。

[o-22690]: https://github.com/can1357/oh-my-pi/issues/22690
[o-16139]: https://github.com/can1357/oh-my-pi/issues/16139
[o-21437]: https://github.com/can1357/oh-my-pi/issues/21437
[o-22291]: https://github.com/can1357/oh-my-pi/issues/22291
[o-21680]: https://github.com/can1357/oh-my-pi/issues/21680
[o-5380]: https://github.com/can1357/oh-my-pi/issues/5380
[o-17371]: https://github.com/can1357/oh-my-pi/issues/17371
[o-20156]: https://github.com/can1357/oh-my-pi/issues/20156
[o-22046]: https://github.com/can1357/oh-my-pi/issues/22046
[o-22406]: https://github.com/can1357/oh-my-pi/pull/22406
[o-22135]: https://github.com/can1357/oh-my-pi/pull/22135
[o-19523]: https://github.com/can1357/oh-my-pi/issues/19523
[o-19527]: https://github.com/can1357/oh-my-pi/pull/19527
[o-21554]: https://github.com/can1357/oh-my-pi/issues/21554
[o-21556]: https://github.com/can1357/oh-my-pi/pull/21556
[o-18719]: https://github.com/can1357/oh-my-pi/issues/18719
[o-18079]: https://github.com/can1357/oh-my-pi/issues/18079
[o-22726]: https://github.com/can1357/oh-my-pi/pull/22726
[o-21766]: https://github.com/can1357/oh-my-pi/issues/21766
[o-8007]: https://github.com/can1357/oh-my-pi/issues/8007
[o-17029]: https://github.com/can1357/oh-my-pi/issues/17029
[o-9846]: https://github.com/can1357/oh-my-pi/issues/9846
[o-19021]: https://github.com/can1357/oh-my-pi/issues/19021
[o-22464]: https://github.com/can1357/oh-my-pi/issues/22464
[o-21958]: https://github.com/can1357/oh-my-pi/issues/21958
[o-16944]: https://github.com/can1357/oh-my-pi/issues/16944
[o-22618]: https://github.com/can1357/oh-my-pi/issues/22618
[o-22619]: https://github.com/can1357/oh-my-pi/pull/22619
[o-20722]: https://github.com/can1357/oh-my-pi/issues/20722
[o-20723]: https://github.com/can1357/oh-my-pi/pull/20723
[o-22121]: https://github.com/can1357/oh-my-pi/issues/22121
[o-21726]: https://github.com/can1357/oh-my-pi/issues/21726
[p-58]: https://github.com/FaqFirebase/pi-desktop/issues/58
[p-98]: https://github.com/FaqFirebase/pi-desktop/issues/98
[p-16]: https://github.com/FaqFirebase/pi-desktop/pull/16
[p-45]: https://github.com/FaqFirebase/pi-desktop/issues/45
[p-134]: https://github.com/FaqFirebase/pi-desktop/issues/134
[p-2]: https://github.com/FaqFirebase/pi-desktop/pull/2
[p-1]: https://github.com/FaqFirebase/pi-desktop/pull/1
[p-126]: https://github.com/FaqFirebase/pi-desktop/issues/126
[p-118]: https://github.com/FaqFirebase/pi-desktop/issues/118
[p-149]: https://github.com/FaqFirebase/pi-desktop/issues/149
[p-123]: https://github.com/FaqFirebase/pi-desktop/issues/123
[p-127]: https://github.com/FaqFirebase/pi-desktop/issues/127
[p-147]: https://github.com/FaqFirebase/pi-desktop/issues/147
[p-152]: https://github.com/FaqFirebase/pi-desktop/issues/152
[p-70]: https://github.com/FaqFirebase/pi-desktop/issues/70
[p-65]: https://github.com/FaqFirebase/pi-desktop/issues/65
[p-132]: https://github.com/FaqFirebase/pi-desktop/issues/132
[s-32]: https://github.com/the-snowpear/omp-studio/issues/32
[s-76]: https://github.com/the-snowpear/omp-studio/issues/76
[s-104]: https://github.com/the-snowpear/omp-studio/issues/104
[s-23]: https://github.com/the-snowpear/omp-studio/pull/23
[s-52]: https://github.com/the-snowpear/omp-studio/pull/52
[s-86]: https://github.com/the-snowpear/omp-studio/pull/86
[s-87]: https://github.com/the-snowpear/omp-studio/issues/87
[s-100]: https://github.com/the-snowpear/omp-studio/issues/100
[s-103]: https://github.com/the-snowpear/omp-studio/pull/103
[s-92]: https://github.com/the-snowpear/omp-studio/issues/92
[s-88]: https://github.com/the-snowpear/omp-studio/issues/88
[s-91]: https://github.com/the-snowpear/omp-studio/issues/91
[s-67]: https://github.com/the-snowpear/omp-studio/issues/67
[s-99]: https://github.com/the-snowpear/omp-studio/issues/99
[s-105]: https://github.com/the-snowpear/omp-studio/pull/105
[s-8]: https://github.com/the-snowpear/omp-studio/issues/8
[s-9]: https://github.com/the-snowpear/omp-studio/pull/9
[s-11]: https://github.com/the-snowpear/omp-studio/issues/11
[s-50]: https://github.com/the-snowpear/omp-studio/issues/50
[s-18]: https://github.com/the-snowpear/omp-studio/issues/18
[s-31]: https://github.com/the-snowpear/omp-studio/issues/31
[s-29]: https://github.com/the-snowpear/omp-studio/issues/29
[s-14]: https://github.com/the-snowpear/omp-studio/issues/14
[s-101]: https://github.com/the-snowpear/omp-studio/pull/101
[s-75]: https://github.com/the-snowpear/omp-studio/issues/75
