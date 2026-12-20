# M1 空工作台性能复验

依据[性能预算](native-selection/performance.md)的 W0。目标是判断同一发布包的 UI 能否以 80 MiB 私有工作集、1,000 ms 首次交互和单核 1% 的空闲 CPU 运行。带一个已完成短对话的全组另外列账。

| 输入 | 预期 | 禁止副作用 | 证据 |
| --- | --- | --- | --- |
| 无密钥启动，空工作台，定向点击标题栏 | 点击确实触发对应界面变化。以确认变化的时间为 P02 上界，排除仅窗口已创建的假就绪 | 不启 OMP，不接触用户桌面或账户，不调整刷新率 | 进程创建、窗口可见、实际响应时间，输入前后状态 |
| 同一 UI 空闲 | 60 秒安定后再采 60 秒，私有工作集与私有提交分开，统计各自稳态和峰值，CPU 按单逻辑核计 | 不用总工作集或峰值替代稳态，不关闭动画、缩放或正常功能 | 按进程身份、窗口、时间记录原始采样和汇总 |
| 专用目录和回环模型，真实 OMP 已完成一问一答 | 从全新资料目录发一条固定中文，只有一次请求和一组历史。纯宿主同轮对照，另跑含 Rune 的同一发布包 | 不混入共享测试端或其他应用，不改用户资料，禁止发往外部模型 | 同一输入、宿主记录、UI 和完整进程组的独立费用以及自然退出结果 |

工具按 PID 与创建时间识别进程。诊断默认在专属 Windows 桌面上运行，不调用 `SwitchDesktop` 或任何系统输入注入。仅向本轮隔离窗口投递定向事件。保留每轮原始数据，首轮预热独列，后续正式轮次逐项比较。同一包哈希、性能配置、机器、DPI 和显示模式须可复核。诊断短跑不能替代六轮正式验收。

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

第一条覆盖超时、PID 复用、失焦、丢样和预热计分反例。第二条按纯宿主、空工作台、带宿主三个场景短跑，只等待 8 秒再采 6 秒。第三条只做一轮空工作台 60 秒安定与 60 秒采样。私有桌面上的真实进程可能因遮挡而停帧，结果只作诊断。

已明确获得前台授权时用下列命令。运行期间保持窗口可见和前台，脚本不改刷新率。先预热一组，再跑六组，每组先测纯宿主，逐场重建进程和配置。任何缺测、失焦、尺寸或环境变化都应先查原始记录。

```powershell
py -3 -X utf8 scripts/prove_m1_perf.py $package "$out-formal" --formal --foreground
```

[采集入口](../../scripts/prove_m1_perf.py)核对发布包文件哈希。纯宿主沿用同一启动器、Bun、OMP 和回环问答，仅以[轻量对端](../../experiments/native-selection/examples/w0.rs)取代 Rune。临时目录内用 Windows 目录联接指向同一份包内 OMP 源码。对端从挂载树取得编辑器和授权，发送一次“你好”，确认回复“pong”。对端和作业对象外的回环服务均不计入成本。带 Rune 的会话向本轮窗口投递同一文本，退出前后检查一次请求和两条消息。

[采样器](../../experiments/native-selection/rune/process_sample.py)先将挂起的启动器加入唯一作业对象，再放行子进程。按 PID 与创建时间追踪每个成员。`samples.jsonl` 只记录该作业成员的 CPU 累积时间、私有工作集、私有提交、独占和共享 GPU 字节。`window.json` 记录交互和自然退出。`result.json` 分组列出原始计数、峰值和稳态。CPU 按系统进程时间差除以实际采样秒数折算单核百分比。UI 组计启动器、Rune 和其控制台。Bun、守护进程、宿主控制台、工具另列。正式轮次另写 `costs.json` 与 `scores.json`，包含逐轮值及中位数、最小、最大。P02 从创建进程调用前开始计，按首次点击后侧栏由有字变为空白确认生效，包含等待前台的时间。恢复侧栏后再静置。

## 同轨迹修复对照

以下为 `8a43794` 与 `fdae958` 的专属桌面诊断。两轮均在原有 240 Hz 和 150% 缩放下，以真实 Rune 窗口收起再展开侧栏，静置 60 秒后采 60 秒，各得到 301 个样本。图集逐像素对照覆盖深浅两套、每套 52 张图块、1,480,256 个遮罩判定及带指针扰动的 360 帧 π。输出相同。正式计分须用最终发布包、真实前台与六组配对。

| 项目 | 修复前 | 修复后 |
| --- | ---: | ---: |
| UI 私有工作集 | 105.51 MiB | 91.77 MiB |
| UI 私有提交 | 178.97 MiB | 161.87 MiB |
| 侧栏发生响应 | 636 ms | 699 ms |
| UI 单核占用 | 0.000% | 0.026% |

P01 单轮诊断仍高于预算。证据目录 `D:\Codex\outputs\omp-m1-close\perf` 下有 `scenery-ab.json`、`sidebar-full-before.log`、`sidebar-full-after.log` 和 `native-pi\compare.log`。
