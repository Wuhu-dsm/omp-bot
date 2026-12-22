# 3.0 技术栈与安全隔离规范

3.0 桌面端统一使用 **TypeScript** 开发，彻底移除桌面侧 Rust、Rune、Cargo 与 COM Edge WebView2。上游 OMP 运行时随包携带其自带的预编译 `pi_natives.win32-x64.node`，仅由独立 `omp.exe` 加载。

## 一、锁定依赖栈

以下版本以 Windows x64 实测兼容的稳定组合为基准，已由根目录 `pnpm-lock.yaml` 与 `pnpm-workspace.yaml` 锁定。

| 模块 | 选型与基线版本 | 职责边界 |
| --- | --- | --- |
| 桌面壳与构建分发 | Electron `45.8.2`、`electron-vite 6.0.0`、Vite `8.4.5`、`electron-builder 26.18.0`、pnpm `11.13.1`、Node `>=24.16.0`、TypeScript `7.1.2` | `main`、`preload`、`renderer`、`utilityProcess` 分入口构建。`electron-builder` 统一产出免安装目录、ZIP 与 M9 的 NSIS 安装包 |
| 界面与样式 | React `19.3.1`、Tailwind CSS `4.3.5`、`shadcn/ui 4.24.1`、`@base-ui/react 1.10.0`、`lucide-react`、`sonner`、`react-resizable-panels` | 以 Base UI 原语与设计 Token 实现已签收的 M2、M3、M4 中文工作台，统一深浅主题、窄窗与减动效 |
| 输入、富内容与长列表 | CodeMirror `6`、`Streamdown 2.8+`（`@streamdown/code`、`@streamdown/cjk`、`@streamdown/math`、`@streamdown/mermaid`）、`katex`、`@tanstack/react-virtual 3.15+` | CodeMirror 6 处理多行编辑、字素光标、IME 与冲突键；Streamdown 负责流式富内容与柔显；TanStack Virtual 负责万条消息虚拟滚动与上翻保锚 |
| 状态与边界校验 | Zustand `5.1+`、Zod `4.6+` | Zustand 只存渲染器视图状态与只读投影；Zod 在 `preload`/Main/`utilityProcess` 边界校验全部跨进程消息 |
| Windows 原生桥与图片 | `koffi 3.5+`、`sharp 0.35+`（经 `asarUnpack` 释放） | 仅由 `utilityProcess` 调用极少量 Win32 API 与图片解码归一，禁止暴露给渲染器 |
| OMP 独立运行包 | Bun `1.4.5` + 原版 `vendor/oh-my-pi`（`v19.8.9`，锁定 [OMP 提交 c6884ae](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da)）+ 微软官方 MIT `Microsoft.Windows.Console.ConPTY 1.24.260710001`（`conpty.dll` + `OpenConsole.exe`） | 通过 `extraResources` 放到 `resources/omp`，启动前逐文件核对 `bundle.json` 的 SHA-256；零改动原版经官方 `conpty.dll` 实现完整双向 TSP 透传 |
| 自动测试 | Vitest `5.1+`、`@testing-library/react 16.3+`、`@playwright/test 1.66+` | 纯 TS 协议回放、React 组件交互、Electron 打包隐藏窗 E2E 回归 |

## 二、目录与模块隔离边界

静态规则由 [scripts/check_repo.py](../../scripts/check_repo.py) 强制执行。

```text
packages/
  protocol/           # 纯 TypeScript，零 Electron / Node / Koffi / Sharp 依赖
    src/              # TSP 编解码、SurfaceView 树、有界 gone 驱逐、输入归属类型、IPC Zod Schema
apps/
  desktop/
    src/
      main/           # Electron Main：BrowserWindow、系统框、剪贴板、WebContentsView 隔离、utilityProcess 监管
      preload/        # 最小显式白名单 API，禁止暴露 ipcRenderer 原始对象
      adapter/        # 共享 utilityProcess：HostPoolManager、LRU 休眠、ReadOnlyCatalog、Koffi Win32 桥、附件暂存
      renderer/       # React 19 UI：仅经 window.ompDesktop 调用白名单接口
      shared/         # 跨层共享常量与类型定义
```

### 硬性隔离约束

1. **渲染层零特权**。`BrowserWindow` 与 `WebContentsView` 必须保持 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`、`allowRunningInsecureContent: false`。`apps/desktop/src/renderer/` 禁止导入 `electron`、`node:*`、`koffi`、`sharp`、`fs`、`child_process`、`net`、`http`、`https`、`worker_threads` 或跨层导入 `main/`、`adapter/`、`preload/`。
2. **协议核纯函数化**。`packages/protocol/src/` 不得引入任何 Electron、Node 原生模块或 OS 依赖，确保所有 TSP 帧合并、`SurfaceView` 驱逐、输入归属与回执状态机均可在 Vitest/Bun 下毫秒级确定性回放。
3. **Koffi 最小权限面**。`koffi` 仅允许在 `apps/desktop/src/adapter/windows/` 内使用，只封装 Node/Electron 无法替代的四类 Win32 调用。
   - 挂起创建进程并加入专用 Windows Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`），防止任何异常退出留下孤儿 `omp.exe` 或子进程树。
   - 隐藏 ConPTY（显式加载经 `bundle.json` 校验的 `resources/omp/conpty/conpty.dll` 导出的 `CreatePseudoConsole`，避免 Windows 旧版系统 `conhost.exe` 吞没出站 APC 与截断长入站帧）或本机命名管道句柄及对端 PID 校验（`GetNamedPipeServerProcessId` / `GetNamedPipeClientProcessId`）。
   - Windows 进程内存与 CPU 计数器采样（`PrivateWorkingSetSize`、`WorkingSetSize`、`PagefileUsage`），供底栏内存展示与 G4 非 ETW 诊断使用。
   - 附件受限暂存期间的文件句柄与身份校验（直至 OMP 原生承接该能力）。
4. **桌面层禁直读 OMP 内部存储**。`apps/desktop/src/` 与 `packages/protocol/src/` 禁止直接读写 OMP 的 `models.yml`、`config.yml`、`sessions/` 目录或 `.jsonl` 会话文件。会话列表、项目列表与只读快照统一经 `ReadOnlyCatalog` 调用 OMP 同包只读入口或原生索引，不另建第二套解析器或数据库。

## 三、外链与 HTML 页面安全沙箱（`WebContentsView`）

3.0 废弃 2.0 的原生 COM Edge WebView2 实现，统一使用 Electron `WebContentsView` 在右侧抽屉承载外链与 HTML 预览，并严格区分两种只读隔离模式。

| 约束维度 | 外链预览模式（用户确认「在抽屉打开」后） | HTML 预览卡模式（用户点击「预览页面」后） |
| --- | --- | --- |
| 创建时机 | 确认前零视图创建、零网络请求 | 点击前零视图创建、零子进程启动；流式未闭合时禁用入口 |
| 会话与特权 | 独立临时内存 `Session`（无 `persist:`），`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、**无 `preload`**、零宿主 IPC | 同左，独立临时内存 `Session`，无 `preload`，零宿主 IPC |
| 网络与导航策略 | 导航前与 `will-navigate` 双重 URL 白名单校验（仅 `http:`/`https:`），`setWindowOpenHandler` 一律拒绝，禁下载、禁权限请求、禁自动填充 | 注入首位零联网 CSP（`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'`）；`webRequest` 拦截全部外网与本地子资源（返回拦截并计数）；禁止后续跳转与弹窗；超过 2 MiB 回退查看源码 |
| 关闭与退出清理 | 关闭抽屉或退出进程时立即销毁 `WebContentsView` 并调用临时 `Session` 清理，确保零残留进程与磁盘数据 | 同左，关闭即销毁，不落盘临时 HTML 或缓存 |

## 四、进程打包与分发校验

- `electron-builder` 将桌面源码打入 `app.asar`，仅将 `koffi` 与 `sharp` 经 `asarUnpack` 释放。
- 独立预打包的 `omp.exe`、`pi_natives.win32-x64.node`、微软官方签名 MIT `conpty/conpty.dll` 与 `conpty/OpenConsole.exe`（锁定于 `scripts/omp/conpty-lock.json`）以及 `bundle.json` 经 `extraResources` 置于 `resources/omp`。
- `utilityProcess` 在首次拉起 `omp.exe` 前校验 `resources/omp/bundle.json` 中记录的每一个二进制、原生插件与 ConPTY 文件 SHA-256（同时拒绝未登记文件与符号链接）；校验失败时进入只读错误态，禁止启动宿主、禁止写入用户资料、禁止回退到系统 PATH 中的 `omp` 或系统 `conhost.exe`。
