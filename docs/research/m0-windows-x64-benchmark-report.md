# M0 实测性能与体积报告（Windows x64）

> **测试日期**：`2026-12-15`（UTC `2026-12-14T23:37:38Z`）  
> **验证规格**：[m0-worker-spike.md](../specs/m0-worker-spike.md)  
> **关联架构路线图**：[desktop-architecture-and-roadmap-v1.md](../plans/desktop-architecture-and-roadmap-v1.md)  
> **总体结论**：**PASS（全部 6 项验收标准全绿）** —— 零 Core Fork、零 `bun patch`、零 Rust 编译路线在 Windows x64 上一次性跑通，体积、冷启动速度与二次构建效率均显著优于预期，**架构选型已获实测背书，可直接推进 M1**。

---

## 1. 测试环境与编译基线

| 项目 | 实测基线 |
|---|---|
| 操作系统 | Windows x64 |
| 构建运行时 | Bun `1.4.5`（`%USERPROFILE%\.bun\bin\bun.exe`，注：系统 PATH 靠前的 `C:\Program Files\nodejs\bun` 为旧版 `1.3.14`，已验证构建脚本必须强校验 `>= 1.4.4`） |
| 锁定 OMP 版本 | `@oh-my-pi/pi-coding-agent@19.6.1` + `@oh-my-pi/pi-natives-win32-x64@19.6.1`（零修改、零 `bun patch`） |
| 编译目标 | `bun-windows-x64-baseline`（`format: "esm"`、`bytecode: true`、`splitting: true`、禁用全部 `autoload*`） |
| 实测真实模型 | `google-ai-ultra/gemini-3.5-flash-lite`（注：实测时本地 `127.0.0.1:7863` 的 `workbuddy` 上游 APISIX 返回 `503 no_healthy_account / 401`，验收脚本自动探测并切换至本机 `~/.omp/agent/` 已认证真实模型，全程零 Mock、零密钥落盘） |

---

## 2. 体积实测与三方分发形态横向对比

| 分发产物 / 形态 | 精确字节数 | 体积（MiB） | 对比与结论 |
|---|---:|---:|---|
| 官方预编译 `pi_natives.win32-x64.node`（未压缩） | `165,489,408` | **157.82 MiB** | 内含文件/AST/VCS/官方 Computer Use `DesktopSession`（201 项导出） |
| 经 zstd-19 压缩后的内嵌 `.node.zst` | `56,453,867` | **53.84 MiB** | 压缩率 **65.9%**（净省 **103.98 MiB**） |
| **本方案产物 `dist/worker/omp-bot-worker.exe`** | **`283,027,456`** | **269.92 MiB** | 单文件零依赖（已含 Bun 运行时 + 预编译字节码 + 内嵌 zstd `.node`） |
| 对照：本机官方 `omp.exe` (`19.6.1`) | `331,378,944` | **316.03 MiB** | 本方案单文件比官方 `omp.exe` **小 46.11 MiB（-14.6%）**（因用虚拟桩隔离了非 TUI 的 `omp-legacy-pi-modules`） |
| 对照：裸发 `bun.exe` (`110.03 MiB`) + `node_modules` (`366.06 MiB`) | `499,219,699` | **476.09 MiB** | 加上 Windows 运行时复制 `.node`（+157.82 MiB）总占 **~634 MiB**；单文件形态比裸发 **省超 360 MiB** 且免数千小文件杀软扫描 |

> **运行时首次解压落盘说明**：单文件 `omp-bot-worker.exe` 首次在全新 `PI_NATIVES_DIR` 下启动时，会自动将 53.84 MiB 的 zstd 帧解压为 157.82 MiB 的 `.node` 缓存于隔离目录（后续所有重启直接复用该缓存，不再解压）。

---

## 3. 编译耗时与日常研发迭代效率实测

| 编译阶段 | 首次冷构建（无 zstd 缓存） | 日常二次重编（命中 zstd 缓存） | 说明 |
|---|---:|---:|---|
| `bun install`（全新拉取 66 包含 157.8 MiB `.node`） | `11,944 ms`（**11.94 s**） | `37 ms` | 锁步安装极快 |
| `pi_natives` zstd-19 压缩 | `49,639 ms`（**49.64 s**） | **`55 ms`** | 仅升级 OMP 版本时重算一次，日常改 Worker 代码 100% 命中 `dist/worker/.cache/` |
| `Bun.build --compile`（含 `bytecode: true`） | `11,657 ms`（**11.66 s**） | `13,192 ms`（**13.19 s**） | 零 Rust 编译，完全在纯 TypeScript 链路完成 |
| **单文件构建总耗时** | **`61,416 ms`（61.4 s）** | **`13,368 ms`（13.4 s）** | 相比 `omp-studio`（22m+ 6 平台 Rust 编译 + 25m 补丁全验）迭代效率提升两个数量级 |

---

## 4. Windows x64 启动延迟、内存与端到端真实模型实测

以下数据全部来自直接拉起编译产物 **`dist/worker/omp-bot-worker.exe`** 的 `bun run verify:m0` 实跑结果（`dist/worker/m0-benchmark.json`）：

### 4.1 三轮冷启动与 Named Pipe 握手基准

| 启动轮次 | 场景说明 | `spawn → ready` | `spawn → hello_ack`（含令牌鉴权） | 空闲 Working Set 内存 | 原生插件校验结果 |
|---|---|---:|---:|---:|---|
| **Run #1** | 首次冷启动（全新 `PI_NATIVES_DIR`，含 157.8 MiB zstd 解压） | **`1,055 ms`** | **`1,059 ms`** | `172.36 MiB` | ✅ `ok (exports=201, desktopSession=true, widthCheck=true)` |
| **Run #2** | 常规冷启 OS 进程（命中 `PI_NATIVES_DIR` 解压缓存） | **`209 ms`** | **`211 ms`** | `119.99 MiB` | ✅ `ok (exports=201, desktopSession=true, widthCheck=true)` |
| **Run #3** | 常规冷启 OS 进程（命中 `PI_NATIVES_DIR` 解压缓存） | **`208 ms`** | **`210 ms`** | `120.27 MiB` | ✅ `ok (exports=201, desktopSession=true, widthCheck=true)` |

> **关键亮点**：依托 `bytecode: true` + 轻量化非 TUI 入口，Windows x64 常规新开一个独立 Worker OS 进程并完成 Named Pipe 令牌握手仅需 **`~210 ms`**（0.21 秒），远超路线图原定的「Phase 1 < 2–3s」目标，甚至已优于部分社区方案引入 `WarmSpare` 后的目标（< 500ms）——这意味着 **Phase 1–2 很可能根本不需要复杂脆弱的 `WarmSpare` 预热池**！

### 4.2 真实模型流式输出、工具调用与内存峰值

| 验收项 | 实测指标 | 结果 |
|---|---|---|
| `session.init`（创建内存会话 + 刷新模型注册表 + 挂载工具与 UI 桥） | `1,717 ms` | ✅ PASS |
| 场景 A：真实模型流式问答（`google-ai-ultra/gemini-3.5-flash-lite`） | `TTFT = 3,454 ms`、`总耗时 = 3,566 ms`、`deltas = 2` | ✅ PASS |
| 场景 B：真实模型自主调用 `read` 工具读取临时工作区随机校验码文件 | `总耗时 = 4,820 ms`、`tools = [read]`、`toolOk = true`、`nonceMatched = true` | ✅ PASS |
| 活跃对话 + 工具执行后的进程工作集内存（Working Set） | **`266.52 MiB`** | 符合 `1 活跃会话 ≈ 200–270 MiB` 预期 |
| 独立 `PI_NATIVES_DIR` 隔离校验 | `isolatedNativesUsed = true`、`userNativesUntouched = true` | ✅ 零污染 `~/.omp/natives/` |
| 优雅停机与进程清理校验（`runtime.shutdown`） | `exitCode = 0`、`zeroLeftoverProcess = true` | ✅ 零残留进程 |
| 静态质量门禁（`arch-guard` + `tsc` + `bun test`） | 18 个 TS 文件 0 违规（最长单文件 315 行，核心生产代码 ≤ 261 行）、0 TS 错误、5/5 单测通过、0 密钥泄露 | ✅ PASS |

---

## 5. M0 实测踩出的 5 个真实工程经验（直接反哺 M1/M2）

1. **必须显式约束 Bun 版本 `>= 1.4.4`**：本机 `C:\Program Files\nodejs\bun` 为 `1.3.14`，而 `~/.bun/bin/bun.exe` 为 `1.4.5`；`build-worker.ts` 内置版本强校验可避免误用旧 Bun 导致构建异常。
2. **必须提供 `omp-legacy-pi-modules` 轻量虚拟模块桩**：官方 `legacy-pi-compat.ts` 在编译态动态导入该虚拟模块；用 10 行 Bun 插件返回冻结空表，既解决编译报错，又避免拖入全套 TUI painter，直接把单文件体积从 316 MiB 压到 **269.92 MiB**。
3. **编译态禁止用动态 `createRequire("@oh-my-pi/pi-natives")`**：在 `B:\~BUN\root\...` 虚拟文件系统中，外部包名动态 `createRequire` 无法解析；必须采用静态 ESM `import * as piNatives from "@oh-my-pi/pi-natives"` 才能正确走内嵌 zstd 解压装载，并实测验证官方 `DesktopSession`（Computer Use）与 Rust `visibleWidth(text, tabWidth)` 均原生可用。
4. **`ModelRegistry` 必须显式传入 `modelsPath`**：传入 `path.join(agentDir, "models.yml")` 才能同时将模型配置与模型发现缓存数据库隔离在独立 `agentDir` 内。
5. **本地 `7863` 端口 `workbuddy` 存在上游无健康账号（`503 no_healthy_account`）的波动**：Worker 侧将 `auto_retry_start` 等重试事件显式转发为 `notice` 后，宿主可以第一时间向用户暴露真实上游状态而非静默卡死。

---

## 6. 对下一阶段（M1 / M2）的架构微调建议

1. **M1 可安心延后 `WarmSpare` 预热池**：既然实测 Windows x64 常规冷启握手仅 **~210 ms**（含 `session.init` 合计 ~1.9s，且 `session.init` 主要耗时在网络 `refreshRuntimeProviders()`，改为懒刷新可压到 < 500ms），M1 只需做 **`SessionProcessPool`（1:1 隔离 + `deferStart` + `F-OWN` 锁 + `F-UI-ORIGIN` 回源 + Job Object）+ `CommandLedger` + `ColdReadService`**，大幅降低初期状态机复杂度。
2. **M0 遗留细节归档**：本轮所有代码与脚本均保持零补丁、严格单向依赖、单文件 ≤ 400 行与全中文 TSDoc，可直接作为 M1 控制面开发的稳固底座。
