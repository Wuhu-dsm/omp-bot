# M0 技术规格：Windows x64 受管编译 SDK Worker 最小验证（Spike）

> **非现行锁定。** 本文保留为 M0 历史规格。下文 `@oh-my-pi/pi-coding-agent@19.6.1` 是当时锁定版本。现行锁定为 OMP 19.7.1。
>
> **状态**：已完成（Phase 1 / M0 — Windows x64 实测全绿，详见 [m0-windows-x64-benchmark-report.md](../research/m0-windows-x64-benchmark-report.md)）  
> **关联架构文档**：[desktop-architecture-and-roadmap-v1.md](../plans/desktop-architecture-and-roadmap-v1.md)

---

## 1. 目标与边界

### 1.1 验证目标
在 **Windows x64** 平台上，以**零上游 Core Fork、零 `bun patch`、零 Rust 编译**为前提，端到端打通并实测以下核心技术链路：
1. 安装精确锁版本的官方 npm `@oh-my-pi/pi-coding-agent@19.6.1` 及官方预编译 `@oh-my-pi/pi-natives-win32-x64@19.6.1`；
2. 通过 `Bun.build --compile`（`bytecode: true`、禁用自动配置加载、排外重型按需嵌入依赖）将自有薄 Worker 编译为 Windows x64 单文件可执行程序 `dist/worker/omp-bot-worker.exe`；
3. 宿主进程通过 **Windows Named Pipe + 长度前缀二进制帧 + 一次性 Token 握手** 连接已编译的 `omp-bot-worker.exe`；
4. 在 Worker 内经唯一防腐层 `SdkAdapter` 调用官方 `createAgentSession()`，对接本地真实模型端点完成**流式文本输出 + 真实工具调用（`read`）**；
5. 验证独立 `PI_NATIVES_DIR` 隔离、内存占用、冷启动握手延迟、单文件体积与退出后零进程残留，产出实测性能与体积报告。

### 1.2 明确非目标（M0 不做）
- 不编写任何前端 UI 代码（严格遵守前端原型与交互先行契约）；
- 不实现多会话并发池、FTS5 全文索引与 Electron 桌面壳（归属 M1/M2）；
- 不引入任何 `bun patch`（Phase 1 保持 0 补丁）。

---

## 2. 模块划分与单向依赖边界

```text
packages/
├── protocol/                  # @omp-bot/protocol：二进制帧编解码与协议契约（零外部依赖）
│   └── src/
│       ├── types.ts           # 握手、命令、回执、事件与 UI 交互类型定义（全中文 TSDoc）
│       ├── frame-codec.ts     # 4B 长度前缀二进制帧编解码与流式拆包器
│       └── index.ts           # 公开导出入口
└── worker/                    # @omp-bot/worker：受管编译 SDK Worker（依赖 @omp-bot/protocol）
    └── src/
        ├── adapter/           # 全仓唯一允许 import "@oh-my-pi/*" 的防腐层
        │   ├── sdk-types.ts   # 适配层内部类型定义
        │   ├── native-check.ts# 原生插件版本与环境隔离检查
        │   ├── ui-bridge.ts   # ExtensionUIContext 到协议 ui_request/ui_response 的桥接
        │   └── sdk-adapter.ts # createAgentSession 生命周期、模型解析、Prompt 与事件映射
        ├── bridge/            # Named Pipe/UDS 服务端、鉴权握手与命令派发
        │   ├── token-auth.ts  # 一次性 Token 文件读取与销毁校验
        │   ├── pipe-server.ts # 长度前缀帧监听、鉴权门禁与多帧路由
        │   └── dispatcher.ts  # 两阶段回执（accepted -> result）与请求调度
        └── main.ts            # CLI 参数解析与 Worker 启动入口
scripts/
├── arch-guard.ts              # 静态检查：单向依赖、@oh-my-pi/* 仅限 adapter/、单文件 <= 400 行
├── build-worker.ts            # Bun >= 1.4.4 校验 + Bun.build --compile 单文件构建 + 元信息记录
└── verify-m0.ts               # Windows x64 编译产物端到端验收与性能/体积基准采集
```

### 依赖规则
- `@omp-bot/protocol` 不得依赖任何业务包或 `@oh-my-pi/*`；
- `@omp-bot/worker` 中**仅 `packages/worker/src/adapter/`** 允许出现 `@oh-my-pi/*` 导入；
- 所有新建业务/工具/脚本单文件物理行数 **≤ 400 行**，所有接口字段与公开对象类型字段具备中文 TSDoc。

---

## 3. 协议与帧格式契约（`@omp-bot/protocol`）

### 3.1 二进制帧封装
```text
+--------------------+--------------------+----------------------+--------------------+
| totalPayloadLen 4B |   headerLen 4B     |  UTF-8 JSON Header   |  UTF-8 JSON Body   |
|     (UInt32BE)     |    (UInt32BE)      |  (headerLen bytes)   | (remaining bytes)  |
+--------------------+--------------------+----------------------+--------------------+
```
- `totalPayloadLen = 4 + headerLen + bodyLen`；单帧上限 **16 MiB**（超限立即断开并返回协议错误）。

### 3.2 帧头种类（`FrameKind`）与状态机
1. **鉴权握手**（首帧必须完成，否则拒绝后续一切帧）：
   - Client → Worker：`kind: "hello"`，Body 含 `{ token, clientName, protocolVersion }`；
   - Worker → Client：`kind: "hello_ack"`，Body 含 `{ protocolVersion, runtimeEpoch, ompVersion, pid, cwd, nativeReady, nativeInfo, capabilities }`。
2. **两阶段命令回执**：
   - Client → Worker：`kind: "request"`（带 `requestId` 与 `command`）；
   - Worker → Client：受理即发 `kind: "accepted"`；执行完毕发 `kind: "result"`（`ok: true, data` 或 `ok: false, errorCode, message`）。
   - M0 最小命令集：`ping`、`session.init`、`session.prompt`、`session.abort`、`session.get_state`、`runtime.shutdown`。
3. **实时事件流**：
   - Worker → Client：`kind: "event"`（携带单调递增 `seq` 与 `runtimeEpoch`），映射 `agent_start`、`turn_start`、`message_start`、`message_delta`、`message_end`、`tool_start`、`tool_update`、`tool_end`、`turn_end`、`agent_end`、`notice`。
4. **双向 UI 交互**：
   - Worker → Client：`kind: "ui_request"`（`select` / `confirm` / `input` / `editor` / `form` / `notify` / `setStatus`）；
   - Client → Worker：`kind: "ui_response"`（`requestId`、`cancelled`、`value`）。

---

## 4. 启动参数、编译与隔离约定

### 4.1 Worker 启动参数
```text
omp-bot-worker.exe
  --pipe \\.\pipe\omp-bot-m0-<uuid>
  --token-file <owner-temp-token-file>
  --cwd <workspace-dir>
  --runtime-epoch <positive-int>
  [--agent-dir <isolated-agent-dir>]
```
- Worker 启动后立即读取 `--token-file` 内容并删除原文件（一次性认领）；
- 环境变量 `PI_NATIVES_DIR` 由宿主显式指定到独立缓存目录，验证不会污染用户 `%USERPROFILE%\.omp\natives\`。

### 4.2 单文件编译约定（`scripts/build-worker.ts`）
- 强校验运行构建的 Bun 版本 `>= 1.4.4`（Windows 优先识别 `%USERPROFILE%\.bun\bin\bun.exe`）；
- `Bun.build` 启用 `compile`、`format: "esm"`、`bytecode: true`、`splitting: true`、关闭 `autoloadBunfig`/`autoloadDotenv`/`autoloadTsconfig`/`autoloadPackageJson`；
- `external` 显式排外 `@huggingface/transformers`、`fastembed`、`onnxruntime-node`；
- 将官方 `@oh-my-pi/pi-natives-win32-x64` 的 `pi_natives.win32-x64.node` 与 `version-sentinel` 按官方嵌入式 loader 约定向编译产物装配（同时在实测中验证嵌入 vs 旁放两种形态的体积与冷启表现，择优定型并记录实测数据）。

---

## 5. 验收场景与实测指标清单

`scripts/verify-m0.ts` 必须针对**已编译出的 `dist/worker/omp-bot-worker.exe`**（非源码直跑）完成以下 6 项实机验收：
1. **静态边界与单测通过**：`arch-guard.ts` 与 `protocol` 帧编解码单测全绿；
2. **多轮冷启动握手基准**：连续 3 次拉起 `omp-bot-worker.exe` 完成 Named Pipe 握手，记录 `spawn -> hello_ack` 毫秒耗时与原生插件加载状态；
3. **隔离性验证**：独立临时 `agentDir` + 独立 `PI_NATIVES_DIR`，确认不写入用户真实 `~/.omp/agent/sessions/`，不写入用户 `%USERPROFILE%\.omp\natives\`，且仓库与日志零密钥明文；
4. **真实模型流式输出**：通过本地 `7863` 端口真实 Provider（`workbuddy`）发起对话，验证 `message_delta` 增量流、TTFT 与总耗时；
5. **真实工具调用闭环**：要求模型自主调用 `read` 工具读取临时工作区内的带随机校验码测试文件，验证 `tool_start` → `tool_end` 事件及最终回答精准包含校验码；
6. **资源与进程清理**：采样进程私有工作集内存（Working Set MB）、单文件与依赖磁盘体积、优雅 `runtime.shutdown` 后确认目标 PID 彻底退出（0 残留进程），最终汇总生成 `docs/research/m0-windows-x64-benchmark-report.md`。
