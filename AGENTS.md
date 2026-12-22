# omp-bot

每次开工前在基准分支执行 `git pull --ff-only`，再创建开发 worktree 并记录 `$base = git rev-parse HEAD`。

桌面端使用 **Rust + Rune**，主工作台禁止 Electron、wry、CEF 及 Web 前端依赖。仅在用户批准的 M2.5 右侧抽屉内（外链及用户点击确认后的 HTML 页面预览）按需动态加载系统隔离的 Microsoft Edge WebView2（零宿主 IPC、凭据与本地文件暴露；HTML 沙箱零联网且默认允许内联脚本）。界面使用简体中文，技术标识符保留原文。

## 界面还原与验收

开工前锁定本轮 `dev` 提交，核对实景与样式源码。视觉以已签收设计稿为准，未覆盖处对照锁定版 `dev`。交互语义与键位冲突以锁定版 OMP 和 2.0 规格为准。

- 严格对照布局、层级、尺寸、间距与各项状态。字体、颜色、材质、图标尽可能一致。不得用整体相似掩盖局部缺失或明显偏差。
- 仅由渲染引擎造成且不影响观感和操作的微小差异，记录后即可通过，无需逐像素 RGBA 相同。
- 未经用户同意不得简化或替换原设计。旧版仅限界面素材与交互参考，禁止复用业务逻辑、状态管理、会话流程、通信、存储、依赖或构建链。
- `dev` 无现成设计且有分叉的新界面，须先按[原型与门禁](docs/2.0/native-selection/testing.md#正式放行)完成静态原型并经用户确认，再写 Rune 代码。无分叉的逻辑修复或复用既有控件免画原型。

## 桌面与 OMP 的边界

- Rust 管窗口、输入、绘制与受限通信。Bun 中的 OMP 管会话、历史、队列、审批与后台任务。每个活跃根会话只有一个[写入宿主](docs/2.0/README.md)，同根多窗共享。
- 已挂载控件经 TSP 调用原回调，独立查询与定向操作走同宿主 RPC。无当期调用方不扩协议。
- 接入或修改能力先查锁定版源码，写明原生入口与缺口。仅有 TUI 入口时评估最小桥接，不复制控制器。OMP 适配直接改 `vendor/oh-my-pi` Fork 并锁定已推送提交，禁止 `.patch` 文件。可自行升级 OMP，须验现有功能无损，升级前按[逐项清单](docs/2.0/capabilities.md)核对变化。
- 自研编排或状态机须先说明原生限制、替代方案、状态归属、维护成本与移除条件，取得用户明确同意。
- 宿主执行前核验[输入归属](docs/2.0/native-selection/phase-2-ownership.md)。切会话、刷新或移交窗口后旧授权失效（即使切回原会话）。审批绑定原请求。写入结果未知时查宿主记录，不自动重发。
- 涉及过渡期护栏（`wire.rs`、`commands.rs`、`bridge.rs`、`sessions.rs`、`host.rs`、`catalog.rs`、`attachments.rs`、`policy.rs`）时，先读[过渡期护栏退场台账](docs/repository-checks.md#过渡期护栏退场台账)，严禁扩写。

## 合入前验收与交付

任一项失败或待验均不得合入或宣称完成。

1. 动手前列出输入、预期、禁止副作用与验证方法。行为变更先更新对应规格。修复先复现并保留反例，迁移用同一输入对照前后结果。
2. 核对 `git status --short`、`git diff --name-status $base`、`git diff --check $base`，运行 `py -3 -X utf8 scripts/check_repo.py` 与 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'`。
3. 按差异取[验收矩阵](docs/2.0/native-selection/testing.md#检查命令与证据)的并集。禁止跳过用例、放宽断言或删功能。单跑直传对照不能证明输入保护有效。
4. 测试隔离用户配置与会话，默认用回环模型。窗口从创建起隐藏，不得抢占焦点，前台操作须明确授权。**涉及界面变更须附目标真机原生窗口截图**，离屏图、原型图或日志均不能替代。缺授权、真机或环境时记待验。
5. 本轮范围内的遗留技术债与剩余问题须逐项修复清零（核对命令 `py -3 -X utf8 scripts/check_coverage.py --round M1.1 M1.2`，按实际切片替换），禁止靠改名、延期、删记录或双轨保留清零。确需裁决时列出原因、已试方案、选项、影响与建议。
6. 全部通过后仅将本次改动合入本地 `2.0`，保留无关改动。逐项报告命令、预期、实测、脱敏证据位置与判定（密钥不入库不写日志，禁以历史结果或总数替代本次证据），并列出生产代码增删及净行数、模块影响、新增状态归属、上游兼容成本和清理结果（空项写「0」或「无」）。

## 按需加载

遇到对应任务再读下列文档，勿预读无关分册。

| 触发场景 | 必读文档 |
| --- | --- |
| 改架构、协议、宿主或 Fork 适配 | [docs/2.0/README.md](docs/2.0/README.md)、[docs/2.0/capabilities.md](docs/2.0/capabilities.md) |
| 改静态规则、覆盖检查或过渡期护栏 | [docs/repository-checks.md](docs/repository-checks.md)（[规则与强制手段](docs/repository-checks.md#规则与强制手段)、[退场台账](docs/repository-checks.md#过渡期护栏退场台账)） |
| 界面原型、验收矩阵、G0 至 G5 放行 | [docs/2.0/native-selection/testing.md](docs/2.0/native-selection/testing.md)、[docs/2.0/native-selection/acceptance.md](docs/2.0/native-selection/acceptance.md) |
| 输入法、真实双窗、显示性能实机验收 | [docs/2.0/native-selection/phase-6-live.md](docs/2.0/native-selection/phase-6-live.md) |
