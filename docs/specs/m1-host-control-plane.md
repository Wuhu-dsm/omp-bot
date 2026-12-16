# M1 技术规格：精简多会话控制面与冷态只读层（`@omp-bot/host-core`）

> **状态**：已完成（Phase 1 / M1 Windows x64 编译态实测全绿）  
> **前置基线**：
> - 架构路线图：[desktop-architecture-and-roadmap-v1.md](../plans/desktop-architecture-and-roadmap-v1.md)
> - M0 实测报告：[m0-windows-x64-benchmark-report.md](../research/m0-windows-x64-benchmark-report.md)

---

> **后续增量**：[M2-S1.5 技术规格](m2-s1.5-sdk-capabilities.md)在原空闲判定之上增加后台作业、结果交付、Bash 命名服务租约与关停前复核，并扩展编译态派发。下文记录 M1 的实际交付，不代表新增场景已验收。

## 1. 目标、范围与去过度防御裁决

### 1.1 M1 核心目标
在 M0 Windows x64 单文件编译 Worker 基础上，落地平台无关的纯后端控制面 `@omp-bot/host-core`，聚焦解决**真实高频痛点**，不引入低概率重防御：
1. **`SessionProcessPool`（多会话进程池 + 轻量内存治理）**：
   - 严守 **`1 活跃会话 = 1 独立编译 Worker OS 进程`**；
   - **`deferStart` 懒启动**：注册多 Tab 仅存元数据，0 进程启动；
   - **`idleSleepMs` 自动休眠**：默认 10 分钟，仅对「无在途命令 && `!isStreaming` && 无挂起 UI && 非有内容的 `ephemeral` 会话」回收 OS 进程；唤醒前通过 `fs.access` 判断懒落盘文件是否已写盘，决定 `SessionManager.open` 或重新创建；
   - **`maxActiveWorkers` 软上限（默认 6）**：激活新 Tab 超限时，仅休眠最久未活动且完全空闲的非当前 Tab；全在忙时软放行、绝不强杀流式任务；
   - 内聚 **20 行 `F-OWN` 内存独占锁**（同步抢占 `Map<normPath, tabId>`，配合上游自带的跨进程 `#claimSession()`）与 **30 行 `F-UI-ORIGIN` UI 回源路由表**（按 `requestId` + `runtimeEpoch` 校对）。
2. **极简故障边界（替代独立 `CommandLedger`）**：
   - 保留 `runtimeEpoch` 计数 + `pipe-client.ts` 的 `accepted` 受理标记；
   - 管道断连/进程崩溃时，对已受理未终结的在途命令以结构化 `HostError`（`WORKER_CRASHED_UNKNOWN_OUTCOME` / `WORKER_DISCONNECTED`）reject，并广播 `tab_crashed` 事件；不建无界增长的审计账本表。
3. **跨平台低成本隔离（~60 行）**：
   - 通信端点：Windows `\\.\pipe\omp-bot-<shortId>` / POSIX `os.tmpdir()/omp-<short12>.sock`（短路径防 macOS 104 字节溢出，以一次性 192-bit 令牌鉴权为准）；
   - 进程清扫（`process-tree.ts`）：优雅停机（3s 超时）+ 平台强杀（Win `taskkill /pid <pid> /t /f` / POSIX `detached: true` + `process.kill(-pid, "SIGKILL")`）+ 跨平台 `process.kill(pid, 0)` 存活检查；Worker 侧补 **20s 初始握手超时**堵住 Host 在 `spawn`→`hello` 间崩溃的孤儿缺口；
   - 路径归一化：`win32` 下 `path.resolve(p).toLowerCase()`，其余 `path.resolve(p)`；
   - 删除 `packages/worker/package.json` 硬编码的 `@oh-my-pi/pi-natives-win32-x64`（改由上游 `@oh-my-pi/pi-natives` 原生 6 平台 `optionalDependencies` 提供），`build-worker.ts` 经 `createRequire(nativesPkgPath)` 自动解析当前平台叶包。
4. **轻量 `ColdReadService`（0 Worker 启动）**：
   - 严格只扫两层 `sessions/<bucket>/*.jsonl`（避免误扫子代理子目录）；
   - 读文件前 **16 KiB**（对齐上游 `SESSION_HEADER_FIRST_READ`）解析 v3 `title` 槽位、`session` 头与后续 `title_change`，按 `(mtimeMs, size)` 缓存元数据；
   - 正文检索按 `(mtimeMs, size)` 缓存提取后的纯 `user`/`assistant` 文本做不区分大小写子串搜索（避免 SQLite FTS5 对 2 字中文 0 命中与原始 JSONL 噪音，体积缩减 200 倍+、毫秒级响应）。
5. **`session.init` 加速与 M0 遗留缺陷修复**：
   - `OmpSdkAdapter.initSession` 改用 `modelRegistry.refresh("offline")` + 指定模型未命中时单 Provider 在线回补 + 后台异步刷新；
   - 修复 `SessionManager.create` 未传 `agentDir` 派生 `sessionDir` 导致污染全局 `~/.omp/agent/sessions/` 的隐患；
   - Worker 启动执行 `process.chdir(args.cwd)`；`dispatcher.ts` 中 `session.list_models` 与带 `streamingBehavior` 的 `session.prompt` 绕过串行阻塞队列。

### 1.2 明确砍掉的过度设计
- ❌ 彻底删除 `WarmSpare` 热备池（冷启 `210 ms` + 离线 `initSession ~300 ms` ≈ `500 ms` 已原生达标）；
- ❌ 砍掉 Windows Job Object 原生 FFI、Win32 Named Pipe SID ACL、独立 `CommandLedger`、SQLite FTS5 / `.jsonl.gz` / `stats.db`、Bun/Node 双 SQLite 薄适配、多余 `Transport` 空壳类层次；
- ❌ 不写任何前端 UI 代码，保持 0 `bun patch`、0 Rust 改动。

---

## 2. 模块划分与单向依赖边界

```text
@omp-bot/protocol (零外部依赖)
   ├──▶ @omp-bot/worker     (全仓唯一允许 import "@oh-my-pi/*"，仅限 src/adapter/)
   └──▶ @omp-bot/host-core  (零 @oh-my-pi/* 导入，零反向依赖 @omp-bot/worker)
```

### `packages/host-core` 精简 7 模块（单文件均 ≤ 400 行）
```text
packages/host-core/src/
├── types.ts           # HostControlFacade、HostError 错误码、Tab/事件/冷读契约（全中文 TSDoc）
├── pipe-client.ts     # 跨平台 Named Pipe / UDS 帧客户端（握手、accepted 标记、UI 响应、断连 reject）
├── process-tree.ts    # 跨平台启动/优雅退/强杀 + process.kill(pid, 0) + 平台管道路径生成
├── pool-guards.ts     # F-OWN 写者锁、F-UI-ORIGIN 回源表、休眠安全谓词、LRU 候选与懒落盘唤醒决策
├── session-pool.ts    # 1:1 进程池 + deferStart + idleSleepMs + 软上限 LRU + 故障隔离
├── cold-read.ts       # 两层 sessions/<bucket>/*.jsonl 16 KiB 头部缓存 + 正文读取 + 纯文本缓存检索
├── host-facade.ts     # HostControlFacade 统一门面（本身即传输边界）
└── index.ts           # 公开导出入口
```

---

## 3. 状态所有者矩阵

| 状态 | 唯一所有者 | 一致性规则 |
|---|---|---|
| Tab 状态（`asleep` / `starting` / `ready` / `crashed` / `disposed`）与活动时间戳 | `SessionProcessPool` | 激活走 `deferStart` 按需拉起；空闲超 `idleSleepMs` 或超 `maxActiveWorkers` 时安全休眠空闲 Tab；唤醒前 `fs.access` 判断懒落盘文件是否存在 |
| 活跃会话写者锁（`normSessionPath -> tabId`） | `SessionProcessPool` 内置 `Map` | 首个 `await` 前同步抢占，冲突抛 `HostError("SESSION_LOCKED")`；失败/休眠/关闭/崩溃统一释放 |
| UI 请求归属（`requestId -> { tabId, runtimeEpoch }`） | `SessionProcessPool` 内置 `Map` | 回复校验 `runtimeEpoch` 匹配才路由，过期回复返回 `false` 静默丢弃 |
| 在途命令受理态（`accepted`）与错误裁决 | `WorkerPipeClient` | 管道意外断开时，已 `accepted` 的命令以 `WORKER_CRASHED_UNKNOWN_OUTCOME` reject，未 `accepted` 的以 `WORKER_DISCONNECTED` reject |
| 冷态会话目录与纯对话正文缓存 | `ColdReadService` | 纯只读，不修改 `~/.omp/agent/sessions/`；按 `(mtimeMs, size)` 增量更新，始终 0 Worker 进程 |

---

## 4. 验收场景（`bun test` + `scripts/verify-m1.ts`）

1. **双工作区并发隔离**：在 `cwd A` 与 `cwd B` 同时激活 2 个编译态 `omp-bot-worker.exe`，验证独立 PID、独立 `cwd` 与并发命令互不干扰；
2. **`deferStart` 与冷态 0 Worker 目录/搜索**：构造 50 个混合格式（v3 `title` 槽 + `title_change` + 子代理子目录干扰文件），注册 10 个 `deferStart` Tab，验证活跃 Worker 为 `0`、过滤子代理文件、目录扫描 `< 100 ms`、中英文正文搜索精准命中；
3. **`F-OWN` 锁与 `F-UI-ORIGIN` 回源**：Tab 2 尝试挂载 Tab 1 占用会话返回 `SESSION_LOCKED`，释放后成功；跨 Tab UI 请求精准回源，旧 Epoch 响应被忽略；
4. **内存治理（`idleSleepMs` + `maxActiveWorkers` + 懒落盘唤醒）**：验证超软上限自动休眠最久空闲 Tab、全忙时软放行、空会话与已落盘会话休眠后均可正常唤醒；
5. **故障注入与零孤儿退出**：命令执行中强杀 Worker OS 进程 → 触发 `WORKER_CRASHED_UNKNOWN_OUTCOME` + `tab_crashed` 事件 + 锁释放 + `process.kill(pid, 0) === false` 零残留 + 兄弟 Tab 不受影响；
6. **编译态 `session.init` 提速实测与静态门禁**：对比 M0 `1,717 ms` 实测编译态离线初始化耗时；`arch-guard`（含 `host-core`）、`tsc --noEmit`、全部单测与 `verify-m1.ts` 全绿。

---

## 5. Windows x64 实测验收结论（Bun 1.4.5）

| 验证项 | 实测结果 | 备注 |
|---|---|---|
| `bun run arch:guard` | ✅ PASS | 31 个 TS 文件，0 违规（单文件均 ≤ 400 行，无跨边界 `@oh-my-pi/*` 导入） |
| `bun run typecheck` | ✅ PASS | `tsc -p tsconfig.base.json --noEmit` 0 错误 |
| `bun run test` | ✅ PASS | 8/8 用例、47 个断言全绿（964 ms），覆盖 `protocol`、`worker`、`host-core`（含 `deferStart` / `F-OWN` / `F-UI-ORIGIN` / LRU 软上限 / 自动休眠 / 懒落盘唤醒 / 崩溃隔离 / 冷读解析与检索） |
| `bun run build:worker` | ✅ PASS | `dist/worker/omp-bot-worker.exe` **269.93 MiB**（命中 zstd-19 缓存，总耗时 13.32 s） |
| 场景 1：冷态 0 Worker 目录与检索 | ✅ PASS | 50 会话目录列表 **17 ms**，2 字中文正文检索 **11 ms**，`activeWorkers = 0` |
| 场景 2：双工作区编译态并发激活 | ✅ PASS | 2 独立 OS PID 并发激活（spawn + 握手 + 离线 `session.init`）总计 **1,073 ms**；单 Tab 离线 `session.init` **706 ms**（较 M0 `1,717 ms` 降 **59%**），离线加载 **68 个模型** |
| 场景 3：`F-OWN` 写者锁 | ✅ PASS | 双 Tab 同会话挂载拦截 `SESSION_LOCKED` 通过 |
| 场景 4：故障注入与兄弟隔离 | ✅ PASS | 强杀 Worker A 后 OS 进程 0 残留、收到 `tab_crashed`，兄弟 Tab B 正常响应 `session.list_models` |
| 场景 5：优雅回收 | ✅ PASS | `dispose()` 后所有编译态 Worker 进程 0 残留退出 |

### 关键工程发现：单文件编译态内嵌 OMP Worker 线程派发
- Windows 下持久化 `SessionManager.create()` / `open()` 会通过 `@oh-my-pi/pi-coding-agent` 的 `LeaseBridge` 拉起内部 `Bun Worker` 线程（`__omp_worker_session_lease`）。在 `Bun.build --compile` 单文件二进制内，若未调用 `declareWorkerHostEntry()` 并在入口同步前缀中先挂载 `installWorkerInbox(parentPort)` 再按选择器派发，则 `new Worker("./lease-worker.ts")` 会因虚拟路径不存在导致 `Atomics.wait` 阻塞 10 s 报 `Session lease claim timed out`。
- 已通过新增 `packages/worker/src/adapter/worker-host.ts`（零 `bun patch`，仅依赖 `@oh-my-pi/pi-utils/worker-host` 与 `@oh-my-pi/pi-coding-agent` 公开导出子路径）在 `packages/worker/src/main.ts` 同步前缀完成内嵌派发，彻底打通 Windows 编译态持久化会话创建与打开路径。
