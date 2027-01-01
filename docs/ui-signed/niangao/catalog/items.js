// Keep the array valid JSON so the gate can read it without executing the preview.
const collections = [
  {
    "group": "设计基准",
    "kind": "B 版",
    "items": [
      {
        "id": "overview",
        "approvedFor": "00 Brand Shell",
        "name": "年糕工作区",
        "states": {"回复进度": "scene=activity", "输入标签": "scene=tags", "待发送": "scene=send", "欢迎": "scene=home", "审批": "scene=approval", "生成中": "play"},
        "hint": "在左栏切换雨巷和贴纸会话。点回放查看工具步骤，或在贴纸会话中预览附件。切到待发送，按回车发送，再点方块停止。",
        "parts": "图标轨道 · 会话列表 · 消息流 · 编辑器 · 角色圆框",
        "source": "index.html",
        "swift": "shell/Workspace.swift"
      },
      {
        "id": "activity",
        "name": "回复排版与进度",
        "kind": "年糕 B · 会话示例",
        "sample": true,
        "workspaceTitle": "给一张雨天的街巷照片取名",
        "states": {"工具": "tool", "摘要": "summary", "思考全文": "full", "等待": "waiting", "完成": "done", "失败": "error"},
        "hint": "点击每个动作查看详情。独立打开后点回放，体验五个步骤。思考只在当下出现，文案和文件均为示例。",
        "parts": "角色胶囊 · 回复正文与列表 · 公开摘要 · 工具进度与折展",
        "source": "conversation.html"
      },
      {
        "id": "tags",
        "name": "输入与气泡标签",
        "kind": "年糕 B · 会话示例",
        "sample": true,
        "workspaceTitle": "给年糕做一套贴纸",
        "states": {"图文": "mixed", "引用": "references", "侧问": "aside", "待发": "queued", "失败": "failed", "空白": "empty"},
        "hint": "在句中点加号插入示例，点标签预览，点缩略图右上角移除附件，按 Esc 返回。发送只更新本页气泡。密钥仅展示示例别名。",
        "parts": "行内标签 · 附件摘要 · 图片预览 · 待发与侧问 · 失败提示",
        "source": "conversation.html",
        "swift": "composer/AttachmentShelf.swift"
      },
      {
        "id": "launch",
        "name": "启动与恢复",
        "states": {"打开工作区": "scene=launch", "恢复会话": "scene=restore", "收起列表": "scene=restore&list=closed"},
        "hint": "点状态名重播。留意加载环、骨架与工作页的衔接，再切换明暗和减动。这里的等待只用于演示，应用就绪后会直接显示工作页。",
        "parts": "60 pt 双弧 · 侧栏和输入区骨架 · 欢迎页 · 消息流",
        "source": "shell/launch.js",
        "swift": "multi_window/ChatWindow.swift"
      }
    ]
  },
  {
    "group": "基础组件",
    "kind": "B 版规范",
    "items": [
      {
        "id": "colors",
        "name": "颜色与表面",
        "sample": true,
        "states": {"语义颜色": "palette", "层级与圆角": "surface"},
        "hint": "选择色块，查看当前主题的取值和对应的界面用途。用右上角的明暗开关对照同一个语义角色。",
        "parts": "画布 · 会话气泡 · 输入托盘 · 弹窗 · 设置分组 · 操作色",
        "source": "shell/appearance.css",
        "swift": "shell/Appearance/DesktopSurface.swift",
        "code": "DesktopSurface(palette: p, role: .composer)"
      },
      {
        "id": "type",
        "name": "字体与层级",
        "sample": true,
        "states": {"系统字体": "system", "系统圆体": "round", "系统等宽": "mono"},
        "hint": "编辑样句，查看不同层级的行高和折行。系统字体用于默认界面，代码始终使用系统等宽。",
        "parts": "标题 · 阅读正文 · 输入 · 正文 · 标签 · 代码",
        "source": "shell/appearance.css",
        "swift": "shell/Appearance/DesktopTypography.swift",
        "code": "Text(title).font(.desktop(.title))"
      },
      {
        "id": "button",
        "name": "按钮与按压",
        "sample": true,
        "states": {"可操作": "enabled", "禁用": "disabled", "确认中": "waiting"},
        "hint": "试试按住、移出、重新进入和键盘聚焦。确认用蓝色，次操作用中性底，烟粉留给发送和用户气泡。",
        "parts": "32 pt 主次胶囊 · 28 pt 圆形关闭键 · 焦点环 · 忙碌态",
        "source": "shell/approval.css",
        "swift": "shell/Appearance/DesktopKit.swift",
        "code": ".buttonStyle(DesktopButtonStyle(palette: p, motion: motion, kind: .primary))"
      },
      {
        "id": "selection",
        "name": "分段与开关",
        "sample": true,
        "states": {"正常": "enabled", "禁用": "disabled"},
        "hint": "快速往返切换短标签和长标签，观察滑块宽度与位置。关闭提醒后，下级选择禁用并保留原值。",
        "parts": "分段轨道 · 选中滑块 · 单选状态 · 关联开关",
        "source": "shell/segment.js",
        "swift": "shell/Appearance/DesktopKit.swift",
        "code": "DesktopSegments(options: options, selection: $selection, palette: p, motion: motion)"
      },
      {
        "id": "icons",
        "name": "图标",
        "sample": true,
        "states": {"导航": "rail", "操作": "action", "状态": "status", "界面": "interface", "文件": "file"},
        "hint": "共 62 个图标。点选后可打开 SVG 原文件，或点圆形按钮比较选中态。悬停动效见「侧栏与拖拽」。",
        "parts": "单色线稿 · 圆角端点 · 44 pt 命中区域 · 选中底",
        "source": "shell/rail.css",
        "swift": "shell/Appearance/NianGaoIcon.swift"
      },
      {
        "id": "motion",
        "name": "动效与减动",
        "states": {"发送切换": "scene=send", "回复入场": "play", "折展审批": "scene=approval", "分段切换": "settings"},
        "hint": "在空输入、发送和停止之间切换。切换上方「减动」再试，动画直接落位，审批等待仍然生效。",
        "parts": "退出 90 ms · 延迟 35 ms · 进入 320 ms · 选中平移 240 ms · 消息入场 180 ms",
        "source": "shell/transitions.css",
        "swift": "shell/Appearance/DesktopKit.swift"
      },
      {
        "id": "menu",
        "name": "弹出菜单",
        "states": {"会话菜单": "menu", "纯色背景": "menu&solid"},
        "hint": "使用方向键切换项目，按 Esc 收起，试试菜单外点击。系统减少透明度时，菜单也切换至纯色。",
        "parts": "定位锚点 · 菜单背景 · 图标行 · 焦点返回",
        "source": "shell/components.js",
        "swift": "shell/Appearance/DesktopSurface.swift"
      }
    ]
  },
  {
    "group": "会话组件",
    "kind": "B 版基准",
    "items": [
      {
        "id": "sidebar",
        "name": "侧栏与拖拽",
        "states": {"默认": "scene=send", "展开至上限": "list=wide", "已收起": "list=closed"},
        "hint": "沿分隔线拖动或聚焦后按方向键。向左收起，再从左轨右缘往右拉，观察之前的宽度恢复。宽屏可调至 420 pt。",
        "parts": "78 pt 图标轨道 · 240–420 pt 会话栏 · 36 pt 列表行 · 双向分隔线",
        "source": "shell/resize.js",
        "swift": "shell/Sidebar.swift"
      },
      {
        "id": "chat",
        "approvedFor": "M2.4",
        "name": "消息与回复",
        "states": {"图文": "scene=chat", "代码": "scene=code", "逐段回复": "play"},
        "hint": "悬停消息，试试表情、引用和更多操作。在代码会话中检查长行和窄屏下的滚动。",
        "parts": "阅读正文 · 22 pt 气泡 · 连续分组 · 工具条 · 返回最新消息",
        "source": "shell/chat.css",
        "swift": "transcript/TranscriptView.swift"
      },
      {
        "id": "composer",
        "approvedFor": "M2.1",
        "name": "输入与发送",
        "states": {"聚焦": "scene=send&focus", "失焦": "scene=send&compact", "空草稿": "scene=chat", "停止": "play", "欢迎": "scene=home&focus"},
        "hint": "点输入框展开工具，选中文本，打开模型菜单，再按 Esc 返回。点空白处收起，草稿仍在。用 Shift + 回车换行，发送后可点方块停止。",
        "parts": "58 ↔ 112 pt 输入托盘 · 工作区胶囊 · 上下文 · 模型 · 听写 · 发送与停止",
        "source": "shell/composer.js",
        "swift": "composer/ComposerBar.swift"
      },
      {
        "id": "composer-tools",
        "name": "输入工具与说明卡",
        "states": {"上下文": "scene=send&tool=usageButton", "模型": "scene=send&tool=modelButton", "听写": "scene=chat&tool=mic", "示例": "scene=chat&tool=plus"},
        "hint": "点图标切换浮层。按 Esc 或关闭按钮回到原来的选区。示例模型与用量都在本地，听写说明不会启动麦克风。",
        "parts": "菜单 · 392 pt 说明卡 · 圆形关闭键 · 通栏次级按钮",
        "source": "shell/composer.css",
        "swift": "composer/ComposerBar.swift"
      },
      {
        "id": "approval",
        "approvedFor": "M3.3",
        "name": "审批与确认",
        "states": {"展开": "scene=approval", "收起详情": "scene=approval&details"},
        "hint": "点按详情激活审批卡，切换会话再回来。完整可见 500 ms 后才能同意。选择「不更改」或换装只作用于当前演示。",
        "parts": "24 pt 审批卡 · 操作摘要 · 12 pt 内嵌详情 · 蓝色主按钮 · 次按钮",
        "source": "shell/approval.js",
        "swift": "approval/DecisionCard.swift"
      },
      {
        "id": "search",
        "name": "搜索与结果",
        "states": {"最近访问": "search", "匹配": "search&term=西湖", "无结果": "search&term=海底邮局"},
        "hint": "试试输入「西湖」，用上下键选中匹配项，回车进入会话。按 Esc 关闭并检查焦点。",
        "parts": "遮罩 · 搜索框 · 双行结果 · 高亮 · 空态",
        "source": "shell/components.js",
        "swift": "shell/SearchHeader.swift"
      },
      {
        "id": "avatar",
        "name": "年糕与动作",
        "states": {"欢迎": "scene=home", "动作库": "motion=wave", "工作": "motion=work", "休息": "motion=rest"},
        "hint": "点「动作库」切换奶白、蓝灰与可可睡衣，试播十段动作。原始动图支持暂停、逐帧定位与倍速切换。",
        "parts": "48 / 56 / 128 pt 圆形裁切 · 三套睡衣 · 原始 WebP · 减动静帧",
        "source": "shell/player.js",
        "swift": "shell/Appearance/CatboyView.swift"
      }
    ]
  },
  {
    "group": "界面组合",
    "kind": "本地交互示例",
    "items": [
      {
        "id": "profile",
        "name": "资料与动态",
        "states": {"动态": "profile", "会话联动": "scene=send&profile"},
        "hint": "切换右侧标签、折叠活动组，点击记录定位会话。记录只来自本页预设内容。",
        "parts": "角色圆框 · 分段导航 · 日期分组 · 活动行",
        "source": "shell/profile.js",
        "swift": "shell/Inspector.swift"
      },
      {
        "id": "ideas",
        "name": "点子列表",
        "states": {"浏览": "ideas"},
        "hint": "滚动列表观察标题收起，打开行菜单或点选点子回填草稿。按 Esc 返回会话。",
        "parts": "吸顶标题 · 分组 · 44 pt 插图 · 标题与说明 · 行菜单",
        "source": "shell/ideas.js"
      },
      {
        "id": "settings",
        "name": "设置弹窗",
        "states": {"通用": "settings", "系统圆体": "settings&type=round", "纯色菜单": "settings&solid"},
        "hint": "切换设置分类，试试外观、字号与减动。窗口缩窄后检查分类导航、单独滚动与关闭按钮。",
        "parts": "遮罩 · 32 pt 弹窗 · 侧栏 · 分组底色 · 开关 · 分段",
        "source": "shell/prefs.css",
        "swift": "settings/SettingsPanel.swift"
      }
    ]
  },
  {
    "group": "业务组件",
    "kind": "迁移示例 · 未单独签收",
    "sample": true,
    "items": [
      {
        "id": "completion",
        "name": "输入候选",
        "states": {"有候选": "list", "无匹配": "empty"},
        "hint": "输入「整理」过滤本地短语，按上下键选择，回车回填。按 Esc 收起，输入框继续接收文本。",
        "parts": "输入框 · 16 pt 圆角候选层 · 56 pt 选中行 · 参数与说明",
        "swift": "completion/CommandMenu.swift"
      },
      {
        "id": "preview",
        "name": "阅读与预览",
        "states": {"阅读": "read", "正文": "text"},
        "hint": "切换阅读和原文，在本地文本中定位「白堤」。这里仅预览静态内容，不加载外部站点。",
        "parts": "抽屉标题 · 分段 · 搜索 · 滚动正文",
        "swift": "reader/ReadingDrawer.swift"
      },
      {
        "id": "queue",
        "name": "等待队列",
        "states": {"排队中": "list", "空队列": "empty"},
        "hint": "移除一条消息，再撤销或清空。这里只演示列表状态，不会提交或重发请求。",
        "parts": "数量标签 · 排队行 · 移除 · 局部撤销",
        "swift": "queue/QueueCard.swift"
      },
      {
        "id": "aside",
        "name": "旁问与草稿",
        "states": {"旁问": "aside", "主会话": "main"},
        "hint": "分别编辑主会话和旁问，往返切换，确认两份草稿独立保留。清空只影响当前输入框。",
        "parts": "上下文标题 · 分段 · 引用 · 独立编辑器",
        "swift": "aside/AsidePanel.swift"
      },
      {
        "id": "readonly",
        "name": "只读与接管",
        "states": {"只读": "read", "等待确认": "confirm"},
        "hint": "尝试接管，先取消再确认，检查输入权限的变化。这里不涉及真实窗口和执行权。",
        "parts": "只读提示 · 禁用编辑器 · 二次确认 · 取消",
        "swift": "approval/DecisionCard.swift"
      },
      {
        "id": "setup",
        "name": "首次使用",
        "states": {"第一步": "start", "第二步": "next"},
        "hint": "体验登录前说明和分步导航，前进再返回。仅展示流程，不登录、不接收账户信息。",
        "parts": "圆形头像 · 步骤文案 · 下一步 · 返回",
        "swift": "onboarding/ProviderFlow.swift"
      },
      {
        "id": "model",
        "name": "模型与参数",
        "states": {"选择": "pick", "参数": "options"},
        "hint": "切换演示选项，修改本地偏好后取消，检查当前选择和未应用设置的区分。选项不代表实际模型。",
        "parts": "选择器 · 当前项 · 参数分组 · 应用与取消",
        "swift": "settings/picker/QuickPicker.swift"
      },
      {
        "id": "usage",
        "name": "用量与空态",
        "states": {"有记录": "current", "无记录": "empty"},
        "hint": "切换统计周期，检查数值、进度和空态。数值仅用于布局，不关联真实账单。",
        "parts": "统计周期 · 标签 · 用量条 · 空态",
        "swift": "status_bar/UsagePanel.swift"
      },
      {
        "id": "permission",
        "name": "权限分组",
        "states": {"收起": "closed", "展开": "open"},
        "hint": "展开范围、切换本地选择，收起后再次展开。演示不授予权限，也不访问文件。",
        "parts": "折叠组 · 次级说明 · 开关 · 选择摘要",
        "swift": "settings/preferences/PreferencesAccess.swift"
      }
    ]
  }
]
