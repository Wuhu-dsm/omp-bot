# 5.0 开发接口与数据约束

本页约定单用户、单配置域、单工作区的本机验证接口。对应[请求校验](../../../runtime/v5/protocol.ts)、[任务库](../../../runtime/v5/server/ledger.ts)与[验收规格](../../manual-acceptance/m50.md)。产品应在 IPC 内继续使用产品会话号。SDK 文件名、授权、内部回调、模型调用和工作区文件系统都留在服务一侧。验证版只连无认证的本地回环模型。

[架构边界](architecture.md) · [实施任务](backlog.md) · [存储分工](ownership.md)

本页描述当前验证版。新增的分页、查询原意图与清除失败输入均需协商 `desktop`。[T24 模型选择与能力](model-runtime.md#从选择到实际请求)已接入。按握手结果使用 `providers`、`models` 与 `modelCenter`。从 `models.list` 读取可用模型及档位，通过 `models.choose` 提交会话选择。不能只凭显示名或 `vision` 标记推断可切换范围。

## v1 接口清单

[公开协议](../../../runtime/v5/protocol.ts)按方法校验响应、推送与错误。[互操作样例](../../../runtime/v5/tests/desktop.json)由 TypeScript 和 Swift 共用。执行消息单独定义在 [execution.ts](../../../runtime/v5/execution.ts)。连接成功后逐行传输 UTF-8 JSON 对象，协议字段为 `jsonrpc`、`id`、`method`、`params`。每帧含换行最多 512 KiB。即使没有入参也传空对象。首帧是 `hello`。每个连接内给尚未结束的请求分配不同的序号，不假设响应按发出顺序返回。下表的“任务摘要”包含 `id`、`conversation`、`state`、`reason` 与 `seq`。

| 客户端请求 | 结果要点 | 写入与重试规则 |
| --- | --- | --- |
| `hello` | 协议版本与 Server 代次 `epoch` | 只在新连接发起。握手失败断开。发送可选 `capabilities: ["desktop"]` 后只启用服务明确返回的能力。旧握手仍只返回版本和代次。 |
| `commands.list` | `commands` 仅含规范名、别名、参数能力、SDK 预设子命令及其参数标记、来源类别和禁用原因，不含参数、原文或路径 | 需 `desktop` 和 `models`，从设置只读快照发现，不打开运行会话。纯聊返回空项目目录，既有本地动作由桌面保留。 |
| `sessions.list` | 最近 32 个会话的最新任务号、会话号、状态和顺序号 | 只读首屏。最新待发项在派发前撤回时，可带 `summaryState` 供侧栏显示该会话此前最近一项未撤回任务的状态。 |
| `sessions.edit` | `conversation` 及 `access` 为 `edit`、`observe` 或 `locked` | 桌面端选中会话。每个连接只持有一项编辑权。传空释放，传 `takeover: true` 显式接管。锁定时不能接管。 |
| `sessions.page` | `items`、`next` 和首屏最大任务序号 `revision` | 可选 `limit` 和 `cursor`。按首屏上界选择每个会话的最新任务降序排列。任务状态和侧栏状态可更新。新增提交刷新后可见。 |
| `sessions.snapshot` | `items`、`version` | 无绑定时返回空页和空版本。原文件不可读时返回错误。项目侧问的最新完成记录可带 `side`，含来源回答 ID、是否已继承父链、可转交模式与 SDK 核定的建议文本。 |
| `sessions.history` | 活动或预览路径上的一页记录、下一页游标与版本 | 只读。失效后从首页重取。 |
| `sessions.search` | 字面命中、下一页游标与版本 | 只读。同一查询和范围才可续页。 |
| `sessions.branches` | 可见分支末端、当前标记和可选性 | 只读。预览不改变执行路径。 |
| `sessions.detail` | 公开条目的 JSON 字节块、总长与摘要 | 只读。版本变化丢弃未完成的块。 |
| `attachments.put` | 返回已收字节数 `next` | 仅持编辑权的桌面连接，断线、换会话或撤权即清。暂存不建任务。 |
| `settings.list` | 逐键提供 SDK 默认值、来源层级、消费方、未启用原因和重载时机，另有模型预设、角色来源与侧问路由 | 需 `desktop`、`models`。不返回用户配置原值、路径或密钥，不执行模型。 |
| `settings.view` | 可选 `tab`、`query`，续页带回 `revision` 和 `offset`。预览另带当前连接的 `preview` 确认号和原 `revision`，各页回显该号。返回当前结果总数 `total`、十个页签、各行所属页与组、条件、来源、可公开的标量、实际消费者、重载时机与写入范围。内部项单列 `internal` | 需 `desktop`、`preferences`。区分声明初值、配置层与实际生效值。不得返回密钥、私有路径、任意字符串或 SDK 对象。 |
| `settings.shortcuts` | 六项原生动作的录制按键，可只传改动。返回 SDK 规范化的键号、原生事件字段、各项默认按键、只读快选和反向轮换按键，不接收任意动作或路径 | 需 `desktop`、`preferences`。只读，不改 SDK 终端快捷键。录制、冲突、恢复和持久化限本机偏好。 |
| `settings.stage` | 发回 `revision` 和一至 64 条 `edits`。每条指定 `key` 及标量 `value` 或 `reset: true`。收紧工具权限另带 `tool`。同一目标不得重复。原序返回整批变更、一次性确认号和到期时刻 | 同上。写入只能针对候选中可编辑的可见项。重置只能移除原先已存且可见的覆盖。新批次替换旧预览。策略、专用、文件和只读项禁用通用改写。工具只可限制已授权范围。 |
| `settings.finish` | `token`、`confirm`。返回是否应用和当前版本。取消无写入 | 同上。核对原连接、编辑权、配置域、授权和版本。整批确认后才原子发布单个 SDK 偏好文件。账号、命名密钥和原生偏好独立确认。过期、重启或重放不沿用旧许可。 |
| `providers.list` | 可选 `conversation` | 协商 `desktop` 和 `providers` 后返回获准供应商、HTTPS 源、认证方式、账号别名、有效期、可用状态和会话选择。`unavailable` 表示已授权身份仍有效，但无法满足当前 SDK 账号策略。不返回内部凭据编号、密钥、电子邮件、路径和令牌。 |
| `providers.custom` | 空参数。返回 SDK 协议候选、私有配置版本、编辑权、供应商地址、模型及密钥保存状态 | 需 `desktop` 与 `providers`，使用普通个人入口。只读取本域 SDK 配置。 |
| `providers.configureCustom` | `conversation`、`revision` 和新增、编辑或删除操作。新增或编辑填写供应商参数和模型。密钥可省略以保留，填值以替换，或用 `null` 关闭密钥认证 | 当前编辑窗口提交，服务校验版本后发布 SDK 配置。返回刷新目录，密钥值只用于写入和获准模型请求。 |
| `providers.methods` | 空参数。返回 `revision` 和 SDK 分组的登录目录，含方法标识、名称、实际供应商、SDK 内置标识 `mark`（`icon` 为 `provider:` 命名空间内的图标键，`text` 为一至两位缩写）、种类、可用性和账号状态 | 需 `desktop` 与 `providers`。空配置也能浏览。仅 `signedOut` 的获准账号可登录，`signedIn` 可本地移除，`expired` 不可使用。个人启动协商 `deviceAuthorization` 和 `providerInput`，按照 SDK 声明标记 `browser: true` 或 `interactive: true`。 |
| `providers.login` | `conversation`、`method`、`account`、`revision` 和 `confirm: true`。项目回环返回 `signedIn`；个人启动返回 `authorizing` 与 `attempt` | 另需当前编辑权、明确授权的方法和作用域。仅在 SDK 登录、重载确认和模型可用后发布账号状态。 |
| `providers.deviceStatus` | `attempt`。返回等待、浏览器授权提示、SDK 输入提示、已登录、失败或已取消 | 仅发起者且协商 `deviceAuthorization`。HTTPS 授权地址和单次设备提示仅保留到请求终态，供原生界面交给默认浏览器。令牌、供应商账号标识和路径不进入协议。 |
| `providers.answer` | `attempt`、输入提示 `prompt` 和 `value`。返回 `accepted`，由 SDK 继续验证输入。 | 需 `providerInput`。仅原窗口可以一次性回答当前尝试的提示。输入走本机 IPC 和授权 Worker，不写会话、日志或产品数据库。 |
| `providers.logout` | 同登录，另需 `scope`。仅本地移除使用 `local`，另请求远端撤销使用 `remote` | 核对原账号、供应商和版本。本地退出返回 `signedOut` 与 `remote: notRequested`。当前无远端授权，`remote` 被拒，不能替换为本地退出。 |
| `providers.cancel` | `conversation` 和 `account`。个人 OAuth 验收域可附本次 `attempt`。返回 `cancelled` | 只取消当前连接匹配的登录。断线、切换编辑或授权变化都不能激活未完成的身份。 |
| `providers.choose` | `conversation`、`provider`、可选 `account` 与 `model` | 另需会话编辑权。固定同供应商获准身份，省略账号回到 SDK 自动分配。失权后禁止以其他账号代发。单独改模型须协商 `models`。 |
| `secrets.list` | 仅限隔离项目显式协商 `desktop`、`namedSecrets` 的当前编辑会话，传 `conversation`。返回操作员允许的别名和可用操作、版本 | 与供应商凭据及保护粘贴授权分离。仅读取已批准的合成来源，不返回任何密钥或私有路径。 |
| `secrets.stage` | `conversation`、`revision`、`title`、`action`。操作限 `add`、`remove` 和 `delegate`。返回原意图、一次性确认号和到期时刻 | 同上。管理许可不得代替委托许可。委托另需 `editor` 与本域的保护输入授权。 |
| `secrets.finish` | `token`、`confirm`。返回是否应用和版本。确认委托后另给当前会话的保护句柄 | 原连接、编辑权、作用域、凭据版本和原许可均需有效。取消和重放无写入，不在普通请求中传原值。 |
| `models.browse` | 可选 `conversation`、`provider`、`role`、`kind`、`query`、`preset` 和 `selector` | 另协商 `models` 和 `modelCenter`。只读查询 SDK 角色、模型目录、筛选、速度和价格图表。欢迎页 `writable` 需通过对应数据域的写入策略，允许起草但不获得会话租约。提交前再次检查目标会话写权、策略与修订。`selector` 将选模命令的参数交由 SDK 解析，`match` 仅返回获准候选的标识与可用档位，丢弃诊断原文。传预设名时可取该预设的角色、档位和是否可用。当前预设与尚未保存的编辑分别标为 `active` 和 `modified`。图像生成类型与图片输入能力分开，没有数据的数值省略。档位沿用 SDK 的思考条，跨模型预览只返回需调整的 `clamped` 映射，值限于当前行支持的档位。 |
| `models.configure` | `conversation`、`revision`、`change`、`confirm`，可选 `scope` | 需模型中心、编辑权与可写的项目偏好。确认前复核会话与配置版本。角色分配和预设启用或退出默认作用于会话。显式 `desktop` 才修改桌面默认项。轮换表、备用策略、有序备用链和保存或删除预设只接收桌面域，同名覆盖还要求 `overwrite=true` 且为桌面自建。未交付的会话编辑随首个成功投递清理，在当前 SDK 分支恢复。 |
| `models.cycle` | `conversation`、`direction` | 需模型中心与编辑权。SDK 按获准角色前后轮换，返回新的会话选择。活动角色变更保留原预设与其他角色分配。无可选项时不改原值。 |
| `models.list` | 可选 `conversation` | 协商 `models` 后只读注册表中的供应商、模型 ID、显示名、窗口、推理档位与选择。项目模型项含 SDK 提及选择串 `selector`。可选 `vision` 和 `tools` 分别表示图像输入与原生工具调用能力，缺省为未知。工具调用另受项目授权与审批限制。显示名只用于呈现和搜索。 |
| `models.choose` | `conversation`、`model` 和可选 `effort`、`role`、`fromEffort` | 需 `desktop`、`models` 和当前会话编辑权，保存经验证的选择。项目内显式模型 ID 和本轮档位也需要协商 `models`。纯对话原有 v1 约束仍只允许当前配置。 可选 `role` 需协商 `modelCenter`，仅可选 SDK 此时已明确绑定的轮换成员，模型及指定档位不一致则拒绝，不覆盖预设。只调整强度时同时携带 `fromEffort` 和目标 `effort`，校验当前模型、原档位与 SDK 支持的档位，保留会话角色、预设与固定账号。首发前点选角色再调档，按该角色的 SDK 快选结果校验原值。 |
| `models.reset` | `conversation` | 权限同上。清除会话覆盖，重新取项目或隔离配置的有效选择。 |
| `asides.routing` | `automatic` 与允许的侧问文件命令名 `files` | 仅桌面连接。读取路由不创建侧问，不调用模型。 |
| `attachments.read` | 记录内指定附件的字节块、媒体类型与摘要 | 只读。按同一记录和偏移续取，拒绝任意文件路径。 |
| `sessions.checkout` | 任务摘要与 `duplicate` | 调度写操作。要求目标和版本，丢失应答原样重发。显式摘要 `summarize: true` 要求项目会话和 `sessionActions`。 |
| `sessions.manage` | 任务摘要与 `duplicate` | 要求 `desktop`、`sessionActions`、项目会话编辑权、`version` 和 `request`。`operation` 取 `fresh`、`clear`、`reload`、`shake`、`compact`、`handoff` 或 `extended-context`，`argument` 为操作参数。按会话串行执行，失联后先查任务。 |
| `runs.submit` | 任务摘要与 `duplicate` | 持久受理。同意图重发使用原 `request`。需 `modelCenter` 的可选 `taskModel` 限项目授权目录，随主轮或后续排队轮锁定，拒绝插话改写。只给 SDK 运行时任务覆盖，不写入配置、不授予委派。一次性 `model` 和 `effort` 经授权目录验证后随受理结果固化，排队后再验实际目标和图像能力。未授权目标返回 `not_configured`，不得切换凭据域。忙态单问号侧问可附 `working: true`，须有未提升的话题绑定。 |
| `queue.list` | `items` 与可选的当前执行摘要 `active` | 需 `desktop`、`queue` 和会话编辑权。待发项包括 `id`、`text`、`images` 数量和 `mode`。 |
| `queue.add` | 最新待发清单 | 与 `runs.submit` 同一请求和图片规则，另需 `mode` 为 `steer` 或 `followUp`。断线先以原 `request` 调用 `runs.lookup`。 |
| `queue.edit` | 最新待发清单 | 传 `conversation`、稳定 `id`、独立的 `request` 与 `text`，可选 `keepImages` 按原顺序列出要保留的零起始原图索引，省略保留全部，空数组移除原图。先保留再追加 `images` 的摘要数组，`chips` 对应结果图序。同一次编辑幂等，不可改已进入执行的项。 |
| `queue.remove` | 最新待发清单 | 传 `conversation` 与 `id`，只撤回未投递项并清除原始图文。 |
| `queue.advance` | 最新待发清单 | 传 `conversation` 与 `id`，仅将目标转为本轮插话，不并行启动主请求。 |
| `runs.retry` | 新任务摘要与 `duplicate` | 传 `conversation`、`id` 和新 `request`，切过分支时还需 `version`。只重试明确失败且原文仍可取的最近提问，已有新轮次或已受理重试时拒绝新请求。未知结果必须先核对。 |
| `runs.list` | 按顺序号倒序的任务摘要数组 | 只读。使用 `before` 加载旧任务，重连后另刷新新项。 |
| `runs.lookup` | 按 `request` 查任务摘要，未受理返回空 | 回执丢失先查询，不凭相同文本重发。 |
| `runs.forget` | 对已失败的 `id` 返回 `cleared` | 仅主动清除该项投递原文，重复清除返回假。 |
| `runs.get` | 单个任务摘要 | 只读。以任务号核对，不按正文猜测。 |
| `runs.cancel` | 受理取消时的任务摘要 | 已停止的任务不重复派发。后续用任务查询确认。 |
| `mcp.catalog` | `conversation` | 需 `desktop`、`tools` 及当前编辑权。返回状态和驻留会话的授权目录，不启动 Runner 或任务。 |
| `mcp.prompt` | `conversation`、`server`、`generation`、`prompt`、`tokens` | 同上，限空闲且代次匹配的受权服务。仅返回文本预览。不写历史，采用另走 `runs.submit`。 |
| `mcp.reconnect` | `conversation`、`server`、`generation` | 需同一编辑权与空闲授权会话。重启指定服务并同步资源、提示、指令和工具，返回新代次目录。旧代次不得继续操作。 |
| `tools.list` | `conversation` | 需 `desktop` 与 `tools`。只读本会话当前任务的工具快照，无任务时返回空 `items`，不启动 Runner。 |
| `tools.revoke` | `conversation` | 需项目模式、`desktop`、`tools` 和编辑权。撤回当前会话许可及等待中的请求。处于准备阶段时，撤权同时约束已认领的任务和执行代次，其他会话与后续新尝试不继承。确认处置后返回 `revoked: true`。没有回执时不得推断成功。 |
| `approvals.focus` | 当前连接可应答的会话或 `null` | 只改连接路由。切走使旧应答权失效。 |
| `runs.review` | 核对证据、近期审批、重试资格和短时票据 | 不改任务。重新核对使该连接上一次的票据失效。 |
| `runs.resolve` | 任务号、决定号、动作和 `duplicate` | 决定与状态迁移同一事务。丢失应答只重发原决定。 |
| `service.stop` | `stopping` 与在途的 `active` | 停止新受理，保留排队和在途任务。仅桌面连接。 |
| `asides.list` | 可选游标 `before` | 桌面端按最新话题分页，返回绑定的主会话、标题、便笺、分支状态与隔离配置的 `steeringTarget` 是否为 aside。 |
| `asides.save` | `id`、`conversation`、`title`、`note`、`branch` | 限主会话编辑方，已绑定的话题不能改归属。分支沿用独立 SDK 会话。便笺仅留在产品库，确认转交走以侧问回复任务 ID 去重的 `runs.submit`。 |
| `editor.protect` | `conversation`、`title`、`value` | 仅隔离项目且操作方显式允许 `protectedInput`，仅限当前桌面编辑方。只在本机受限连接处理，返回显示名 `title` 和随机句柄 `grant`。空名为临时引用。命名后同值可再用，同名异值拒绝。未获授权不得降级粘贴原文。 |
| `editor.protected` | 可选 `conversation` | 无会话只检查是否允许保护，返回 `enabled` 与空列表。指定会话时限当前编辑方，`items` 只列当前授权代次具名引用的 `title`、`grant`。 |
| `editor.complete` | `scope` 为 file、git 或 chat，`query` | 文件返回工作区相对名字，Git 返回 SDK 本地引用 URI，拒绝路径越界和隐藏文件，不读正文。chat 按选中产品会话 ID 查该域现有绑定，仅返回 `session://<sdk id>` 或空数组，不读会话正文、不启动 Runner。 |
| `editor.mentions` | `token` 为光标前的 @ 片段，`scope` 为可选分类锁，`conversation` 可选且仅编辑方在已协商工具时读取在用集成的目录代次，`sessions` 仅含可见会话 ID 和安全标题，`aliases` 仅为别名，`protectAlias` 传安全名称或为空以申请匿名别名 | 返回 SDK 当前分类、非空查询词 `typed` 和至多 60 项的类型、标题、说明、可用的 SDK 模型指标、原文、补全结果和目录标记。保护提交另返回请求名称及 SDK 规范 ID，原文不进入补全接口。服务端核对会话绑定，执行前复核所选目标。只读、无模型调用。 |
| `editor.predict` | `before`、`prefix` | 本地原生词预测。无匹配返回空对象。 |
| `editor.sentence` | `conversation`、`turn` 和 `allowCharge: true` | 仅在用户显式启用后对最新已完成轮次请求一次 OMP 临时预测。要求编辑权与驻留会话，不写主历史。当前仅支持隔离回环，Kimi 的凭据域禁用模型侧流。 |
| `editor.feedback` | `ticket`、`accepted` | 只承认本连接最近一个预测的票据一次。切换会话、编辑授权或失去焦点即失效，迟到的预测不顶替新票。本机词预测反馈持久化，整句只确认本次采纳或拒绝。 |
| `usage.dashboard` | `refresh` 布尔值，桌面协商 `usageDashboard` 后仅显式打开或刷新。另协商 `usageDetails` 才可传 `details: true` | 按绑定日志读 53 周活动，缺报记 `partial`。仅获准的供应商只读端点可查询。普通打开最久缓存 60 秒，跨配额周期、凭据变化或刷新时重读。无能力为 `unsupported`，失权或失败为 `unavailable`。明细见[用量与账号](#用量与账号)。 顾问请求按实收模型进入总量，`details.advisors` 单列子集，不能二次合计。 |
| `service.info` | 配置、模型名、可选 `vision: true` 和 `project: true`、工作区、执行进程驻留、停止状态与在途数量 | 仅桌面连接。无模型时可浏览。日常个人启动与项目启动都公开 SDK 会话能力，工具调用需确认。有获准候选时可以改选。默认角色不可用则省略模型名，在用户明确选择前禁止发送。配置就绪只反映本地文件属性，远程可用性须以真实答复核对。 |
| `service.status` | 进程、代次、驻留数和读写计数 | 仅测试构造的验证连接可用。 |
| `runner.release` | `requested` | 仅测试构造的验证连接可用。有工作时报 `busy`。不能拿它模拟关窗或终止任务。 |

队列写入与明确重试要求 `desktop`、`queue` 和当前会话编辑权。待发清单最多 32 项，序列化后不超过 420 KiB。普通续发保留编辑权直到获得该会话的执行租约，独立执行进程用 OMP `followUp` 和仅消费待发消息的续跑完成。队列变化收到 `run.changed` 后重新查询，不能按文本推测状态。

项目回环仅在操作员开启重试且能确认模型限流时允许自动恢复。开启备用模型后，SDK 按精确模型、供应商或角色解析授权链，每次继续均须上次收到明确限流。备用目标须同一服务商并逐项获得操作员授权，不得借用需要独立预留的额度。任务的 `model` 保留受理选择，`reason=model_fallback` 表明本轮换模，快照 `usage.model` 给出实际模型。下一轮回到原选择。SDK 因上下文超限压缩后续答成功时标为 `context_recovered`。这两种完成原因与实际用量同存于 SDK 完成回执。失联后仅从该尝试的完整证据恢复，旧回执无原因时保留缺省。最终明确拒绝的任务为 `failed`，原因为 `provider_rejected`。流式失联及工具执行后失联为 `uncertain`，必须先人工核对。

插话与提前发送分三步确认。

1. `queue.add` 或 `queue.advance` 返回时，Server 已受理。插话绑定原任务的执行代次后不能再编辑。
2. Runner 调用当前执行代次的 SDK `steer` 入队后，Server 向订阅者推送该项的 `run.changed`，其中 `state=queued`、`reason=steer_queued`。这条实时通知只证明 SDK 已入队。断线后查原任务，不能因错过通知而重发。
3. 原轮确实接续并写入 SDK 历史后，两项共享同一份完成收据。授权钩子在入队前消费的插话不发 `steer_queued`。原轮明确完成时，按执行代次和被消费任务 ID 标记 `cancelled`，不共享收据、不再投递。投递前已确定技能或文件不可用时，该插话独立记 `failed` 和 `input_unavailable`，沿用失败原文的保留与手动处理规则。只有原代次明确未接收且没有上述本地结果时才能解除绑定并串行续发。失去执行进程且无法确认时冻结，不自动重放。

桌面连接可协商 `serviceStop`。受理显式停止时，Server 向已协商的窗口推送 `service.stopping`，字段同 `service.info`，其中 `stopping` 为真。受理只表示不再接收新任务。窗口保留连接直至在途任务和审批收尾，断线后等待手动重连。普通断线仍自动恢复。

已确认的会话版本不因空闲回收而改变。窗口可继续按原版本读取历史并追问。外部改写和新一轮提交仍会使旧版本失效。客户端保留最后确认的内容，读取失败时禁发，不能自动重发。

Server 推送 `tool.changed`、`sessions.access`、`run.changed`、`message.delta`、`approval.closed`、`approval.rejected`。另有反向请求 `approval.request`。客户端收到带 `method` 的帧时先按方向分派，不能把反向请求的 `id` 当作普通响应。普通客户端没有诊断或执行进程控制权限。

本地 MCP 授权由项目外私有 `project.json` 的 `mcp.servers` 决定。服务仅限固定的 `alpha` 和 `beta`。项目的工具允许列表和拒绝策略进一步收窄可见范围。`mcp.catalog` 的 `state` 为 `inactive`、`disabled`、`loading`、`ready` 或 `revoked`。`servers` 逐项返回 `name`、`status`、`tools`、`resources`、`prompts` 及可用的 `instructions`。仅有授权管理器时附 `generation`。服务处于发现中时只公布已注册的条目。`tools.revoke` 同时取消待审批调用、断开服务并废止目录代次。目录和预览均不授予模型调用许可。模型实际调用工具和读取资源须另行逐次审批。

项目工具按 `tools` 能力协商。`tool.changed` 的 `id`、`conversation`、`toolCallId`、`tool`、`seq`、`state`、`summary` 分别标识任务、会话、原 SDK 调用、公开类型、递增序号、状态和短摘要。状态为 `arguments`、`running`、`progress`、`completed`、`failed` 或 `blocked`。进度中不传参数正文、原始输出、路径、私密思考或授权令牌。工具结束不代表任务结束。重连先取 `tools.list`，按任务和调用号合并，较新的序号优先。`items` 保留最多 64 个调用各自的最后状态。可选的 `paused`、`pauses`、`retrying` 表示暂歇、累计暂歇次数和重试状态。可选的 `inventory` 分列 `registered`、`enabled`、`active`、`mounted`，不能把注册数当作模型实际可用性。已结束任务改读正式历史和附件。若 SDK 返回诊断服务不可用，历史的 `tool.unavailable: true` 单独标示，保留原结果的错误位。

历史记录按内容分为 `MarkdownText`、`Thinking`、`FileRead`、`FileEdit`、`ShellExec`、`WebAndSearch`、`AgentAndPlan`、`MemoryAndMeta`。任务消息里只有供应商明确标记 `summary: true` 的公开思考摘要可进入 `thinking`。原始推理、加密块和签名不进入展示协议。

### 用量与账号

`details.timeZone` 是热力图的本地时区。个人授权域的 `quota` 只含供应商、查询时刻、SDK 原单位和已报告的数值、周期、重置时刻及可选重置权益。时间戳和时长以毫秒计。缺报省略该值，未知单位保留 `unknown`。打开与刷新都不兑换权益。当前无重置端点授权。

项目域的 `policy` 只展示操作员配置对有效合成账号的 SDK 匹配结果，不上传私有选择器。保留授权顺序，优先级不代表本轮实际选择。`attribution` 仅统计完成证据可核对且仍获准的账号和模型，按最终助手消息计数。未归属的请求仍保留在总体热力图，不能把会话累计计数再加一遍。`budgets` 按模型显示主轮限额与账本剩余额度，单位为 `turns`。剩余为零时 `paused` 为真。服务商限流与项目限额分别检查。跨域读取、未协商明细和请求夹带兑换动作均不得触发额度查询。

### 失败时的客户端动作

| 收到的结果 | 处理方式 |
| --- | --- |
| 连接断开或未收到回执 | 重连查询，业务操作携带原幂等键。不能把 RPC 超时解释为未受理。 |
| `request_conflict`、`version_required`、`stale_version` | 核对意图和目标，重新读取版本。不能自动换一个请求号向当前分支投递。 |
| `stale_review`、`not_uncertain`、`unsafe_retry` | 停止重放，重查任务及证据。不得自动把重试改成确认已处理。 |
| `stale_cursor`、`read_busy`、`busy` | 分别处理为重新分页、限制读取并发、等待已有写入落定。 |
| `history_unavailable`、`attachment_unavailable`、`not_found` | 区分原文件不可用、资源不可用与未找到目标。不能静默创建空会话。 |
| `invalid_branch`、`bad_offset`、`invalid_query` | 重新选择可见路径或修正参数。无效请求不自动重发。 |
| `runner_unavailable` | 执行组件缺失或连续启动失败。缺少启动配置时拒绝新受理。已排队但未派发的任务保留原文，人工重试不能覆写旧的不确定结果。 |
| `unsupported_effort`、`quota_exceeded` | 不支持该档位或额度已用尽。保留草稿，按当前目录重新选择，不自动重发。 |
| `read_only` | 编辑权变更或外部写锁。保留草稿，不自动提交或接管。 |
| `stopping`、`not_configured` | 服务停止中或没有配置模型。保留草稿，禁止自动提交。 |
| `capability_required`、`forbidden` | 未协商或无权限，禁止自动回退重试。 |
| `already_connected`、`unavailable` | 重复握手应修正连接状态。未分类错误先查原任务，再决定下一步。 |

## 从启动到恢复的客户端约定

| 顺序 | 客户端动作 | 服务给出的保证与限制 |
| --- | --- | --- |
| 建立连接 | 通过本机 IPC 发送 `hello`，协商 `version: 1`。使用独立的本机连接令牌。 | 返回协议版本与本次 Server 的 `epoch`。认证失败、非法帧、超过 64 个并发调用或写缓冲积压都可能断开连接。业务错误通过 `error.message` 给出原因。 |
| 恢复视图 | `sessions.list` 取每个会话的最新任务，另用 `runs.list` 查找旧任务和待核对项。 | 旧接口最多 32 个会话。桌面端用 `sessions.page` 遍历，游标失效重新取首屏。任务列表按 `seq` 倒序，默认 32、最多 100。下一页用上一页最小 `seq` 作为 `before`，可选 `conversation` 过滤。新任务从第一页刷新。 |
| 受理一次意图 | `runs.submit` 传 `conversation`、`request` 与 `text`。切过分支的会话还要传 `version`。 | 同一 `request` 在当前配置域内唯一。重发相同意图返回原任务与 `duplicate: true`，改变会话或输入报 `request_conflict`。图文可选传按顺序排列的 SHA-256 数组 `images`。重传图片先重新暂存，名称和路径均不上传。 |
| 订阅与核对 | 监听 `run.changed` 和 `message.delta`。使用 `runs.get` 查询 `id`，配合重新读取 SDK 快照。 | 已连接的受信客户端都能收到推送。较新的待发撤回记录仍用于排序时，`sessionSummary` 可提供该侧栏行的任务号与实际显示状态。待核对与当前执行优先，同一主轮采纳的插话按其原主尝试归属排序。后续独立派发的续发使用自己的状态。没有持久化事件流。消息增量序号只在单次尝试内递增，重试会从头计数。遇断线、缺号、重试或终态时丢弃未确认片段，按任务状态和快照重建。 |
| 取消 | `runs.cancel` 传任务 `id`。查询到终态后再结束等待。 | 排队可直接取消，准备、执行或审批时先转 `cancelling`。若完成证据已经产生，最终仍可能是 `completed`。取消不回滚外部操作，不能解除 `uncertain`。 |

本机连接令牌只用于区分连接权限。不要把任何模型授权、原始工具参数或文件路径当作连接令牌。验证版的同一配置域只有一个信任等级。将来接入多个工作区或账号时，推送、查询、决定和幂等键都需要按主体与工作区分隔。

### 任务状态和可执行动作

| `state` | 客户端可据此判断什么 |
| --- | --- |
| `queued` | SQLite 已受理。若已知任务号，断线后优先查该号。回执丢失但保存了原请求时，可以原样重发。若提交号也已丢失，先核对列表，不能只凭同一句文本自动补发。 |
| `preparing` | 允许 Runner 打开会话，还没有授权调用模型。失去原进程后可重新排队。 |
| `running`、`waiting` | 已发放执行许可，实际调用可能尚未开始。`waiting` 表示原 Runner 报告了待审批的调用。 |
| `cancelling` | 取消请求已受理，不能据此认为外部工作已经停止。 |
| `completed` | SDK 完成条目已核验。以会话内容为准，增量不能代替完成条目。 |
| `failed` | 当前验证版在准备阶段失败。保留原输入供恢复策略使用。不得静默切换到新建会话。 |
| `uncertain` | 同会话后续执行暂停。进入下方人工核对流程，明确决定前不自动重放。 |
| `resolved`、`cancelled` | 前者是用户确认已处理。后者包括明确放弃与已确认的取消。两者都不等同于 SDK 成功。 |

举例，客户端用同一提交号发出消息后立即断开。若事务已提交，重发只能找回同一个任务。之后若模型正在等工具审批，Server 重启会向尚存的调用重新分配应答权。若此时 Runner 也退出，已经同意过一次也不能重跑工具。用户须先核对工具结果，再决定是否冒重复执行的风险重试。

### 审批只限原调用

1. 每个连接通过 `approvals.focus` 声明当前会话。没有可应答窗口时传 `conversation: null`。桌面连接仅在持有编辑权且声明焦点时接收审批。旧回环连接仅在没有桌面编辑者时参与分配。项目审批只投递给协商工具能力的连接。正式客户端应在握手后立即同步焦点，先核对会话归属才展示。单纯读取快照不会改变焦点或审批。
2. `approval.request` 的 RPC `id` 是该次应答令牌，`params.id` 才是任务号。另有 `conversation`、`description` 和毫秒时间戳 `expires`。项目工具另含 `toolCallId`。同一任务的多个请求保留各自的回调与调用号，队首单独计时。优先分配给焦点匹配的发起者。切走、断线或原执行实例消失时丢弃旧令牌，不能跨连接回答。
3. 以原 RPC `id` 回复 `result.decision` 为 `once` 或 `deny`。仅当请求提供 `session: true` 时可额外选择 `session`，限当前 SDK 会话中的受限命令。收到 `approval.closed` 关闭对应请求。收到 `approval.rejected` 不得自动补答。过期默认拒绝，已提交的同意只可重新投递给原进程中仍存在的同一尝试、同一回调。
4. Server 从每次重新分配起对两种批准均保护 500 ms，拒绝可立即生效。真窗仍须从实际可见时起另行保证 500 ms，切回重计。当前断言证明服务端的时钟与旧令牌失效，未测绘制完成时刻。

对应 [IPC 实现](../../../runtime/v5/channel.ts)、[路由与审批](../../../runtime/v5/server/main.ts)、[任务接管](../../../runtime/v5/server/coordinator.ts)和[故障验证](../../../runtime/v5/tests/service.journey.test.ts)。

## macOS 编辑与受控工具

窗口选中会话后，先用 `sessions.edit` 确认编辑权，成为编辑者且在前台时才发送审批焦点。切窗、断线和接管清掉旧授权。送出、切分支、取消、清除失败输入和人工核对也要在服务端校验持有者。会话文件有外部写锁时返回 `locked`，允许只读浏览。Server 只探测占用，Runner 执行前另取非阻塞排他锁，任务结束后释放。这里保护配合文件锁的写入者，未遵守锁约定的外部改写仍须按版本核对。

旧隔离回环仅开放需要逐次批准的读取和受控 `bash`。受限 SDK 会话显式注册写入工具，只接受在当前工作区向 `approval-sentinel.txt` 追加一行 `OMP_APPROVED`。适配器校验原始参数，以追加和禁止跟随符号链接模式取得普通文件描述符，拒绝多硬链接。系统 Bash 仅执行固定输出，模型文本不进入解释器。拒绝、失效和交接都不自动重试。通用终端能力留给后续工具阶段。

日常个人启动与 `--loopback --project` 都把工具注册交给锁定 SDK 默认集合，不再用六项内置工具名单或项目许可表改写首轮声明。审批、目录和执行代次仍由宿主核对。工具详情与[完整的独立反例](../../manual-acceptance/m75.md)分层验证。

## 历史、搜索和附件

- 项目引用按用户确认的原文和范围传递。模型引用以 `^` 加 SDK 的 `selector`，Git 引用为候选返回的 `git://` 串。集成引用仅选当前会话 `mcp.catalog` 已连接资源，使用 `mcp://` 加资源 URI 和 `reference.generation` 绑定原连接。发送前再核对范围、来源、授权与连接代次，不以选择代替读取审批，代次不进入 SDK 消息与模型请求。
- 项目受保护粘贴只在明确选择后传给本机服务。引用使用 `reference.kind = s` 与显示名、当前编辑期的随机 `grant`。服务只在内存保存原值，待发仅保存引用。授权代次、会话、话题父链、编辑连接与句柄须全部匹配。执行前再次校验，授权成功才在本机 Runner 的本轮 SDK 会话中显式登记临时原子。此轮不对工具开放原值，只能独立发问或轮后发送。取消或失败后失效，成功后可在同一编辑期复用。撤销、改权、断开、重启或更新授权文件时不得按同名重新绑定。模型只看到 SDK 占位符，历史只显示别名，不提供原值回读。

连接完成 `hello` 后使用逐行 JSON-RPC。单帧最多 512 KiB。通用响应按请求 ID 对应，每个调用有独立参数和结果。桌面用独立随机 ID 标识提交意图和人工决定，断线后重用原 ID，不能以提示正文代替。下列接口均不写产品库、不改 SDK 文件、不建立执行租约、不创建 Runner。查询有并发上限，调用端遇到 `read_busy` 时应退让，取消已不需要的连续翻页。

| 方法 | 请求中用于定位的字段 | 行为 |
| --- | --- | --- |
| `sessions.page` | `items`、`next` 和首屏最大任务序号 `revision` | 可选 `limit` 和 `cursor`。按首屏上界选择每个会话的最新任务降序排列。任务状态和侧栏状态可更新。新增提交刷新后可见。 |
| `sessions.snapshot` | `conversation` | 快速切换，只取清空边界后的最近 50 条用户和助手文本，最多 192 KiB。触及条数或字节上限且尚有前文，或清空分隔前有记录时，返回 `hasEarlier: true`。大消息及有图、工具的消息只作预览，`truncated` 提示按版本取回详情。完成记录可提供 `usage`，包含模型、会话用量与上下文估算，缺报时不推断余额。返回的 `version` 是不透明的文件版本。 |
| `sessions.history` | `conversation`，可选 `leaf`、`limit`、`cursor` | 首次返回当前路径的最后一页，页内从旧到新。后续用 `next` 作 `cursor`，把每页加到已有列表前面，直到 `next` 为 null。完整历史包括压缩前记录、摘要和清空分隔。锁定版本的 `shake-delta-v1` 只显示为 `contextReduction` 位置，不公开其内部编辑载荷。 |
| `sessions.search` | `query`，可选 `conversation`、`leaf`、`limit`、`cursor` | 未指定会话时遍历本工作区所有有 SDK 绑定的会话，按产品会话 ID、各路径从新到旧返回，同一条记录仅返回一次。仅指定单会话时可预览指定分支。每一轮请求都带原查询。 |
| `sessions.branches` | `conversation`，可选 `limit`、`cursor` | 返回可见分支末端，`active` 表示当前路径，`canSelect` 表示可用于显式切换。仅含后台元数据的尾条不另算一条分支。 |
| `sessions.detail` | `conversation`、`version`、条目 `id`，可选 `leaf`、`offset` | 完整的公开记录，UTF-8 JSON 分块。文本、工具调用号与参数、结果状态、附件序号与类型按内容块返回。 |
| `attachments.put` | `conversation`、`request`、从 0 递增的 `index` 与字节 `offset`、`total`、`sha256`、`mimeType`、Base64 `data` | PNG、JPEG、WebP、GIF，单块原始字节 ≤ 128 KiB，整次最多 16 张合计 20 MiB。120 秒无进度失效。摘要不符、重复或缺块整次拒绝，受理时图文原子写入原有待发字段，沿用同一清除策略。 |
| `attachments.read` | 与详情相同，另传当前记录内从 0 开始的附件 `index` | 只能按同一版本、同一分支上实际存在的记录读取。服务从 SDK 记录解析引用。API 不接受磁盘路径、任意哈希或 URL。 |

历史、分支与搜索的页长为 1 到 100 项，默认 50，另受约 224 KiB 的页内字节预算约束。单条超过 32 KiB 时返回带 `truncated`、字节数与 SHA-256 的摘要。完整文本和块序用详情接口获取。字节接口每次最多返回 128 KiB 原始数据，以 base64 编码。客户端应在重组时逐片核对 `offset`、`next`、总大小和相同的 SHA-256，收齐后再核对总摘要并解码。切换版本、哈希不一致或资源丢失时丢弃未完成结果。SDK 的普通工具外置日志没有原始内容哈希，读时计算的哈希只能确认交付字节的一致性。

`cursor` 只适用于创建它的操作、文件版本集合、活动路径或预览叶、搜索条件。更换查询条件或遇到 `stale_cursor`、`stale_version` 时重新从首页读取。搜索还会在每页前后核对所选会话下 SDK 编号工具日志的文件元数据。替换、删除或新增日志可能令该会话的搜索游标失效，即使它属于另一分支。历史页不依赖外置日志。游标不承担鉴权。缺少会话是 `not_found`，历史文件损坏或变化时可能返回 `history_unavailable`。跨会话检索不跳过无法读取的文件。附件缺失、损坏、链接异常或超过限制时显式返回 `attachment_unavailable`。即使删除全部展示索引，下一次读取也只用原始 SDK 文件。

### 公开正文的范围

- 对完整条目做 NFC 规范化、转换小写后按字面子串查找。中英文、标点、重复词均以一次条目命中计。查询用户和助手文本、工具名称与参数、结果正文、引用的文本日志、显示型自定义消息、命令输入与输出、已记录的文件提及、分支摘要及压缩摘要。图片和音频不做 OCR 或转写。内部思考、签名、不可见扩展消息和 SDK 自定义控制条目不参与。
- OMP 自有 FTS 按词前缀查询物理记录，只覆盖用户与助手的部分文本，缺少活动分支与结果的精确条目标识。验收分别对照同语义子集和公开历史。产品检索以选定的父链和 SDK 原文为准，避免依赖异步索引的新鲜度。暂不向产品库加入全文索引。
- `runs.submit`、`queue.add` 和 `queue.edit` 的 `chips` 使用原正文的 UTF-16 范围，须有序、不重叠、不得切开代理对。图片零宽，必须绑定唯一的零起始图片索引，折叠粘贴必须包含原文。仅有确实保留或上传的图片时可传空正文。未标注的旧图保留原顺序。每个新提交的图片块可携带独立的随机 UUIDv4 `imageKey`，同次提交不可重复，保留的队列图片沿用原键。Swift 只在本机按会话和键记录文件名，在 SDK 已确定的块索引上回显。键仅入本机队列与 SDK 展示标注，传给供应商前随整组标注移除。旧版无键记录按已有条目名称回显，不按正文、路径或文件摘要推断。
- 非折叠粘贴中的控制前缀允许带一个不可见来源标记，用同一粘贴范围格式并设置 `verbatim: true`。前缀可编辑，删除后不再保留。排队与编辑沿用原范围，送交 SDK 时以不包裹的粘贴原子保存原文。该标记没有执行或读取权限，不是用户可见的折叠胶囊，不进入模型参数。
- 选中引用才产生 `〔引用 #n〕` 标注。`reference` 仅含 `kind`（file、m、chat、git、int、ssh、s）和安全短标题 `title`（1–64 个 UTF-16 单元）。必须指向同类非空替换值（chat 为绑定的 SDK 会话 URI，其余为 @ 候选值），不得带图片索引。会话引用通过 SDK mention 转换，标题留在本地记录，模型仅收到 URI。模型请求去除整组 chips。保护粘贴仅递交字面 `@s:别名`，预览不解析其他会话、路径或密钥。
- 编辑和冷读显示桌面原文。适配层按图文位置绑定 SDK 引用，图片与折叠粘贴各追加一个 TUI 分隔空格，原有空白不删。纯图不补提问。文档保留正文。SDK 将 richText 投影到模型，侧问另用 SDK 包装。显示标签、文件名、来源路径、工作区提醒均不随请求发送。
- 图片和音频支持 SDK 内联 base64 与 `blob:sha256:` 外置资源。SDK 记录中仅有预览的视频只提供预览，明确标记原片未保存在记录内。文件提及只用已记录的文件名、正文和媒体。即使存在来源路径，也不重新打开用户的文件。命令记录是历史数据，读取不会执行命令。
- 当前支持锁定版本的 v3 JSONL，单文件最多 64 MiB，单行最多 8 MiB，外置资源最多 32 MiB。SDK 已经丢弃、裁剪或未记录的内容无法从产品库恢复。SDK 保留的远端加密压缩载荷、归档 gzip、第三方自定义格式、长路径下的 Windows 资源重定位仍需单独适配验证。

## 分叉和切回

1. 用 `sessions.history` 选择一个 `canSelect` 为真的已完成助手回答、压缩节点或上下文缩减节点。若要恢复某个分支，应直接使用其可选末端 ID。选在上一条可见回答会跳过它之后的上下文缩减。浏览另一条路径只给读请求传 `leaf`，预览不会改变模型所用的分支。
2. 要改变后续执行路径，显式发送 `sessions.checkout`，包含新的幂等键 `request`、`conversation`、`target` 和读到的 `version`。该命令返回持久任务号。已有排队、执行或待核对任务时拒绝切换，切换未落定时拒绝追加。不要对活跃工具调用或用户消息的中间位置切换。
3. 等待 `run.changed` 或用 `runs.get` 核对终态。Runner 在获得许可后由 SDK 的 `navigateTree` 重建上下文，经 `appendCustomEntry` 追加只含任务、尝试、SDK ID 和目标的关联条目并刷新。只有 SDK 文件确认成功后才提交终态。原来路径保留，向选中位置追问形成新分支。
4. 刷新快照，之后对历史上已受理过切换命令的会话，`runs.submit` 除 `request`、`conversation`、`text` 外还须携带刚读取的 `version`。旧窗口得到 `version_required` 或 `stale_version` 时必须重新确认目标。回执丢失时保持首次请求的原参数与幂等键，去重先于版本校验。

本轮覆盖同一 SDK 会话内的分叉与往返。独立复制出另一个 SDK 会话并复制资源属于另一种操作。未加入会话模板、跨工作区克隆或同时在多个分支写入的功能。

## 关窗和进程失联

客户端退出只断开该客户端。Server 继续管队列，Runner 继续执行。只有 Server 退出时，已交给 Runner 的获准工作还能继续，尚未派发的任务等待 Server 重启。审批保留原到期时间，到期拒绝。新 Server 接回同一进程时重收状态和未确认结果，客户端刷新列表、任务和快照。

Server 长时间缺席且未确认结果全部为已经回读验证的 SDK 成功回执时，Runner 可在空闲期后释放并退出。新 Server 通过原 SDK 文件与任务库核对，不能启动第二次执行。仍有执行、待审批、尚未取得执行许可或结果不明的任务时保留原进程，原有回调及未确认的非成功结果等待接管。若系统一直未重启 Server，后一类 Runner 可能长期占用内存，正式版仍需系统级的故障拉起。

## 两进程退出后的人工核对

优先自动核对。许可前丢失可恢复排队。许可后必须检查当前 SDK 文件、活动父链、任务号、尝试号、完成条目和正常停止的回答。新任务还要确认该回答确实位于本次执行前位置之后的同一父链。切换分支时还要核对命令类型与选定目标。证据不足进入 `uncertain`，同会话的后续任务阻塞。其他会话继续。审批决定、首段文本及相同内容都不能充当完成证明。

1. 通过 `runs.list` 找到待核对任务，显式调用 `runs.review` 并传任务 `id`。仅在这一受信的核对请求中返回待处理输入或切换目标、原因、近期条目 ID、审批总数、最近 32 次明确决定及其是否属于当前尝试、重试次数、是否能重试、历史版本和临时答复令牌。核对人应首先检查 SDK 历史和可能已产生的外部结果。每个 Server 最多同时处理两个核对读取，超过时返回 `read_busy`。若恢复文件后重新发现了原任务本次或已有重试决定的旧尝试的完整回执，`hasCompletionEvidence` 为真。核对读取只报告证据，同时禁用重试，须由核对人明确关闭。
2. 用 `runs.resolve` 提交 `id`、`token`、独立幂等键 `request` 和 `action`。每个连接只保留一次有效核对，令牌最多存活五分钟。切换焦点、另一轮核对、断线、重启、证据改变或任务状态改变均会使旧核对失效。不会持久化临时令牌。
3. 只在收到事务成功回执后刷新队列。如果断线，使用同一组参数和决定键重发。已经提交的相同决定只返回重复回执，换动作或任务号报冲突。若本次重试再次中断，先前决定的重发只证明当时提交过，不能解除新的冻结。未提交且令牌失效时重新核对。两个窗口争用由同一事务内的状态和原尝试号裁决。

| 核对人的选择 | 结果 |
| --- | --- |
| `confirm`，外部已处理 | 状态为 `resolved`，原因 `confirmed_by_user`，清理输入，推进后续任务。不会伪造 SDK 完成回执。 |
| `abandon`，放弃继续 | 状态为 `cancelled`，原因 `abandoned_by_user`，清理输入并继续排队工作。不会撤销已发生的外部副作用。 |
| `retry`，明确重新执行 | 仅可用于有有效执行前位置的提示任务，需显式传 `acceptReplayRisk: true`。保持原任务号、输入和队列顺序，以新尝试从 SDK 原位置继续。旧审批仅供核对，需要工具时重新请求。 |

重试决定提交后可能要排队，也可能在开始派发前发生重启。此时随排队任务短暂保留核对时的版本。Runner 在打开文件前重新核对，发生变化时回到待核对状态，不能继续调用模型或工具。原先提交过的决定可查，但不能直接复用于更新后的文件。

用户确认重试可能产生额外费用或重复真实副作用。任务库只保证在明确决定前不擅自重放。当原会话丢失或不能完整核验时，先恢复可信 SDK 文件，禁止自动创建空会话绕开隔离。对旧库中无执行前位置的任务可人工确认或放弃，不能直接重放。当前验证只覆盖本地单一信任域，未把未来的远程或 Bot 客户端当作人工审批主体。
