# omp-bot 3.0

每次开工前在基准分支 `dev3.0` 执行 `git pull --ff-only`，再创建开发 worktree 并记录 `$base = git rev-parse HEAD`。

桌面端采用 **Electron 45 + TypeScript + React 19 + Tailwind CSS 4 + shadcn/ui + Base UI**，技术栈与安全隔离边界见[技术选型](docs/3.0/tech-stack.md)。渲染层严格启用沙箱与上下文隔离，禁止 Node 权限与任意文件访问。界面使用简体中文，技术标识符保留原文。严禁重新引入 Rust、Rune、Cargo、COM WebView2 或 `.patch` 文件。

## 界面还原与验收

视觉以[已签收 UI 定稿](docs/3.0/ui/m2-ui-decisions.md)（含 M2、M3、M4 共 17 个切片）为准，未覆盖处对照锁定版 `dev`（`10ffa85`）。交互语义与键位裁决以锁定版 OMP 与[输入契约](docs/3.0/interaction.md)为准。

- 严格对照布局、层级、尺寸、间距、主题与各项交互状态。不得用整体相似掩盖局部缺失、叠字或明显偏差。
- 仅由渲染引擎造成且不影响观感和操作的微小差异，记录后即可通过，无需逐像素 RGBA 相同。
- 未经用户同意不得简化或替换已签收设计。旧版 `dev` 与 `2.0` 仅限视觉与规格参考，禁止复用旧业务逻辑、状态管理、过渡期护栏或构建链。
- 已有设计未覆盖且存在设计分叉的新界面，须先按[原型门禁](docs/3.0/testing-gates.md#原型与设计签收)在已忽略的 `out/prototypes/<slice>/index.html` 完成一次性零构建静态原型并经用户确认，再写正式界面代码。无分叉的逻辑修复或复用既有控件免画原型。

## 桌面与 OMP 的边界

- Electron 主进程管窗口、权限、剪贴板、系统对话框与隔离 `WebContentsView`。共享 `utilityProcess` 维护 `HostPoolManager` 与只读目录服务，独立于窗口生命周期。
- 每个并发活跃根会话独占一个原版 Bun/OMP `InteractiveMode` 子进程（`omp.exe`），由 OMP 原生 `__omp_worker_daemon` 共享 LSP、MCP、词预测、全文索引、Agent Mesh 与会话租约。闲置会话按 LRU 自动休眠并以快照秒开，详见[3.0 架构决议](docs/3.0/README.md)。
- `vendor/oh-my-pi` 对齐原版 OMP 最新正式版（当前 `v19.8.9`），零 2.0 残留修改。M0.1 优先验证零改动原版经隐藏 ConPTY 跑通 TSP。仅在实证缺口时才允许在 `omp-bot-3.0` 增加最小可上游化补丁，禁止把 UI 本地化、粘贴分档或业务控制器写回 Fork。禁止调用或导入 `runRpcMode`。
- 已挂载控件经 TSP 调用原回调，独立查询与定向操作走窄范围原生通道。无当期调用方不扩协议。自研编排或状态机须先说明原生限制、替代方案、状态归属、维护成本与移除条件，取得用户明确同意。
- 宿主执行前核验[输入归属](docs/3.0/ownership.md)。切会话、切回、刷新或移交窗口后旧授权失效。审批绑定原请求。写入结果未知时查宿主记录，禁止自动重发或跨通道补发。
- 严禁在 `apps/desktop/src/` 或 `packages/protocol/src/` 中直读 OMP `models.yml`、`config.yml`、`sessions/` 或 `.jsonl`，严禁重建 2.0 过渡期护栏。唯一受限边界见[仓库静态检查](docs/repository-checks.md#受限临时边界台账)。

## 合入前验收与交付

任一项失败或待验均不得合入或宣称完成。

1. 动手前列出输入、预期、禁止副作用与验证方法。行为变更先更新对应规格。修复先复现并保留反例，重构用同一输入对照前后结果。
2. 核对 `git status --short`、`git diff --name-status $base`、`git diff --check $base`，运行 `py -3 -X utf8 scripts/check_repo.py` 与 `py -3 -X utf8 -m unittest discover -s scripts -p 'test_*.py'`。
3. 按差异取[放行门禁与复验入口](docs/3.0/testing-gates.md)的并集。禁止跳过用例、放宽断言或删功能。单跑未保护对照不能证明输入保护有效。
4. 测试隔离用户配置与会话，默认用本地回环模型。窗口从创建起隐藏，不得抢占焦点，前台操作须明确授权。**涉及界面变更须附目标 Windows 真机前台窗口截图**，离屏图、原型图或日志均不能替代。缺授权、真机或环境时记待验。
5. 本轮范围内的遗留技术债与剩余问题须逐项修复清零（核对命令 `py -3 -X utf8 scripts/check_coverage.py --round M1.1 M1.2`，按实际切片替换），禁止靠改名、延期、删记录或双轨保留清零。确需裁决时列出原因、已试方案、选项、影响与建议。
6. 全部通过后仅将本次改动合入本地 `dev3.0`，保留无关改动。逐项报告命令、预期、实测、脱敏证据位置与判定（密钥不入库不写日志，禁以历史结果或总数替代本次证据），并列出生产代码增删及净行数、模块影响、新增状态归属、上游兼容成本和清理结果（空项写「0」或「无」）。

## 按需加载

遇到对应任务再读下列文档，勿预读无关分册。

| 触发场景 | 必读文档 |
| --- | --- |
| 改架构、多会话宿主池、通道分工或 OMP 升级 | [docs/3.0/README.md](docs/3.0/README.md)、[docs/3.0/capabilities.md](docs/3.0/capabilities.md) |
| 改 Electron 依赖、进程隔离、Koffi 或外链/HTML 沙箱 | [docs/3.0/tech-stack.md](docs/3.0/tech-stack.md)、[docs/3.0/ownership.md](docs/3.0/ownership.md) |
| 改静态规则、覆盖检查或受限边界 | [docs/repository-checks.md](docs/repository-checks.md) |
| 查切片验收表、G0 至 G5 门禁或 Electron G4 性能预算 | [docs/3.0/acceptance.md](docs/3.0/acceptance.md)、[docs/3.0/testing-gates.md](docs/3.0/testing-gates.md)、[docs/3.0/performance.md](docs/3.0/performance.md) |
| 查 M2、M3、M4 已签收 UI 规格与交互细节 | [docs/3.0/ui/m2-ui-decisions.md](docs/3.0/ui/m2-ui-decisions.md)、[docs/3.0/ui/m3-ui-decisions.md](docs/3.0/ui/m3-ui-decisions.md)、[docs/3.0/ui/m4-ui-decisions.md](docs/3.0/ui/m4-ui-decisions.md) |
| 做输入法、真实双窗、并发多根与前台实机验收 | [docs/3.0/phase-live.md](docs/3.0/phase-live.md) |
