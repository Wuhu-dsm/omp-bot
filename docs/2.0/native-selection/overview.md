# Windows 桌面 · Rust + Rune

框架选型结束。Rune 已跑通 Windows 原生窗口、受保护的 OMP 通信、回环发送和审批。真实模型已在隔离窗口验证单轮回复。[现有可运行入口](../../../README.md#运行-rune-演示)只提供回环演示。

**M1 下一步**是把真实模型接入可持续使用的单对话窗口。沿用[同一宿主](../README.md)和[输入归属](phase-2-ownership.md)，完成输入、发送、流式显示和关窗回收。按[逐期验收表](acceptance.md)交付可重开的真实对话，M2 起依次补齐输入、工具、工作台和其他能力。

## 构建与交互

- Windows x64，Rust 1.99.1 和 MSVC，固定 [Rune 295c17c](https://github.com/anomalyco/rune/tree/295c17c77be13f6477935de0b390af7b1debc760)。[构建入口](../../../experiments/native-selection/rune/native_build.py)核对源码树、依赖锁和导入项。原生窗口启用完整图像着色器，离屏工具单独构建。
- 交互依据为本地 `dev` 的 `fe25c09`。核对 `apps/desktop/src/renderer/` 下的 `stream/index.tsx`、`composer/frame.tsx` 和 `dock/prompt.tsx`。Rune 负责窗口、绘制、输入、草稿和选区。
- Bun 1.4.5 运行 OMP 19.8.4。每个活跃根只有一个写入宿主。已挂载控件走 TSP，独立查询和定向操作走同宿主 RPC。会话、队列、历史、审批和代理状态由 OMP 决定。
- [回环演示](../../../experiments/native-selection/rune/live_demo.py)用“演示审批”触发临时文件写入。[真实模型用例](../../../experiments/native-selection/rune/live_provider.py)对接本机 7863，密钥只经进程环境传递。真实入口不复用回环的固定答复。

## 遗留技术债

当前包依赖隔离驱动，正式桌面入口需独立。OMP 升级时复验 M0、Windows 和输入保护差异。产品路径接通后清除被替代的临时桥接。

## 剩余问题

M2 验长对话最后一帧与资源回收，M4 验双窗焦点。保持本机 240 Hz，物理 60 Hz 待验。选型测量脚本已移除，性能验收针对产品构建进行。日常开发按[回归清单](testing.md)选择检查。
