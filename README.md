# omp-bot 2.0

Windows 桌面已锁定 **Rust + Rune**。界面和交互沿用 `dev` 的 React 实现（`fe25c09`）。Bun 运行 OMP，每个活跃根会话只有一个写入宿主。已挂载控件通过 TSP 调用原回调，独立操作走同宿主 RPC。

**最终目标**是让用户在 omp-bot 中完成 Oh My Pi TUI 的全部操作，获得等价体验。当前已完成 M0，下一步交付 M1 真实单对话客户端。

[路线图与覆盖图](docs/2.0/README.md#六按什么顺序落地) · [逐项能力清单](docs/2.0/capabilities.md) · [各 M 验收表](docs/2.0/native-selection/acceptance.md) · [放行检查](docs/repository-checks.md)

## 同步 Oh My Pi

在主仓库根目录执行 `git submodule update --init -- vendor/oh-my-pi`。首次克隆支持 `--recurse-submodules`。需保留适配提交历史供回归，避免浅克隆子模块。切换主项目版本后重新同步，日常构建不跟随远端分支头。

上游 [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi/tree/v19.8.4) 锁定 v19.8.4。直接在 [Fork 适配分支](https://github.com/Wuhu-dsm/oh-my-pi/tree/codex/omp-bot-19.8.4) 上审查和修改源码，先提交并推送 Fork，再在主仓库用 `git add vendor/oh-my-pi` 更新指针。依赖按锁文件安装，按提交读取完整源码。未提交的子模块修改不进入构建。升级和移除适配见[版本与维护](docs/2.0/README.md#版本与维护)。

## 运行 Rune 演示

本机已构建的验证包可双击 `D:\Codex\outputs\omp-m1\fork-0558c50-e6013b\启动 Rune.lnk`。它使用隔离的 OMP 和本地回环回复，支持发送和审批，关闭窗口后结束临时会话。真实模型目前只有独立验证入口。

重新构建时，在 Windows x64 仓库根目录使用 PowerShell。需要 [锁定的 Rune 源码和 Rust 环境](docs/2.0/native-selection/overview.md#构建与交互)、已缓存的 Cargo 依赖、Python 3.11 或更新版本、pywin32、Bun 1.4.5、npm 与 Git。输出目录须在 D 盘仓库外且尚不存在。

```powershell
$rune = 'D:\Codex\work\omp-rune\verified'
$dir = Join-Path 'D:\Codex\outputs\omp-m1' ('preview-' + [guid]::NewGuid())
py -3 -B -X utf8 experiments/native-selection/rune/native_package.py --prepare $rune $dir
py -3 -B -X utf8 experiments/native-selection/rune/native_package.py --demo $dir
```

## 开发入口

- [M1 最小底座与遗留问题](docs/2.0/native-selection/overview.md) · [架构与路线图](docs/2.0/README.md)
- [M0 会话与审批](docs/2.0/m0.md) · [Fork 源码读取](scripts/m0/omp_source.py)
- [按改动选择回归检查](docs/2.0/native-selection/testing.md#检查命令与证据) · [功能验收](docs/2.0/native-selection/acceptance.md) · [性能预算](docs/2.0/native-selection/performance.md)
