import AppKit
import OmpClient

struct TranscriptLine: Equatable {
    let id: String
    let role: String
    let text: String
    let thinking: String?
    var operation: ToolRow?
    var category: BlockCategory = .markdownText
    var images: [Data] = []
    var imageNames: [String] = []
    var imageIndices: [Int] = []
    var chips: [PromptChip] = []
}

/// A single native disclosure per call. Output stays in the SDK history line,
/// so opening a detail never issues a new execution request.
struct ToolRow: Equatable {
    let call, title, icon: String
    let failed: Bool

    init(_ event: ToolProgress) {
        call = event.toolCallId
        title = event.summary
        icon = Self.symbolName(event.tool)
        failed = event.state == .failed || event.state == .blocked
    }

    init?(_ entry: Entry.Tool?) {
        guard let entry, let call = entry.call else { return nil }
        self.call = call
        let tool = entry.name ?? ""
        let labels = ["read": "读取文件", "write": "写入文件", "edit": "编辑文件", "grep": "检索内容",
                      "glob": "查找文件", "bash": "运行命令", "ast_grep": "语法查找", "ast_edit": "语法修改",
                      "ask": "交互问答", "propose": "计划提案", "lsp": "语法诊断",
                      "resolve": "应用预览", "reject": "放弃预览"]
        let status = entry.unavailable == true ? "服务不可用" : entry.isError ? "失败" : "完成"
        title = (labels[tool] ?? "工具") + " · " + status
        icon = Self.symbolName(tool)
        failed = entry.isError || entry.unavailable == true
    }

    private static func symbolName(_ tool: String) -> String {
        switch tool {
        case "read": return "doc.text"
        case "edit", "write", "ast_edit": return "square.and.pencil"
        case "grep", "glob", "ast_grep": return "magnifyingglass"
        case "bash": return "terminal"
        case "ask": return "questionmark.bubble"
        default: return "wrench.and.screwdriver"
        }
    }

    @MainActor
    func disclosure(_ theme: DesktopAppearance, expanded: Bool, frame: NSRect, toggle: @escaping () -> Void) -> Action {
        let label = title + "，调用 " + call
        let button = Action(theme, label, text: title, style: failed ? .danger : expanded ? .picked : .plain)
        button.leading = true
        button.radius = DesktopMetrics.sendSize / 2
        button.image = symbol(icon, 15)
        button.setAccessibilityExpanded(expanded)
        button.perform = toggle
        let width = ceil((title as NSString).size(withAttributes: [.font: button.font!]).width) + 54
        button.place(frame.minX - 7, frame.minY + 1, min(frame.width, width), 32)
        return button
    }
}
