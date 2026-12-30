# macOS Cloud Agent 环境

本说明对应 `.cursor/environment.json`。目标是让 macOS Cloud Agent 在构建环境时按项目配置准备 Bun、Rust 工具链和锁定的上游 SDK。配置里不写凭据和模型密钥，也不在启动时打开桌面应用。

## 各字段做什么

- `platform`：设为 `macos`，环境使用 macOS。不写 `build`、`image`、`snapshot`。macOS 不允许这三项，基础层改由 `baseInstall` 准备。也不写 `shell`。macOS 用 bash 执行脚本。
- `baseInstall`：完整构建时、在 `install` 之前运行。安装 Bun 1.5.0。已是 1.5.0 则跳过安装。使用 Bun 官方安装方式，不用 apt。结束后检查 `bun --version` 必须是 `1.5.0`。同时准备 Rust 工具链 `nightly-2026-12-14`。上游原生模块的 host 构建走 Cargo，锁定文件是导出目录里的 `rust-toolchain.toml`。机器上的 Rust 若不是这个版本，脚本会安装 rustup（若尚未安装）并安装该工具链，不假设预装 Rust 已经匹配。
- `install`：构建时在检出之后运行，并且可以重复执行。初始化锁定子模块 `vendor/oh-my-pi`，核对提交为 `3766207235cff9469925705895436938820722e6`。按 [testing.md](testing.md)「准备 PR」，把该提交导出到仓库外的空目录：仓库上一级的 `omp-bot-v5-sdk`。重复执行时先清空再导出，保证目录为空。然后只在导出目录执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
bun --no-env-file run build:native
bun --no-env-file run prepare
```

再在仓库根目录执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
```

不直接在 `vendor/oh-my-pi` 里安装或生成文件。导出目录的绝对路径会写到 `$HOME/.omp-bot-v5-sdk-env`，内容是 `export V5_SDK_ROOT=...`。后续命令需要这个根目录时，先执行 `source "$HOME/.omp-bot-v5-sdk-env"`。
- 不写 `start` 和 `terminals`，避免每次启动时自动打开桌面应用。

macOS 上的脚本按 bash 3.2 编写，不使用 bash 4 才有的语法。

## environment.json location

已保存的环境只有在 **environment.json location** 指向 `.cursor/environment.json` 时，才会读取这个文件。新建环境默认把该位置设为 None，需要手动选中这个文件。

## 默认分支

构建默认读取环境默认分支上的配置。本仓库的默认分支是 `main`，不是 `dev5.0`。因此：

- 在包含 `.cursor/environment.json` 的分支上启动 agent，或
- 把该环境的默认分支设为包含这个文件的分支。

只把文件提交到特性分支、却让环境继续从 `main` 构建时，构建不会读到这份配置。
