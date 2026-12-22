# omp-bot 3.0

**omp-bot 3.0** 是面向 Windows 的中文桌面工作台，目标是在自有桌面界面中完整对标 [Oh My Pi](https://github.com/can1357/oh-my-pi) TUI 的全部能力与体验。

桌面端采用 **Electron 45 + TypeScript + React 19 + Tailwind CSS 4 + shadcn/ui + Base UI**，以共享 `utilityProcess` 管理**多会话宿主池**，每个并发活跃根会话运行一个独立原版 Bun/OMP `InteractiveMode` 实例，由 OMP 原生 `__omp_worker_daemon` 共享 LSP、MCP、词预测、全文索引与会话租约。闲置会话按 LRU 自动休眠，点击历史会话先展示只读快照并在后台无闪烁唤醒。

移动客户端（Android / iOS）已选定 **Flutter**，详见[移动端选型与 Android 真机对照](docs/3.0/outlook/mobile-flutter.md)。多网关与移动端尚未纳入 M0 至 M9 排期，但 3.0 适配层保持与窗口生命周期解耦，预留[多网关边界](docs/3.0/outlook/multi-gateway.md)。

- [3.0 架构决议与路线图](docs/3.0/README.md)
- [技术栈与安全隔离](docs/3.0/tech-stack.md)
- [M0 至 M9 功能验收表](docs/3.0/acceptance.md)
- [G0 至 G5 放行门禁](docs/3.0/testing-gates.md)
- [Electron 性能与资源预算](docs/3.0/performance.md)
- [OMP 能力覆盖清单](docs/3.0/capabilities.md)
- [仓库静态与覆盖检查](docs/repository-checks.md)

## 同步 Oh My Pi

当前构建基于 [Oh My Pi v19.8.9](https://github.com/can1357/oh-my-pi/tree/v19.8.9)，锁定 [OMP 提交 c6884ae](https://github.com/can1357/oh-my-pi/tree/c6884ae630a67e6ab7d59ebdab70db0f51e171da)，相对原版零 2.0 改动。

在仓库根目录同步子模块。

```powershell
git submodule update --init -- vendor/oh-my-pi
```

Fork 的 `main` 只从上游 `can1357/oh-my-pi` 快进同步，`omp-bot-3.0` 分支自原版 `v19.8.9` 起步。M0.1 优先验证零 Fork 改动接入；仅在实证缺口时才允许提交可独立撤销的最小传输或身份补丁，详见[版本与维护](docs/3.0/README.md#版本与维护)。

## 仓库检查与独立预打包 OMP

在仓库根目录执行静态检查、单元测试与上游注册表对账。

```powershell
py -3 -X utf8 scripts/check_repo.py
py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'
py -3 -X utf8 scripts/check_coverage.py --upstream
```

独立预打包锁定版 OMP 运行时到 D 盘仓库外新目录。

```powershell
py -3 -X utf8 scripts/prepare_electron_omp.py D:\Codex\outputs\omp-3-runtime
```

## 当前状态

`dev3.0` 处于 **M0 前置规格就绪阶段**。`M0.1` 至 `M9.3` 全部切片均为「待验」，待 M0 底座与实测证据落地后逐项推进，进度以[验收表](docs/3.0/acceptance.md)为准。
