# M1 空工作台性能复验

依据[性能预算](native-selection/performance.md)的 W0。目标是判断同一发布包的 UI 能否以 100 MiB 私有工作集、1,000 ms 首次交互和单核 2% 的空闲 CPU 运行。带一个已完成短对话的全组另外列账。

| 输入 | 预期 | 禁止副作用 | 证据 |
| --- | --- | --- | --- |
| 无密钥启动，空工作台，定向点击标题栏 | 点击确实触发对应界面变化。以确认变化的时间为 P02 上界，排除仅窗口已创建的假就绪 | 不启 OMP，不接触用户桌面或账户，不调整刷新率 | 进程创建、窗口可见、实际响应时间，输入前后状态 |
| 同一 UI 空闲 | 60 秒安定后再采 60 秒，私有工作集与私有提交分开，统计各自稳态和峰值，CPU 按单逻辑核计 | 不用总工作集或峰值替代稳态，不关闭动画、缩放或正常功能 | 按进程身份、窗口、时间记录原始采样和汇总 |
| 专用目录和回环模型，真实 OMP 已完成一问一答 | 从全新资料目录发一条固定中文，只有一次请求和一组历史。纯宿主同轮对照，另跑含 Rune 的同一发布包 | 不混入共享测试端或其他应用，不改用户资料，禁止发往外部模型 | 同一输入、宿主记录、UI 和完整进程组的独立费用以及自然退出结果 |

工具按 PID 与创建时间识别进程。诊断默认在专属 Windows 桌面上运行，不调用 `SwitchDesktop` 或任何系统输入注入。仅向本轮隔离窗口投递定向事件。保留每轮原始数据，首轮预热独列，后续正式轮次逐项比较。同一包哈希、性能配置、机器、DPI 和显示模式须可复核。诊断短跑不能替代六轮正式验收。

纯宿主对照也按同一挂载树判断输入是否可用，只在编辑器及其祖先允许输入时发送一次。若出现暂停、阻塞面板或额外可操作卡片，该场景不再是预定的简单对话，对照端应停止并保留异常原因，不得自动代点任何回调。

## 本次候选包

**G4 正式计分已通过。** 候选包位于 `D:/Codex/outputs/omp-m1-r10/release`（基于 `2.0` 的 `9086665` 加 R10 改动，OMP `19.8.6` / Fork [2447d2b](https://github.com/Wuhu-dsm/oh-my-pi/commit/2447d2b9ab069b336d4340afaf38923eb05acc7a)）。`omp-bot.exe` SHA-256 前缀 `0698f6cb21f3`，`rune-window.exe` `e1e31156f30e`，`omp/omp.exe` `12bfbdb0d726`，`pi_natives.win32-x64.node` `51155a526b4e`。机器保持 2560 × 1440、240 Hz、150% 缩放，原生客户区 1440 × 1140，Windows 电源方案 `a1841308-3541-4fab-bc81-f71556f20b4a`，NVIDIA GeForce RTX 5070 Ti（驱动 `32.0.16.2101`）。

本机正式证据位于 `D:/Codex/outputs/omp-m1-r10/formal-v2/`（`scores.json`、`costs.json`、`machine.json`、`manifest.json` 及 `0-reference` 至 `6-chat` 共 21 场原始目录）。1 轮预热 + 6 组正式配对全部完成，无丢样（`dropped=0`）、无失焦、无 `resume-*` 目录或 `interrupted.json`、无残留进程（`remaining=[]`）、全部自然退出（`exit_code=0`）。`manifest.json` 与 `release/desktop.json` 文件摘要及 10 份受保护 Fork 源码一致。

| 指标 | 预算 | 预热 | 六组中位数 | 六组范围（最小–最大） | 判定 |
| --- | ---: | ---: | ---: | --- | --- |
| P01 空工作台 UI 私有工作集 | ≤ 100 MiB | 98.76 MiB | **96.83 MiB**（`96.828125`） | 96.36–102.79 MiB | 通过 |
| P02 创建进程至首个可交互响应 | ≤ 1,000 ms | 971.31 ms | **907.80 ms**（`907.803850`） | 892.62–988.35 ms | 通过 |
| P03 空闲 60 秒单核 CPU | ≤ 2% | 0.729% | **0.599%**（`0.598935%`） | 0.365%–0.781% | 通过 |

第 3 组空工作台 `3-empty` 稳态私有工作集中位数为 102.79 MiB（保留全部六组离群值，不剔除）：第 10–20 秒为 99.26–100.05 MiB，与其余轮次一致；`ready_s=3.128` 秒对应的稳态窗口 `[63.128, 123.128]` 秒内，`gpu_shared` 于 `68.489` 秒由 30.77 MiB 跳升至 33.52 MiB（+2.75 MiB，`90.091` 秒单样本回落至 32.52 MiB 后于 `90.250` 秒回到 33.52 MiB），私有工作集为 99.85 → 102.79 MiB（峰值 103.66 MiB），私有提交 196.80 → 199.93 MiB（峰值 200.80 MiB），稳定在 33.52 MiB 档位无持续增长。R9 的 `empty-diag-2` 也出现相同 33.52 MiB `gpu_shared` 档位，属驱动共享显存离散分配。

全组与带短对话（1 次中文提问、1 次回环回复 `roles=['user', 'assistant']`）的独立费用（`costs.json` 六组中位数）：

| 分组 | 单核 CPU | 私有工作集稳态（最小–最大） | 私有工作集启动峰值 | 私有提交稳态 | 独占 GPU 稳态 | 共享 GPU 稳态 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `reference.ui` | 0.000% | 0.74 MiB（0.73–0.76） | 0.75 MiB | 1.09 MiB | 0.00 MiB | 0.00 MiB |
| `reference.all` | 0.000% | 317.47 MiB（308.52–323.51） | 300.43 MiB | 875.71 MiB | 0.00 MiB | 0.00 MiB |
| `empty.ui` | 0.599% | 96.83 MiB（96.36–102.79） | 167.99 MiB | 192.88 MiB | 91.66 MiB | 30.77 MiB |
| `chat.ui` | 0.429% | 113.42 MiB（112.27–117.14） | 166.78 MiB | 233.93 MiB | 105.24 MiB | 30.39 MiB |
| `chat.all` | 0.468% | 433.43 MiB（426.70–436.84） | 511.82 MiB | 1,114.01 MiB | 105.24 MiB | 30.39 MiB |

### 迭代与根因记录

- **前台隔离修复**：本机 `SPI_GETFOREGROUNDLOCKTIMEOUT` 为 `2147483647` ms，同一 Python 进程内连续两次启动前台窗口时第二次 `SetForegroundWindow` 返回失败。[采集脚本](../../scripts/prove_m1_perf.py)改为每场前台用例使用独立子进程（`--single-case`，失焦退出码 `FOCUS_LOST_EXIT=75`），并由 `scripts/test_m1_perf.py` 补单测覆盖（8/8 通过）。
- **R8 正式基线未通过 P03**：`D:/Codex/outputs/omp-m1-r8/formal-v2/`（`9086665` + `metrics.rs` + `prove_m1_perf.py`）7 组无失焦，P01 `97.63 MiB`（97.20–97.86）、P02 `900.77 ms`（891.52–917.25）通过，P03 `2.370%`（1.927%–2.727%）超限；同批 `chat.all` CPU 为 `0.625%`。
- **R9 根因定位**：先对 `apps/desktop/rune/window/src/scenery/pi.rs` 做逐字节等价优化（预计算行缓冲 `floor_u8`、整行清零/拷贝、跳过零透明像素），深浅主题与悬停 720 帧零字节差异（`D:/Codex/outputs/omp-m1-r9/checks/pi-opt-verify.log`），独立微基准平均 2,080.4 µs（原版，`pi-bench-compare.log`）→ 868.6 µs（含浮点边界保护，`pi-opt-verify.log`）；但 `empty-diag-2` 仍为 `2.656%`。进一步按 `QueryThreadCycleTime` 采样 10 秒定位 60 fps 唤醒开销（原始记录归档于 `D:/Codex/outputs/omp-m1-r9/checks/{cycle-ab-1,cycle-ab-2}.log`）：

  | 诊断构建 | 总周期（Mcyc / 10s） | 进程 CPU | 说明 |
  | --- | ---: | ---: | --- |
  | `no-pi-upd` | 3,440.2 | 0.47% | 60 Hz 唤醒，不触发 `Pixels` 更新 |
  | `bd-30fps` | 2,323.9 | 0.47% | 仅背景 30 fps |
  | `pi-only` | 4,924.4 | 1.41% | 仅 π 60 fps 更新 |
  | `floor-540` | 3,892.9 | 1.72% | π 零计算，540 × 264 `replace` 60 fps |
  | `floor-1px` | 3,847.9 | 1.87% | π 零计算，1 × 1 `update_rects` 60 fps |
  | `pi-30fps-1` / `pi-30fps-2` | 3,364.5 / 3,371.3 | 0.62% / 0.31% | 空闲 π 同步 30 fps |

  可见即使零 CPU 栅格化，60 fps `Pixels` 提交仍迫使主线程与 D3D12 呈现线程逼近 2% 上限。用户裁决采用 **方案 A**：空闲欢迎页 π 动画与背景 30 fps 同拍（单次唤醒，内部 60 Hz 物理子步保留），悬停或交互时恢复 60 fps，`P03 ≤ 2%` 预算不变。`D:/Codex/outputs/omp-m1-r9/diag/pi-30fps-60s/0-empty/result.json` 单轮 60 秒诊断为 `0.935%`、`97.84 MiB`、`880.40 ms`。
- **R10 首次尝试中断与重跑**：`D:/Codex/outputs/omp-m1-r10/formal/` 在 `0-empty` 初始取得前台时因外部窗口占用前景被系统拒绝，未投递键鼠即中止：应用自然退出（`0-empty/window.json`：`exit_code=0`，`remaining=[]`），采集脚本报错退出（`checks/formal.log`：`exit=1`）。待用户让出前台后改用全新目录 `formal-v2` 完成上述正式计分，P03 由 R8 的 `2.370%` 降至 `0.599%`（降幅 74.7%）。
- **历史 R7 记录**：`D:/Codex/outputs/omp-m1-close/perf/formal-r7/` 预热因外部窗口接管中断（`0-empty/window.json` 38.315 秒）及二次未获初始前台（`resume-1/0-empty/window.json`），正式配对 0/6，已被 R10 `formal-v2` 取代。

## 图集驻留修复

原版 Rune 在 1440 × 1140 客户区、150% 缩放下，仅窗口进程稳态私有工作集已达 100 MiB。先复测同一侧栏操作的完整工作集，再依据 [Rune 锁定版本](../../experiments/native-selection/rune/window_test.py) 的 `Pixels::from_rgba_gpu_only`、`on_reload` 和 `set_gpu_only` 接口释放已上传的图块副本。设备重置等需要图块时从同一 WebP 按原裁切和着色重载。点击遮罩只需原有透明度判定结果。π 的浮点中间层只保留实际采样范围，倒影两侧各留五个像素的最大偏移。最终输出依然为原始 540 × 264 RGBA。图片、坐标、动画节拍、可点击区域与交互保持不变，比较两种主题全部图块和遮罩并在原窗口复测。图集只归当前窗口所有，不涉及 OMP。

## 原生进程

启动器已经使用 Windows GUI 子系统，此前原生 Rune 会创建一个约占 4.8 MiB 的隐藏控制台。仅在 Windows `native` 且不含 `snapshot` 的构建中改用 GUI 子系统。窗口继续使用继承的标准输入和输出管道。核对导入表、进程树、实际输入与退出，测试构建仍要能跑原命令行快照。

## 复验方式

在 Windows x64 的仓库根目录使用带 pywin32 和 Pillow 的 Python 3.13，计数器需支持 `Process V2` 与 `GPU Process Memory`。传入由 [Windows 构建脚本](../../scripts/build_desktop.py) 打出的原生包。输出必须是仓库外的 D 盘新目录。使用已配置的 D 盘 Cargo 缓存、编译目录和临时目录。

```powershell
$package = 'D:\Codex\outputs\omp-m1-close\release'
$out = 'D:\Codex\outputs\omp-m1-close\w0'
py -3 -X utf8 scripts/test_m1_perf.py
py -3 -X utf8 scripts/prove_m1_perf.py $package "$out-short" --quick
py -3 -X utf8 scripts/prove_m1_perf.py $package "$out-empty" --case empty
```

第一条覆盖三项预算边界、超时、PID 复用、失焦、丢样和预热计分反例。第二条按纯宿主、空工作台、带宿主三个场景短跑，只等待 8 秒再采 6 秒。第三条只做一轮空工作台 60 秒安定与 60 秒采样。私有桌面上的真实进程可能因遮挡而停帧，结果只作诊断。

已明确获得前台授权时用下列命令。运行期间保持窗口可见和前台，脚本不改刷新率。仅向作业内已核验的 Rune 窗口投递消息。取得前台后任何一次检测到失焦都中止本轮，不自动抢回焦点。保留已采样数据与 `window.json` 中的中止时间和原因。先预热一组，再跑六组，每组先测纯宿主，逐场重建进程和配置。任何缺测、失焦、尺寸或环境变化都应先查原始记录。

```powershell
py -3 -X utf8 scripts/prove_m1_perf.py $package "$out-formal" --formal --foreground
```

仅当原窗口仍存活、接管窗口的进程已确认在本轮作业之外时，才可按外部失焦处理。同进程弹窗、同作业的其他窗口或无法确认归属均中止且不准续测。只记录归属判断，不保存外部进程名或 PID。若前台被其他应用接管，先人工复核 `window.json` 与 `interrupted.json`。确认外因后方可沿用原目录，增加 `--resume "已核实的外部打断及证据位置"`，把引号内文字换为实际原因。计量器核对机器、测量配置、程序和已保存证据的哈希。已完成配对全部保留，包含所有离群值。补测从受干扰组的纯宿主开始，在新建的 `resume-1` 等目录留存理由与数据。没有可核实的前台转移记录、程序异常退出、超时、预算失败、记录缺失或配置改变均不接受续测。脚本不会自行重试。

[采集入口](../../scripts/prove_m1_perf.py)在启动、续测和每组结束时核对发布包文件哈希，并按[子模块源码清单](../../scripts/m0/omp_source.py)比较构建时留在 `verification` 的受保护 TypeScript 输入与父仓库锁定的 Git 对象，清单随 Fork 变更自动更新。每场的显示模式与首轮机器记录一致。纯宿主沿用同一启动器、清单、预编译 OMP 和回环问答，仅以[轻量对端](../../experiments/native-selection/examples/w0.rs)取代 Rune。临时目录内用 Windows 目录联接指向同一份预编译 OMP 与原生插件。对端从挂载树取得编辑器和授权，发送一次“你好”，确认回复“pong”。对端和作业对象外的回环服务均不计入成本。带 Rune 的会话向本轮窗口投递同一文本，退出前后检查一次请求和两条消息。带会话截图取自采样结束后、关闭之前的当前窗口，防止把写入历史与渲染完成混淆。

[采样器](../../experiments/native-selection/rune/process_sample.py)先将挂起的启动器加入唯一作业对象，再放行子进程。按 PID 与创建时间追踪每个成员。`samples.jsonl` 只记录该作业成员的 CPU 累积时间、私有工作集、私有提交、独占和共享 GPU 字节。`window.json` 记录交互和自然退出。`result.json` 分组列出原始计数、峰值和稳态。CPU 按系统进程时间差除以实际采样秒数折算单核百分比。UI 组计启动器、Rune 和其控制台。Bun、守护进程、宿主控制台、工具另列。正式轮次另写 `costs.json` 与 `scores.json`，包含逐轮值及中位数、最小、最大。P02 从创建进程调用前开始计，按首次点击后侧栏由有字变为空白确认生效，包含等待前台的时间。恢复侧栏后再静置。

## 同轨迹修复对照

以下为 `8a43794` 与 `fdae958` 的专属桌面诊断。两轮均在原有 240 Hz 和 150% 缩放下，以真实 Rune 窗口收起再展开侧栏，静置 60 秒后采 60 秒，各得到 301 个样本。图集逐像素对照覆盖深浅两套、每套 52 张图块、1,480,256 个遮罩判定及带指针扰动的 360 帧 π。输出相同。正式计分须用最终发布包、真实前台与六组配对。

| 项目 | 修复前 | 修复后 |
| --- | ---: | ---: |
| UI 私有工作集 | 105.51 MiB | 91.77 MiB |
| UI 私有提交 | 178.97 MiB | 161.87 MiB |
| 侧栏发生响应 | 636 ms | 699 ms |
| UI 单核占用 | 0.000% | 0.026% |

该次 P01 单轮诊断高于校准前的预算。证据目录 `D:\Codex\outputs\omp-m1-close\perf` 下有 `scenery-ab.json`、`sidebar-full-before.log`、`sidebar-full-after.log` 和 `native-pi\compare.log`。

## 校准前的 240 Hz 前台单轮诊断

`release-offline` 候选包（OMP `e184d5d`，Rune 程序 SHA-256 前缀 `f3cde7efda3a`）用 `--case empty --foreground` 测量。保持 2560×1440、150% 缩放与 1440×1140 客户区。窗口 412 ms 可见，点击后侧栏文字亮像素 432 → 0，恢复到 432。侧栏复原后等 60 秒，再连续采 60.012 秒。376 个样本全部可见且聚焦，最大间隔 174 ms，无丢样、无宿主、无进程残留。

| 原预算 | 该轮结果 | 当时的判定 |
| --- | ---: | --- |
| P01 私有工作集 ≤ 80 MiB | 91.41 MiB，启动峰值 166.68 MiB | 超出 11.41 MiB |
| P02 首次交互 ≤ 1,000 ms | 982 ms | 单次在预算内，配对中位数待验 |
| P03 单核 CPU ≤ 1% | 1.458% | 超出 0.458 个百分点 |

私有提交中位数 193.81 MiB，独占与共享 GPU 内存分别为 91.67 和 30.77 MiB。上述分项不相加。D3D12 创建指令队列时出现的 16,740 KiB 私有分配已计入工作集。保留 `dev` 的前台动效，未改用空闲时暂停或纯 CPU 绘制。纯 CPU 窗口短测虽降到约 78 MiB，单核占用却升至约 47%。

带会话另以 `--case chat --quick` 在专属桌面短测，发送一次“你好”并显示“pong”。全组私有工作集 527.02 MiB，UI 87.76 MiB，OMP CLI 368.00 MiB，守护进程 66.38 MiB，宿主控制台 4.88 MiB。该轮只验证完整链路与分组。正式结论仍需最终包的六组配对。

同一证据目录下的 `release-focus-60` 保存机器、包和前台 `0-empty` 原始数据，`release-chat-render\0-chat` 保存会话结果和回复截图，`d3d-results.log` 和 `visible-only3.log` 分别记录队列、纯 CPU 对照。
