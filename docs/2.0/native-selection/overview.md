# Windows 桌面 · Rust + Rune

框架选型结束。[单对话客户端](../../../README.md#运行单对话客户端)通过 Rust 入口启动 Rune 与 OMP，接入本机真实模型。[回环演示](../../../README.md#运行-rune-演示)保留用于复验受保护的发送和审批。

**M1 开发中**。[本轮结果](../m1.md)覆盖启动、连续对话、停止再发和重启续聊。下一步沿用[同一宿主](../README.md)和[输入归属](phase-2-ownership.md)，完善审批、失联和恢复。各项进度见[逐期验收表](acceptance.md)。

## 构建与交互

- Windows x64，Rust 1.99.1 和 MSVC，固定 [Rune 295c17c](https://github.com/anomalyco/rune/tree/295c17c77be13f6477935de0b390af7b1debc760)。[构建入口](../../../experiments/native-selection/rune/native_build.py)核对源码树、依赖锁和导入项。原生窗口启用完整图像着色器，离屏工具单独构建。
- 交互依据为本地 `dev` 的 `fe25c09`。核对 `apps/desktop/src/renderer/` 下的 `stream/index.tsx`、`composer/frame.tsx` 和 `dock/prompt.tsx`。Rune 负责窗口、绘制、输入、草稿和选区。
- Bun 1.4.5 运行 OMP 19.8.4。每个活跃根只有一个写入宿主。已挂载控件走 TSP，独立查询和定向操作走同宿主 RPC。会话、队列、历史、审批和代理状态由 OMP 决定。
- [回环演示](../../../experiments/native-selection/rune/live_demo.py)用“演示审批”触发临时文件写入。[真实模型用例](../../../experiments/native-selection/rune/live_provider.py)对接本机 7863，密钥只经进程环境传递。真实入口不复用回环的固定答复。

## 遗留技术债

客户端无需 Python 驱动，仍复用验证目录下的 Rune 窗口和私有管道实现。隔离驱动暂留作自动回归。产品回归覆盖同一路径后移除重复入口。OMP 升级时复验 M0、Windows 和输入保护差异。

## 剩余问题

M2 验长对话最后一帧与资源回收，M4 验双窗焦点。保持本机 240 Hz，物理 60 Hz 待验。选型测量脚本已移除，性能验收针对产品构建进行。日常开发按[回归清单](testing.md)选择检查。
