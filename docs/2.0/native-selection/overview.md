# Windows 桌面 · Rust + Rune

框架选型结束。[单对话客户端](../../../README.md#运行单对话客户端)通过 Rust 入口启动 Rune 与 OMP，接入本机真实模型。[回环演示](../../../README.md#运行-rune-演示)保留用于复验受保护的发送和审批。

**M1 已放行。** [本轮结果](../m1.md)覆盖启动、连续对话、停止再发、审批、失联恢复与重启续聊。继续使用[同一宿主](../README.md)和[输入归属](phase-2-ownership.md)。各项进度见[逐期验收表](acceptance.md)。

## 构建与交互

- Windows x64，Rust 1.99.1 和 MSVC，固定 [Rune 295c17c](https://github.com/anomalyco/rune/tree/295c17c77be13f6477935de0b390af7b1debc760)。[构建入口](../../../experiments/native-selection/rune/native_build.py)核对源码树、依赖锁和导入项。原生窗口启用完整图像着色器，离屏工具单独构建。
- 交互依据为历史 `dev` 分支的 `10ffa85`（该分支已删除目录 `apps/desktop/src/renderer/` 下的 `stream/index.tsx`、`composer/frame.tsx` 和 `dock/prompt.tsx` 仅作视觉/交互参考，当前主分支禁止引入）。Rune 负责窗口、绘制、输入、草稿和选区。
- Bun 1.4.5 运行 OMP 19.8.6。每个活跃根只有一个写入宿主。已挂载控件走 TSP，独立查询和定向操作走同宿主 RPC。会话、队列、历史、审批和代理状态由 OMP 决定。
- [回环演示](../../../experiments/native-selection/rune/live_demo.py)用“演示审批”触发临时文件写入。[真实模型用例](../../../experiments/native-selection/rune/live_provider.py)（手工调用）对接本机 7863，密钥只经进程环境传递。[长对话定位校验](../../../experiments/native-selection/rune/live_history.py)（手工调用）用于 F04 阅读坐标复核。真实入口不复用回环的固定答复。

## 遗留技术债

原先位于验证目录的生产代码已迁入 [Rune 窗口](../../../apps/desktop/rune/window/src/main.rs) 和 [Windows 管道](../../../apps/desktop/src/rpc.rs)。验证驱动引用相同实现，客户端无需 Python。逐条反例与复验见 [M1 实测](../m1.md#本版实测)。

## 剩余问题

框架选型无未决项。[M1 计分](../m1-perf.md)只覆盖 P01 至 P03。M2 起按[性能预算](performance.md)在当前显示模式下检查输入延迟和滚动、流式更新的流畅度。双窗移交与长记录复制在本轮已回归，后续仍按[原里程碑](acceptance.md)验证完整资源回收与多会话能力。
