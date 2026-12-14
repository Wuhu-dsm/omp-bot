# S1-M1 增量设计（全量设计 §2–3）

## D1 双轨与写路径

1. 独立目录用受管 Bun 生成 bun.lock，另复制清单和锁到空目录冻结安装。Worker tsconfig 映射到 runtime/bun-worker/node_modules 的真实声明，Bun 解析同一依赖树；禁止 any 替身。Node 仅依赖契约，不加载 OMP。受管路径显式指定，启动检查版本、清单及实际包版本。测试在隔离 HOME/USERPROFILE、LOCALAPPDATA、PI_CODING_AGENT_DIR、OMP_DAEMON_DIR、TEMP/TMP 运行，不使用个人账号或外网模型。
2. Worker 入口只静态加载无 SDK 依赖的预检；固定 PI_CODING_AGENT_DIR、默认 profile 和可信 Bun 配置，禁止项目 bunfig/preload、自动 dotenv/自动装包改变加载路径。按 D1.1 矩阵通过才动态加载 SDK。禁止自动启用写入工具、项目扩展或外部服务；M1 使用只读工具白名单。
3. 以 session/session-paths.ts:262 的 sessionDirForCwd(cwd,guiRoot) 和 M0 分桶双重约束。逐层 lstat/realpathSync.native 最近存在祖先，拒绝悬空链接、跨界重解析、设备名/ADS 与文件多硬链；根和目标物理比较规整大小写、UNC、扩展前缀、8.3、尾分隔，临时目录优先。私有目录不授予外部写权；不声称抵御同账号恶意并发替换内核对象。
4. 在公开 FileSessionStorage 及其返回 writer 的写入口（含追加、同步、原子替换、移动源和目标、删除）重验围栏与物理路径。限定**租约 ID 和唯一文件**，不只验桶；claimSession 若 ID 不匹配或未授予直接抛错，绝不把 null 交回 SDK。open-elsewhere、contested、replaced 等自动换 ID 路径在 claim/文件写入处阻断，禁止兄弟 JSONL，异常上报只读，不续用该实例。SessionManager.create 显式桶和受控新 ID；open 必传已守卫桶及 throwIfMissing，进入 SDK 前核对 v3 头、ID、可进入的工作目录，恢复模型不匹配拒绝；禁 createEmptySessionFile 与 getDefaultSessionDir*；moveTo 显式目标桶，forkFrom 预读源头、只读复制到新 ID，守卫附属目录。JSONL 及其附属写入仅由 Worker 执行。

### D1.1 兼容性矩阵与允许写入面

| 对象 | 放行 | 阻断（动态加载前，保持原文件和目录名） |
|---|---|---|
| last-changelog-version | 不存在或明确不高于 19.6.0，仅作过新信号，不充当模式版本 | 损坏、过新、不可读 |
| 全局和项目 .omp 下 config.yml/config.yaml、settings.json；全局 models.yml/models.yaml/models.json 等模型来源 | 不存在或能按对应语法解析的已知映射结构；无版本字段本身不是错误 | 根非映射、未知版本/格式、无法读取、目录重定向或不确定的旧迁移来源；不得触发 .broken 重命名或迁移 |
| agent.db | 库不存在或只读 integrity_check 通过、schema_version=8 且 auth_schema_version(id=1)=9 | 任一表缺失、推断版本、较旧、过新、损坏均拒绝，不能交给 SDK 自动恢复、迁移或回填 |
| history.db、models.db | 不存在，或只读完整性通过且历史 user_version 不高于 1、模型 model_cache 行版本不高于 15，表结构可识别 | 未知、过新或损坏，不得改名重建 |

仅正常通过后允许上游共用配置存储、认证/模型与历史缓存、版本标记、原生终端面包屑、custom-session-files 指针与 blobs 媒体。open/forkFrom 传 suppressBreadcrumb；create 无该参数，绝不补丁。按步骤 1b 报告 §三 P5.4，custom-session-files 是媒体 GC 保护而非外部 sessions；session-manager.ts:1433 固定 getBlobsDir()。不得删除注册表或重定向共享原生媒体；工作台自己的工件仅存私有目录。P5 按允许清单核对共享目录变化，外部 sessions 不允许任何变化，需告知用户外部 omp mv 可发现注册项。预检失败时不允许上述共享写入。

## D2 租约、进程与账本

- 可信宿主提供私有数据目录、工作区及新建/恢复参数；HTTP 不能任意指定执行路径。Node 24 持有独立于 OMP 的本机 SQLite 独占事务锁（独立锁文件，非业务 WAL 库），同数据目录只允许一个调度主实例，另按会话互斥。拿锁后查询持久化写者 PID：只以子进程 exit 或系统明确不存在为退出证明；存活、权限不明、PID 复用、锁打开/释放失败均隔离。新子进程在持久化 PID、递增 epoch、随机实例 ID 后方可从私有管道收到启动授权，之前不得接触会话。启动失败也走退出确认。父管道 EOF、心跳超时先围栏再终止；冻结旧进程不会被误认为退出。禁止按旧 PID 杀未知进程。
- 私有管道用有界换行 JSON，启动参数只经可信宿主传入；后续 M0 Frame 校验方向、完整身份和 SequenceTracker。状态上行不能替代 OS 退出确认。超时、帧不合法或失联停止派发，先裁决账本再清理，旧连接仅容原操作迟到回执作证据。四态由控制面维护，draining → cold 要求 exitConfirmed 和 lockReleased。流式、队列、人工阻塞、暂停、重试及未决操作等钉住；关闭先 flush/dispose，超时仅终止本方子进程并等实际退出。
- omp-bot.sqlite 使用 WAL + Drizzle、事务及唯一键：会话索引（ID、路径、来源/导入边界、确认时间、模型、epoch、写者 PID）、请求去重（clientRequestId 唯一）、操作（operationId 主键、请求、会话、epoch、种类、目标、状态、原因）、迟到终态证据、唤醒索引、逐次投递（会话、定时 ID、deliveryEpoch 联合唯一，关联操作）、轮次差异（会话、轮次、路径）、游标水位。状态仅 dispatched/completed/failed/cancelled/outcome_unknown；不建 payload_json，不双写会话正文。启动独占后先裁决遗留 dispatched 再恢复调度。投递和操作意图同事务，回执按身份条件更新，未知只存证据，人工采纳需再次核对。只读历史和差异查询不走进程池。
- HTTP 仅监听 127.0.0.1 随机端口，Host 含端口严格匹配，Origin 精确白名单，Authorization Bearer 比较；拒绝重复头、认证前不读正文、限制正文 64 KiB。POST /commands、GET /snapshot、GET /events（SSE，按会话与游标恢复）。使用 M0 入口校验，去重和待答消费在同一同步临界区内完成，Worker 二次核验。会话内有界重放缓存与持久单调游标，过期/重启显式要求快照和历史重同步，不静默跳过；慢客户端断线重连。响应不泄露配置、令牌或私有路径。

### D2.1 与 M0 的协议增量

- 在 contracts 独立定义 ManagedDown/ManagedUp（包容原帧，不扩宽 UiCommand/SessionCommand）。所有帧仍使用 M0 头和预算。下行 initialize（seq=0，可信路径/身份）、schedule_mutation（add_schedule、cancel_schedule、clear_delivered，均附 OperationIdentity，hasSideEffect=true）；上行 ready（会话文件/模型）、startup_failed（只读错误码）、schedules_changed（仅失效通知，绝不传全量正文）。增删与清理也须先落操作意图，再发命令，flush 后发变更通知及原 operation_outcome；UI 只认 M0 白名单，所有新增下行类型和 deliver 均不可从 UI 调用。
- 租约历史表以 (sessionId,epoch) 唯一、实例 ID 唯一，保留方向水位（初始未发送）、PID 及断连标记。发帧前、接收校验后持久更新；重启先使旧租约失效，不续传。逻辑失联先裁决，关闭业务路径，仍在排空的原私有管道按失联时序号水位单独检查后续连续帧；仅原实例、纪元和操作完全匹配的 operation_outcome 可作为证据写入，不经失效租约重执行业务。物理关闭后不再接收。
- 同样认证的 GET /receipt?sessionId=…&operationId=… 只返回该未知操作的可信 OperationOutcomePayload，禁止客户端提供终态；确认、校验唯一不可替换证据与未知状态、去重和条件更新同一事务。GET /snapshot?sessionId=… 使用同一同步取样水位的 NDJSON 多页，每页为完整可校验 UiReconnectSnapshot，两个数组按最终信封字节切分，不拆单项，空态也有一页；所有页正常结束才提交，否则丢弃重取。上游单项预留信封空间，超大提示走 ui_prompt 引用。随后 GET /events?sessionId=…&cursor=… 仅接续该水位之后，过期重取。

## D3 单调度源和资源治理

- 上游 session/scheduled-prompts.ts:77–223 的 customType=scheduled_prompts、data={nextId,prompts:[{id,text,dueAt,createdAt}]} 是全量快照，最后一条跨分支胜出；agent-session.ts:2843–2856 的 ensureOnDisk 是异步。Worker 仅调用 add(text,dueAt)/cancel(id)，不 start；显式 ensureOnDisk/flush 后通知，控制面只读重建，重启补扫以覆盖落盘后通知前崩溃。仅可信控制面操作可修改定时；导入/分叉记录继承 ID 边界，持久确认后才纳入，无来源证据不自动激活。
- 唤醒按 dueAt、id 逐条处理，冷启动和热会话使用一条路径；忙则等待，获槽后再核对最新定义、身份、到期时间和投递历史。每个原生一次性 ID 只允许一次自动派发，不因重扫或重启增加 epoch。先提交独立意图，再发 deliver_scheduled_prompt；Worker 核对原生定义并以普通 prompt 执行，不把入队当作成功。控制面收到成功并落账后才请求 Worker 原生 cancel 清理；清理前崩溃由成功记录阻止重发并补清理。失败/未知保留定义和账本，禁止自动再发；同刻第三条没有意图仍可投递。
- 默认并发 3，启动中和未确认退出均占槽。以系统可用物理量和 Windows CommitLimit−CommittedBytes 独立准入，给新进程预留至少 512 MiB 物理和 1,280 MiB 提交量；监测失败阻止新增。资源不足退安全空闲并返回可重试繁忙，定时仍留待后续唤醒。安全空闲以最近活动排序，超额立即回收，唯一热槽 TTL 30 秒；仅等待未来定时可立即退。预打包和源码各测普通/--smol，记录空闲 GC 前后私有工作集和提交，功能完整优先，再以提交量、私有工作集选型。

### D3.1 故障窗口

- 定义变更和到期复核/意图提交按会话互斥，取消先提交则不派发，投递先占有则不得宣称取消已生效。所有写者退出确认后先重扫 JSONL 再允许唤醒（含 Worker 单独在 flush 与通知间被杀）；重启发现遗留 PID 时暂停该会话，持续复查至明确退出再补扫，不能只读启动时的旧快照。首次 ready 前崩溃按受控 ID 在 GUI 根查找唯一合法头，不以同 ID 另建；多匹配/坏尾停止调度。
- 上游 agent-session.ts:10403–10414、10842–10854、10957–10970：普通返回 true 并不证明送达。定时使用 throwOnDrop:true，确认 onPromptAdmitted、对应回合正常终态和会话 flush 后才回 completed。抢占、拒绝、失败、仅入队均不得清理定义；无法确认是否执行时中止管道走未知裁决。成功标记后即使清理命令失联也不重投正文；重新读取最新快照核对该 ID 仍在时才能执行幂等清理。

## D4 工件与投影

在 Worker 内先提取工具两通道，按最终预算外置至会话私有目录，工件名不接受任意路径，计算 SHA-256、字节长度和安全预览。工具 4 KiB 限制覆盖 40,037 B 残留，常规超限使用相应通道引用；预览按完整信封二分裁剪，租约和 UI 信封分别验证。事件增量不附完整 partial。接收侧校验引用所属会话、通道、大小和摘要。不可外置的非法元数据拒绝，禁止原始大帧进入管道。
