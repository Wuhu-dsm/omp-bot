# macOS Cloud Agent 环境

本说明对应 `.cursor/environment.json`。目标是让 macOS Cloud Agent 准备 Bun、Rust、Ninja，完成上游 `build:native`，并用现有的 `scripts/gate_lib/macos.py` 的 `build()` 生成 `catboy.app`。配置里不写凭据和模型密钥，也不在启动时打开桌面应用。

## 上次失败

macOS Cloud Agent 试跑没有生成 `catboy.app`，原因有三处：

1. 启动时没有完成过的环境构建，预设没有自动执行。机器上原本没有 Bun。
2. 补跑 `install` 时，`build:native` 编译 `opusic-sys v0.7.7` 失败。CMake 使用 Ninja，机器没有 ninja。错误是 `CMake was unable to find a build program corresponding to "Ninja"`。
3. 安装中断后，仓库根目录依赖没装上。随后 `scripts/gate_lib/macos.py` 的 `build()` 失败：找不到 `@omp-bot/omp-adapter` 和 `zod`。

第一次成功 Build 之前，macOS agent 从空白镜像启动，并且每次启动运行 `install`。所以 Bun 1.5.0、Rust `nightly-2026-12-14`、Ninja，以及构建还需要的 CMake，不能只放在 `baseInstall`。`install` 自己会准备这些工具，不依赖 `baseInstall` 已经跑过。

## 各字段做什么

- `platform`：设为 `macos`，环境使用 macOS。不写 `build`、`image`、`snapshot`。macOS 不允许这三项，基础层改由 `baseInstall` 准备。也不写 `shell`。macOS 用 bash 执行脚本。
- `baseInstall`：完整构建时、在 `install` 之前运行。确保 Bun 1.5.0、Rust `nightly-2026-12-14`、Ninja。缺 CMake 时用 Homebrew 安装。已满足则跳过。Ninja 和 CMake 用 Homebrew 安装，不用 apt。Bun 用官方安装方式。结束后检查 `bun --version` 必须是 `1.5.0`。
- `install`：每次启动都会运行，并且可以重复执行。它先做和 `baseInstall` 相同的工具检查：Bun 1.5.0、Rust `nightly-2026-12-14`、Ninja，缺 CMake 时补上。然后初始化锁定子模块 `vendor/oh-my-pi`，核对提交为 `3766207235cff9469925705895436938820722e6`。按 [testing.md](testing.md)「准备 PR」，把该提交导出到仓库外的空目录：仓库上一级的 `omp-bot-v5-sdk`。重复执行时先清空再导出。然后只在导出目录执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
bun --no-env-file run build:native
bun --no-env-file run prepare
```

再在仓库根目录执行：

```sh
bun --no-env-file install --frozen-lockfile --ignore-scripts
```

不直接在 `vendor/oh-my-pi` 里安装或生成文件。根目录冻结安装会装上 `@omp-bot/omp-adapter` 和 `zod`。

之后设置 `V5_SDK_ROOT` 为导出目录，调用现有的 `scripts/gate_lib/macos.py` 的 `build()` 生成 `catboy.app`，不另写打包流程。输出目录是仓库上一级的 `omp-bot-v5-app`。`build()` 要求输出目录里还没有 `catboy.app`，所以重复执行时先删掉上一次的输出目录再构建。构建产物和临时目录都在仓库外，不写进工作树。生成后用同一个模块的 `validate()` 核对包。不会打开应用。

导出目录和产物目录的绝对路径会写到 `$HOME/.omp-bot-v5-sdk-env`。后续命令需要时，先执行 `source "$HOME/.omp-bot-v5-sdk-env"`。
- 不写 `start` 和 `terminals`，避免每次启动时自动打开桌面应用。

macOS 上的脚本按 bash 3.2 编写，不使用 bash 4 才有的语法。

## environment.json location

已保存的环境只有在 **environment.json location** 指向 `.cursor/environment.json` 时，才会读取这个文件。新建环境默认把该位置设为 None，需要手动选中这个文件。

## 默认分支

构建默认读取环境默认分支上的配置。本仓库的默认分支是 `main`，不是 `dev5.0`。因此：

- 在包含 `.cursor/environment.json` 的分支上启动 agent，或
- 把该环境的默认分支设为包含这个文件的分支。

只把文件提交到特性分支、却让环境继续从 `main` 构建时，构建不会读到这份配置。第一次成功 Build 之前，即使构建没有跑过，每次启动仍会运行 `install`，所以工具准备和 `catboy.app` 构建都放在 `install` 里。
