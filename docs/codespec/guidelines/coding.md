# 编码规范（Coding Guidelines）

> 面向 `omp-bot`（TypeScript 桌面端应用）的工程编码规范，已同步至 `S1-M2`。

## 1. TypeScript 基础原则

- 根配置 `tsconfig.base.json` 强制开启严格类型检查：`strict: true`、`noUncheckedIndexedAccess: true`、`exactOptionalPropertyTypes: true`、`isolatedModules: true`、`verbatimModuleSyntax: true`。
- 精确锁定 `typescript@6.0.3`（支持传统 Compiler API 驱动静态架构守卫），纯类型导入一律使用 `import type`。
- 所有 `.ts` 文件内相对导入使用显式 `.js` 扩展名（如 `"./validators.js"`），保证 `NodeNext`（`daemon`、`desktop:main`）与 `Bundler`（`contracts`、`worker`、`web`、`desktop:preload`）双向兼容。
- 跨进程边界全部通过 `@omp-bot/contracts` 显式判别联合与零外部依赖纯函数校验器建模，禁止 `payload: unknown` 或隐式 `any`。
- 所有导出接口成员与公开契约对象字段必须附带中文 TSDoc（`/** 中文说明 */`），由 `scripts/check-boundaries.mjs` 自动校验。

## 2. 模块边界与桌面端红线

- **五包单向依赖**：`packages/contracts` 零内部与宿主依赖；`packages/worker`、`packages/daemon`、`apps/web`、`apps/desktop` 仅单向依赖 `@omp-bot/contracts`，严禁相对路径或别名跨包逃逸。
- **SDK 唯一防腐层**：全部 `@oh-my-pi/*` 依赖仅声明于 `runtime/bun-worker/package.json`（精确锁 `"19.6.0"`），源码仅允许在 `packages/worker/src/**` 中导入。
- **Preload 与宿主无关包零 Node 红线**：`apps/desktop/src/preload/**`（完整可达依赖闭包）、`packages/contracts/src/**` 与 `apps/web/src/**` 严禁导入 Node 内置模块，且 Preload 与 `contracts` 严禁引用 Node 全局自由标识符（`Buffer`、`process` 等）。
- **单文件上限 400 行**：`{packages,apps}/*/src/**/*.{ts,tsx,mts,cts}` 下所有非测试、非 `*.d.ts` 源码单文件不超过 400 行；无状态纯函数独立拆文件。
- **敏感凭据与跨平台**：严禁将密钥、Token 或真实隐私路径写入代码/测试/文档；路径与子进程逻辑显式兼容 Windows 与 POSIX。

- **受管运行时**：使用 `OMP_BOT_BUN` 绝对路径和独立 `bun.lock`，不回退系统 Bun，不自动安装 SDK。首次 SDK 导入必须晚于配置预检和受管环境初始化。写入前验证物理归属，拒绝越界、别名和写者身份不明的路径。
- **跨进程副作用**：控制面先记意图再派发；Worker 不启动原生定时器。未确认退出不得重授，已发但无终态不得自动重试。通信按最终序列化 UTF-8 整帧计费，投影失败不得报成功，原文与凭证不得进入日志。

- **桌面接入**：页面只经 `DesktopBridge` 调用配对请求与订阅。Main 验证顶层来源及当前控制面代次。目录范围、共享冲突、原生核对和写许可由宿主重新核实，不以页面状态代替权限判断。
- **会话投影**：快照和增量共用会话内单一状态源。按水位去重，异步结果不得跨会话或快照代次写回。未知结果、用户回合、队列入队和实际落笔分别裁决。审批与待答卡不放入虚拟滚动区，不执行模型 HTML。
- **受管文件工具**：先绑定真实用户轮次与调用，核对 SDK 展开前后的参数，禁止密钥进入委托或审批。保留原生拒绝，逐笔取得单次批准与文件许可；落笔前重验策略、活租约、物理身份及证据。禁止无保护回退，落笔后无法证明完成则断联记未知。

## 3. 代码检查工具链（已验证可用）

- **静态架构边界守卫**：`pnpm check:boundaries`（运行 `node scripts/check-boundaries.mjs`，核验 SDK 隔离、精确版本锁、Preload 闭包与零 Node 全局、单向依赖、400 行上限与契约中文 TSDoc）。
- **Lint 与格式化**：`pnpm lint`（运行 `biome check .`，配置文件 `biome.json`，Biome `2.6.11`，2 空格缩进、双引号、始终分号、行宽 100）。
- **六套生产 + 一套测试类型检查**：`pnpm typecheck`（依次校验 `packages/contracts`、`packages/worker`、`packages/daemon`、`apps/web`、`apps/desktop/tsconfig.main.json`、`apps/desktop/tsconfig.preload.json` 与 `tsconfig.test.json`）。
- **全链路一键门禁**：`pnpm verify`（顺序执行 `check:boundaries` → `lint` → `typecheck` → `test`）。
