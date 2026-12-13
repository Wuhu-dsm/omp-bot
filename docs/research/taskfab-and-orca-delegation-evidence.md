# TaskFab 与 Orca 跨会话委托与责任转移核对记录

- **文档定位**：[TaskFab 数字员工与 2026 桌面 Agent 生态对照](./taskfab-and-github-ecosystem.md) 的专题补充；聚焦「普通个人会话如何找到已有数字员工、责任何时转移与结果回执语义」。
- **与 S1 的边界**：本文全部内容**均为外部参考事实与待裁决备忘，不是 `omp-bot` 现有功能或新增决议，也不构成 S1 验收前提**。S1 决策边界见 [S1：OMP 桌面工作台九项决策与边界确认](../s1-workbench-boundaries.md)（其中附录记录了 S2 暂停前已确认的三条授权与委托术语边界）。
- **纠偏说明**：此前访谈中关于「工作台／选中消息／看板／只接外部」的四选一单选方案已作废——既不存在这样的互斥前提，也未获得用户对特定按钮、历史转移方式或界面布局的授权。
- **一手证据基线与脱敏声明**：
  - **TaskFab**：只读对照副本（上游参考 `huxixx/TaskFab`，无根目录 LICENSE，仅作机制核对、严禁复制源码；本机路径已脱敏），HEAD 固定为 `e1ac6daf330d1164439c051594de5d71c74875b5`。下文 `服务/`、`网页/`、`命令/` 分别指该仓库内的 `apps/taskfab-server/src/`、`apps/taskfab-web/src/`、`apps/taskfab-cli/src/`。
  - **Orca**：固定至上游提交 [stablyai/orca@02d1935d](https://github.com/stablyai/orca/tree/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d)，下文源码链接均绑定该提交，官方站点文档仅作辅助说明。
  - **核验性质**：全部结论来自静态审读源码与测试断言，**不是运行验收**；两个参照项目均未启动服务、未发送真实委托、未调用外部渠道。

---

## 一、TaskFab：持续履责、派工强度与工作恢复

1. **三层动机与文档时效**：
   - 原设计记录 `docs/codespec/specs/domain-agent/DIGITAL_EMPLOYEE_MIND_AND_KANBAN.md:8-36` 说明了核心动机：一次性工人失败后失去工作现场，长期知识库无法回答「重试刚才那件事」。
   - 当前实现由员工心智管理决策、看板保留工作事实、工人执行并回报、表达层负责对外沟通；**不可把早期文档中的 Python 路径或「一个员工全局 FIFO」当成当前运行事实**。
2. **代码会话不是员工花名册**：
   - `命令/arguments.ts:1,56-75` 不是员工命令集；`命令/tui/controller.ts:71-104` 的 `@` 按本会话活跃 Agent 解析；`网页/components/chat/ChatInput.vue:1371-1397` 走 `agent-message`。
   - `服务/turn/request-toolkit.ts:532-573,744-775` 将心智管理工具、外部编码 CLI 与普通助手同树协作分开；`服务/cli-delegation/cli-delegation-tools.ts:12-40` 调用的是外部编码 CLI；`服务/companion/companion-service.ts:1338-1349` 拒绝跨树协作。
   - 核对未发现内置的「普通助手按员工名发送交接请求」专用链路（但不能据此断言自定义集成不可能）。
3. **员工对话与人工指令不保证建卡或派工**：
   - 员工对话链路：`网页/components/console/EmployeeChatPanel.vue:149` → `网页/stores/console.ts:563-581` → `服务/employee/employee-routes.ts:1623-1642`，先记本机消息再唤醒。`服务/connector/feishu/service.ts:910-942` 复用收件存储；`服务/employee/employee-runtime.ts:1757-1763` 明确本地回复不外发。
   - 时间线人工指令另走 `网页/views/ConsoleView.vue:118-124,610-614` → `服务/employee/employee-routes.ts:948-982` 的 `nudge`，校验在岗状态、写入人工指令并触发处理。上述两条路径**均不保证建卡或启动工人**。
4. **不同强度的派工接口**：
   - `服务/employee/employee-routes.ts:1227-1357` 中，普通写卡不派工；`auto_dispatch=true` 要求存在开放的任务卡与幂等请求标识，先保存指定卡再唤醒。`服务/app.test.ts:949-1033` 断言同一请求重放不再新增唤醒。
   - `服务/employee/completion-contract.ts:86-116` 核验尝试号递增、工人会话存在、执行态非空闲，但**不核验最终成功**。
   - `服务/employee/employee-routes.ts:1423-1455` 另有直接调工人的 HTTP 路由，但不能据此虚构普通聊天中的派工按钮。
5. **轨道并发、尝试替换与完成门禁**：
   - `服务/employee/executive-wake-queue.ts:385-421` 与同名测试 `:128-152` 以「员工 + 轨道」为粒度串行，独立轨道可并发。
   - `服务/employee/employee-runtime.ts:2370-2418,2495,2638-2700,2831-2934,2983-3014` 表明：多阶段目标不能直接交给工人；工人绑定到员工自己的任务卡，执行尝试可更换，且旧尝试迟到回执不能覆盖新尝试；澄清与纠偏可继续原卡，独立交付或验收须另派。
   - `服务/employee/card-completion-gate.ts:71-160` 拒绝缺少成果、缺证据、已明确验证失败及子任务未闭合等情形；但结构校验通过仍**不等于用户目标已达成**。
   - `服务/employee/employee-runtime.test.ts:1205,1246,2646,2733` 覆盖并发、重启恢复、门禁及过期回执。
6. **内部群协作与外部渠道边界**：
   - `服务/employee/internal-group-service.ts:352-407,435-482`：人可点名或广播；员工发言必须指向明确对象，未指定群时须唯一可解析。`服务/employee/employee-runtime.ts:1106-1127` 携带关联卡号并唤醒接收方，**不是转移原卡所有权**。
   - `服务/connector/code-host/service.ts:440-481` 代码托管事件先记接收再入队；`服务/connector/feishu/service.ts:1284-1322` 群消息按来源附回复目标。`服务/employee/employee-runtime.ts:1517-1525` 的通用沟通目的地不含 GitHub，**不能用入站证据声称已具备 GitHub 双向闭环**。
7. **结果处置与对外回执区分**：
   - `服务/employee/completion-contract.ts:118-175` 的结果契约可因抑制重复、转交本机操作员或明确忽略而满足，甚至与 `服务/employee/employee-runtime.ts:1465` 的重试文案相左。因此「结果已处置」**不能展示为「已发送给原请求人」**。

---

## 二、Orca：跨会话寻址、请求语义与职责边界

1. **多入口形态与 OMP 适配边界**：
   - [Bot 快速入门](https://orca.dev/docs/bots#talk-to-it) 区分 Bot 独立对话、任意聊天 `@`、自动化与外部渠道。
   - [Bot 引擎名单](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/shared/bots/bot-agents.ts#L4-L34) 包含 `omp`；[OMP 适配](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/acp/acp-dialects/omp-dialect.ts#L160-L195) 走 ACP 路径，**不是 `omp-bot` 路线 A+ 的实测证明**；`orca` 是管理 Bot 与会话的宿主 CLI，并非 `omp` 的内置员工命令。
2. **自然语言路由与 `@` 消歧**：
   - [普通会话 `@` 上下文](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/shared/bots/bot-mention-context.ts#L212-L267) 将选择绑定到目标并为当条消息提供操作说明，明确未经要求不得外发，指定会话不可达时不得偷换目标。
   - [`bot list`](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/cli/bots/bot.ts#L157-L188) 返回名字、专长、暂停状态与地址。
   - [花名册命令说明](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/shared/bot-roster.ts#L154-L173) 与 [消息发送处理](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/cli/orchestration/messages/message-send-handler.ts#L120-L168)：由当前 Agent 将自然语言要求转为 `orchestration send --to bot:<名字或ID> --type question|handoff --subject … --body …`。用户无需手输命令，但这依赖模型转译，并非保证任意自然语言必被准确路由的关键词解析器。
3. **请求类型与策略拦截**：
   - [请求视图与返回规则](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/bots/bot-request-view.ts#L201-L270)：`question` 为征求意见，原会话保留交付责任、答案唤醒原会话；`handoff` 由 Bot 承接负责，个人会话内的请求卡仍可呈现答复；`status` 不委托工作（不可仅看花名册简短说明便断言结果只能在 Bot 端查看）。
   - [发送者身份解析](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/runtime/rpc/methods/orchestration/messaging/bot-recipient.ts#L216-L276) 区分普通项目聊天与 Bot 工人；[策略检查](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/bots/bot-request-policy.ts#L102-L132) 拒绝已暂停目标及 Bot 工人私自转交职责。
4. **持久准入、投递与无答复语义**：
   - [持久准入和通知](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/runtime/rpc/methods/orchestration/messaging/bot-request-send.ts#L245-L326) 先落库再唤醒；
   - [收据测试](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/bots/bot-request-sent-next.test.ts#L27-L58) 明示「已投递」不等于「已读」；
   - [个人会话请求卡](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/runtime/rpc/methods/orchestration/messaging/bot-request-owner-card.ts#L23-L53) 是请求投影，不是看板事项；
   - [无答复测试](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/bots/bot-request-settlement.test.ts#L299-L322) 证明对方回合执行成功仍可能落入 `unanswered`。
5. **事项写权、改派与工作区移交的区分**：
   - [Bot 事项写权](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/runtime/rpc/methods/bots-items-caller.ts#L96-L134) 与 [给其他 Bot 建事项](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/runtime/rpc/methods/bots-items-add.ts#L1-L101) 为独立路径；
   - [已存在事项改派](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/main/bots/bot-items-reassign.test.ts#L124-L194) 保留链接、状态与评论并变更负责方；
   - [工作区移交](https://github.com/stablyai/orca/blob/02d1935d3584bfd2096a9b5d5bab9310b4d0c83d/src/shared/bots/bot-take-over.ts#L40-L74) 才是移动整个工作区及既有 Agent 归属的操作；
   - [受监督工人](https://orca.dev/docs/cli/orchestration#core-model) 另有 Task / Dispatch 概念，不等同于命名 Bot。
6. **权限模型差异（不可照搬）**：
   - [Orca 安全模型](https://orca.dev/docs/bots/security#permissions) 默认可能沿用本人聊天权限模式；这与 `omp-bot` 已确认的「个人授权不传给员工」裁决相悖——可借鉴寻址与回执模型，**不可照搬权限继承**。

---

## 三、对 `omp-bot` 后续 S2 设计的参考建议与待裁决边界

> 本节仅作未来重启 S2 时的方案输入，不构成已批准规格或实施承诺。

1. **起点与动作拆分**：
   - 以「本人在普通 OMP 会话中说话」作为完整起点，而非从某个专用按钮或员工工作台起算；
   - 将「个人助手找人」「向员工咨询」「明确委托」「员工内部派工」「归还结果」五个动作明确拆分；
   - 普通会话可直接通过自然语言发起委托，`@` 用作消歧而非强制前缀；独立员工对话、看板、飞书与 GitHub 不因该能力相互排斥；
   - 委托本身**不自动转移整个工作区、不自动复制整段会话记录、不扩大权限**。
2. **技术映射评估（不违背 ADR-001 红线）**：
   - [ADR-001](../adr/0001-core-tech-stack.md) §二.1 严格限定 `--trusted-extension` 的 4 项职责，**不允许为委托给受信扩展增加第五项职责**；
   - 桌面托管的普通 OMP 会话可评估通过 [oh-my-pi@c473a2a2 注册宿主工具（`docs/rpc.md:163`）](https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/rpc.md#L163) 与 [回传协议（`docs/rpc.md:92–112`）](https://github.com/can1357/oh-my-pi/blob/c473a2a2b354b21c3a2daf8c91fe764a0f1419fc/docs/rpc.md#L92-L112) 接入；
   - 若未来需要原版终端或其他助手也能派工，可评估由应用提供独立 CLI；二者应指向同一员工目录、调用方校验、请求去重与回执管道，不另起第二套员工运行时。
3. **尚待用户裁决的分界线**：
   - 自主派单的授权生效范围（已撤回，待重启 S2 后再议）；
   - 委托时附带材料的范围与工作区移交行为；
   - 是否要求提供独立 CLI、其调用边界与凭据方案。
