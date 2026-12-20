# M1.1 首次设置与同宿主查询

关联 [M1.1 与 F01](native-selection/acceptance.md)。对照锁定的 OMP Fork `0558c50`，启动方式分两种。

| 路径 | 原生入口 | 桌面边界 |
| --- | --- | --- |
| 已有本机配置 | `packages/coding-agent/src/main.ts` 第 764–831、888–889 行，`src/rpc.ts` 的 `attach` 和 `list` | 桌面保留 `--continue`、`--model localtest/<id>` 和 `OMP_SKIP_SETUP=1`。核实同进程 RPC、根和输入授权后才投递 TSP。模型选择继续使用已挂载的 `status.model` 和 `picker`，只接受本机目录中的条目。 |
| 空配置 | `packages/coding-agent/src/modes/setup.ts` 的 `runSetupWizard`，`src/ui/setup/wizard.tsx` 的 `body:<id>`、`packages/tui/src/driver/ownership.ts` 的 `receiveBound` | 仅在用户选择开始后创建一次性 D 盘资料，独立离线 OMP 不传模型、密钥、继续或跳过设置参数。引导先于 RPC，启动凭证只在桌面宿主与此 OMP 间使用，根接管后永久失效。向导场景、跳过结果和完成条件都由 OMP 决定。 |
| 登录与取消 | `packages/coding-agent/src/slash-commands/builtin-session.ts` 第 829–854 行，`src/ui/overlays/pickers/oauth-selector.tsx` | 只在空配置宿主已挂载会话输入器时发送固定 `/login`。用该根当前授权取消选择器。此处不触发外部登录、不选择账号，完整账户管理归 M5.1。 |

## 窗口契约

无密钥先显示只读 `notice`，带 `setup=true`、`rev=0` 及校验过的本机 `port`、`model`，不创建资料。`setup` 消息只带 `page`、`rev` 和公开名称 `names`，`ready` 另带 `canLogin`。桌面宿主对每次展示递增 `rev`，只接受来自 `main` 的当前页 `intent.event`，字段为 `ev=setup`、`rev`、`key`。重复输入和旧页事件不补签。启动凭证、临时根、原始节点和模型密钥不下发窗口。

- `begin` 仅从初始提示或 `ready` 开启新向导。`loading` 表示等待原生控件。
- `start` 等待 `ui/setup/splash.tsx` 的 2600 ms 自动切页，避免切页瞬间的 Enter 误触供应商确认。`skip` 只向已挂载的 `providers`、`model` 或 `updates` 发 Escape。原生场景可能因安装环境省略。
- `ready` 仍然只读。`canLogin=true` 时允许 `login`。在 `login` 页面 `cancel` 退出选择器，其他引导页面取消则关闭该临时宿主并清理资料。
- 初始提示或 `ready` 的 `connect` 另带密码框的 `secret`。仅允许非空本机凭据，用于本次运行，先结束临时宿主，再走正常本机启动。凭据不进命令行、配置、历史、错误提示或诊断。临时宿主不接收此凭据。
- 已配置宿主完成 `bind` 后投递 `agents`，携同一 `binding` 与 `entries`。条目来自同一 RPC `list`，只保留 `id` 和 `status`，切换根后不复用原列表。M1.1 仅查询。

标准协议客户端在 `src/modes/rpc/rpc-client.ts` 调用 `negotiate_protocol` 和 `get_state`。本版桌面运行交互宿主，用 TSP `hello` 协商版本和能力，用同进程 `list`、`binding` 与挂载树核对根、输入归属、可发送状态和当前模型。未启动第二个 `--mode rpc` 实例，验收范围限于这些可见行为，未宣称实现通用 RPC 全字段。

## 隔离与重开

- OMP `main.ts` 启动时直接调用 `checkForNewVersion`，稍后按 `update.auto` 调用 `runAutoUpdate`。插件市场由 `scheduleMarketplaceAutoUpdate` 另行调度。这些入口不检查 `--offline`。带有桌面标记和私有 RPC 句柄的锁定包不发起版本查询，不启动自动更新和市场刷新，不显示命令行升级提示。保留 OMP 自己保存的用户偏好，独立 CLI 沿用上游行为。
- `packages/catalog/src/wire/codex-version.ts` 会独立从 npm 查询版本。桌面进程通过原生 `PI_AI_CODEX_CLIENT_VERSION` 使用当前包内版本。模型发现的在线回退没有等价环境开关，给 `ModelRegistry` 指定仅用原生 `offline` 刷新的构造选项，同时覆盖后台刷新、单供应商刷新和端点探测。正常发送仍走受限回环接口。
- `src/sdk.ts` 第 4212 行的冷启动回退会在无模型时执行 `refresh("online-if-uncached")`，即使命令行已传 `--offline`。`src/config/model-registry.ts` 第 2016、3015–3083、3149 行只对未声明的供应商增加本机探测。临时 `models.yml` 将 `ollama`、`llama.cpp`、`lm-studio` 的请求头和模型清单显式置空，不提供端点、凭据或发现配置。正式资料不变。用同包 `PI_DEBUG_STARTUP=1` 标记核对 `resolveModelDiscoveryFallback` 已跳过，登录与引导供应商清单均与原样空配置一致。
- 同一窗口取消或重开时，旧通道中的末帧、退出及 RPC 回执必须丢弃。Windows 允许复用已结束进程的 PID。桌面入口给每次启动分配独立序号，在接收时核对；真实 PID 仍用于验证管道对端。用旧序号的三个事件对照新启动、首帧前取消和已绑定后释放，确认不会影响新根或遗留临时目录。
- 进程树观察器用 Windows `GetProcessTimes` 的创建时间核对身份。早于本次父进程的同号子树、已更换身份的同号进程、无法确认的进程不能认领。原父进程退出后，继续跟踪身份未变的已知守护进程。观察结果不能作为仅凭 PID 终止程序的依据。`host_test.test_tree_identity` 用同一快照核对早生子树、子进程与根进程复用及存活孙进程。
- 桌面内存统计从自身开始，先核对子进程创建时间不早于父进程且不晚于本轮快照，再用同一句柄读工作集。发现早生或在快照后重用了 PID 的节点时跳过整棵分支。无法取得可靠工作集时本轮不下发数值。回归使用隔离进程模拟早生进程、有效子进程和快照后复用，预期只统计自身与有效子进程。

## 复验

| 编号 | 输入及操作 | 预期与禁止的副作用 | 验证 |
| --- | --- | --- | --- |
| S1 | 清空测试进程的 `OMP_BOT_API_KEY`，沿用未创建的专用 `OMP_BOT_HOME` | 只读提示，未点开始前不建资料，空白密钥无效 | 检查首条消息、目录及进程 |
| S2 | 开始、跳过各页、登录、取消、重开、中途取消或关窗 | 仅出现原生挂载的场景，登录取消回到同根，关闭清理临时目录和子树，模型请求 0 | 隔离安装包中的真实 OMP 与合成窗口驱动，记录页面号、进程树和回环请求 |
| S3 | 重放旧页，伪造窗口及额外字段，向已跳过页再发输入 | 不会跨页推进、提交凭据或控制其他窗口 | 宿主单测和真实驱动 |
| S4 | 初始提示或等待页输入一次性本机凭据，或使用已有配置 | 只启一个当前写宿主，绑定、模型名和代理列表同根，消息可发，密钥不回流 | 对比绑定字段，检查回环请求和隔离配置、历史及窗口日志 |
| S5 | 选择已存在的非托管资料目录，或在缺少运行文件的测试包输入一次性凭据 | 只显示本地化只读错误，不提示 CLI 指令、不回显凭据、不改其他资料 | 检查非设置 `notice` 的完整字段、目录内容与进程退出 |
| S6 | 在隔离资料中启用 `update.auto` 和插件自动更新，启动同一桌面包 | 不调用新版查询、自动更新、市场刷新，不向外请求，不改写这两项偏好 | 在独立发行包副本拦截并计数三个调用和外部 fetch，对照改动前后，复核用户配置 |

基线 `8a43794` 在 S1 提示后忽略 `begin`，不能进入 S2。验证使用同一套已安装的 Bun 与 OMP，合成窗口只验证宿主协议，Rune 交互与画面按 [实机方案](native-selection/phase-6-live.md) 单列。

本轮隔离宿主复验覆盖 S1–S5。开始后立即取消在 68 ms 内返回。重开时真实 OMP 依次挂载欢迎、供应商、模型和更新，供应商与登录页的 78 个名称及顺序与原样空配置一致，登录取消前后回环请求均为 0。提交一次性本机凭据后，仅一次显式发送产生 1 个带授权的回环请求，当前根记录 1 条用户输入和 1 条助手回复。关窗后进程树无残留，成功响应下隔离目录和窗口回执未找到一次性凭据。非托管目录、缺失 Bun 时仅收到对应的只读提示。另用 `cargo test --locked --manifest-path apps/desktop/Cargo.toml` 检查过期点击、挂载限制、代理列表跨根和 RPC 前退出。

性能对照中，未声明本机模型清单时首屏 21.90 s，原生自动发现占 10.26 s。声明空清单后同一诊断入口首屏 11.67 s。禁用供应商虽同样缩短等待却会少两个登录项，已排除。该测量只描述向导加载，不代替窗口呈现性能验收。

S6 在独立副本启用 `update.auto=true` 与 `marketplace.autoUpdate=auto`。对照 `23feb13`，在查询、自动更新与插件市场三个调用入口各观察到 1 次，联网前拦截 9 次外部 fetch，包含 2 次 npm 和 7 个模型目录。相同输入在 `e184d5d` 的三个入口与外部 fetch 计数均为 0。两项用户偏好未变，未执行真实更新。独立检查覆盖本次变化的两份源码和其余受保护文件，共 10 份。
