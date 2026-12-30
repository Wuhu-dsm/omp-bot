import Foundation

/// Static wording for SDK declarations. The current value, permission, source,
/// visibility and choices always come from the live settings page.
public struct SettingText: Equatable, Sendable {
    public let title: String
    public let detail: String

    init(_ title: String, _ detail: String) {
        self.title = title
        self.detail = detail
    }

    public static let entries: [String: [String: SettingText]] = [
        "appearance": appearance,
        "model": model,
        "interaction": interaction,
        "context": context,
        "memory": memory,
        "files": files,
        "shell": shell,
        "tools": tools,
        "tasks": tasks,
        "providers": providers,
    ]

    public static let pages: [String: String] = [
        "appearance": "外观",
        "model": "模型",
        "interaction": "交互",
        "context": "上下文",
        "memory": "记忆",
        "files": "文件",
        "shell": "终端",
        "tools": "工具",
        "tasks": "任务",
        "providers": "供应商",
    ]

    public static let groups: [String: String] = [
        "Theme": "主题",
        "Composer": "编辑框",
        "Status Line": "状态栏",
        "Display": "显示",
        "Images": "图片",
        "Thinking": "思考",
        "Sampling": "采样",
        "Prompt": "提示",
        "Retry & Fallback": "重试与备用模型",
        "Advisor": "顾问",
        "Prewalk": "预先规划",
        "Vision": "视觉",
        "Input": "输入",
        "Approvals": "审批",
        "Notifications": "通知",
        "Speech": "语音",
        "Collab": "协作",
        "Stream": "直播",
        "Magic Keywords": "特殊关键词",
        "Startup & Updates": "启动与更新",
        "Power": "电源",
        "Agent": "代理",
        "Git": "Git 仓库",
        "Skills": "技能",
        "General": "通用",
        "Compaction": "压缩",
        "Rules (TTSR)": "流式规则",
        "Experimental": "实验功能",
        "Auto-Learn": "自动学习",
        "Mnemopi": "Mnemopi 记忆",
        "Hindsight": "Hindsight 记忆",
        "Sharpshooter": "项目决策",
        "Editing": "编辑",
        "Reading": "读取",
        "Read Summaries": "读取摘要",
        "LSP": "语言服务",
        "Bash": "Bash 命令",
        "Eval & Runtimes": "执行与运行环境",
        "Available Tools": "工具声明",
        "Todos": "任务清单",
        "Grep & Browser": "文本搜索与浏览器",
        "Find": "语义查找",
        "Computer": "电脑操作",
        "Disassembler": "反汇编",
        "IDA Pro": "IDA Pro 设置",
        "Ghidra": "Ghidra 设置",
        "Binary Ninja": "Binary Ninja 设置",
        "GitHub": "GitHub 集成",
        "Output Limits": "输出限制",
        "Execution": "执行",
        "Discovery & MCP": "服务发现与 MCP",
        "Extensions": "扩展",
        "Developer": "开发者选项",
        "Modes": "运行模式",
        "Subagents": "子代理",
        "Isolation": "隔离",
        "Commands & Skills": "命令与技能",
        "Services": "服务",
        "Fireworks": "Fireworks 服务",
        "Tiny Model": "本地小模型",
        "Protocol": "协议",
        "Timeouts": "超时",
        "Privacy": "隐私",
    ]
}

public extension SettingRow {
    var text: SettingText? { SettingText.entries[tab]?[id] }
    var pageTitle: String? { SettingText.pages[tab] }
    var groupTitle: String? { group.flatMap { SettingText.groups[$0] } }

    func matchesDescription(_ query: String) -> Bool {
        guard visible, let text else { return false }
        return [text.title, text.detail, groupTitle, pageTitle].contains {
            $0?.localizedCaseInsensitiveContains(query) == true
        }
    }
}

public extension SettingsListing {
    /// Generic controls never grant the separate tool or model permissions.
    func canEdit(_ row: SettingRow) -> Bool {
        writable && row.visible && row.access == .setting && items.contains(row)
    }

    func canReset(_ row: SettingRow) -> Bool { row.stored && canEdit(row) }
}
