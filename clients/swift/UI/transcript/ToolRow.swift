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

    var toolResult: ToolReadingResult? {
        guard let operation, !text.isEmpty || !images.isEmpty else { return nil }
        return ToolReadingResult(entry: id, title: operation.title, output: text,
                                 category: category, images: images)
    }
}

/// An action in the transcript timeline. Its output is retained on the same history line.
struct ToolRow: Equatable {
    let call: String?
    let title: String
    let state: ToolProgress.State?

    var active: Bool { state == .arguments || state == .running || state == .progress }

    init(_ event: ToolProgress) {
        call = event.toolCallId
        title = event.summary
        state = event.state
    }

    init?(_ entry: Entry.Tool?) {
        guard let entry else { return nil }
        call = entry.call
        let tool = entry.name ?? ""
        let unavailable = entry.unavailable == true
        state = unavailable ? .blocked : entry.isError ? .failed : .completed
        let status = unavailable ? "服务不可用" : entry.isError ? "失败" : "完成"
        title = (tool.isEmpty ? "工具" : tool) + " · " + status
    }

    init?(history entry: Entry) {
        if entry.role == "toolResult" {
            if let result = Self(entry.tool) { self = result }
            else { self.init(title: entry.category?.title ?? "工具") }
        } else if entry.role == "bashExecution" || entry.role == "pythonExecution" {
            let label = entry.category?.title ?? "命令执行"
            if entry.execution?.cancelled == true { self.init(title: label + " · 已取消") }
            else if let code = entry.execution?.exitCode {
                self.init(title: label + " · " + (code == 0 ? "完成" : "失败"),
                          state: code == 0 ? .completed : .failed)
            } else { self.init(title: label) }
        } else { return nil }
    }

    private init(title: String, state: ToolProgress.State? = nil) {
        call = nil
        self.title = title
        self.state = state
    }

    @MainActor
    func control(_ theme: DesktopAppearance, frame: NSRect, nested: Bool, action: (() -> Void)?) -> Action {
        let icon: String
        switch state {
        case .arguments?, .running?, .progress?: icon = "waveform"
        case .completed?: icon = "checkmark"
        case .failed?: icon = "exclamationmark.circle"
        case .blocked?: icon = "minus.circle"
        case nil: icon = "terminal"
        }
        let label = action == nil ? title : title + "，查看结果"
        return toolControl(theme, title: title, label: label, symbolName: icon, expanded: nil,
                           frame: frame, inset: nested ? 17 : 0, action: action)
    }
}

struct ToolGroup {
    private static let prefix = "tool-group-"
    let key: String
    let span: Range<Int>
    let active: Bool
    let category: BlockCategory?

    static func firstLineID(_ key: String) -> String { String(key.dropFirst(prefix.count)) }

    /// Group adjacent calls only. A user or model message is a visible boundary.
    static func runs(in lines: [TranscriptLine]) -> [ToolGroup] {
        var result: [ToolGroup] = []
        var start = 0
        while start < lines.count {
            guard lines[start].operation != nil else { start += 1; continue }
            var end = start + 1
            while end < lines.count, lines[end].operation != nil { end += 1 }
            if end - start > 1 {
                let slice = lines[start..<end]
                let common = slice.first?.category
                result.append(ToolGroup(key: prefix + lines[start].id, span: start..<end,
                                        active: slice.contains { $0.operation?.active == true },
                                        category: slice.allSatisfy { $0.category == common } ? common : nil))
            }
            start = end
        }
        return result
    }

    @MainActor
    func disclosure(_ theme: DesktopAppearance, expanded: Bool, frame: NSRect, toggle: @escaping () -> Void) -> Action {
        let title = (category?.title ?? "工具调用") + "  \(span.count) 步"
        return toolControl(theme, title: title, label: title, symbolName: "list.bullet",
                           expanded: expanded, frame: frame, inset: 0, action: toggle)
    }
}

@MainActor
private func toolControl(_ theme: DesktopAppearance, title: String, label: String, symbolName: String,
                         expanded: Bool?, frame: NSRect, inset: CGFloat, action: (() -> Void)?) -> Action {
    let button = Action(theme, label, text: title, role: .label)
    button.leading = true
    button.radius = 11
    button.font = theme.font(.label, size: 13.5)
    button.image = symbol(symbolName, 16)
    if let expanded { button.setAccessibilityExpanded(expanded) }
    button.perform = action
    button.isEnabled = action != nil
    if action == nil { button.setAccessibilityRole(.staticText) }
    let available = max(1, frame.width - inset)
    let width = ceil((title as NSString).size(withAttributes: [.font: button.font ?? theme.font(.label)]).width)
    button.place(frame.minX + inset, frame.minY + 1, min(available, width + (action == nil ? 44 : 64)), 30)
    if action != nil, let image = symbol(expanded == true ? "chevron.down" : "chevron.right", 10) {
        let arrow = ToolChevron(image: image)
        arrow.contentTintColor = theme.palette.muted
        arrow.setAccessibilityElement(false)
        arrow.frame = NSRect(x: max(0, button.frame.width - 16), y: 10, width: 10, height: 10)
        button.addSubview(arrow)
    }
    return button
}

private final class ToolChevron: NSImageView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// A side question can share the transcript without owning a second reader drawer.
@MainActor
enum ToolResultSheet {
    static func show(_ result: ToolReadingResult, in window: NSWindow, theme: DesktopAppearance) {
        let alert = NSAlert()
        alert.messageText = result.title
        alert.addButton(withTitle: "关闭")
        if !result.output.isEmpty { alert.addButton(withTitle: "复制原文") }
        let paper = ToolResultPaper(theme)
        paper.frame = NSRect(x: 0, y: 0, width: 420, height: 240)
        paper.show(result)
        alert.accessoryView = paper
        alert.beginSheetModal(for: window) { answer in
            if answer == .alertSecondButtonReturn { paper.copyResult() }
        }
    }
}

@MainActor
func animateToolStep(_ view: NSView, distance: CGFloat = 4) {
    view.wantsLayer = true
    let rise = CABasicAnimation(keyPath: "transform.translation.y")
    rise.fromValue = distance
    rise.toValue = 0
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0.45
    fade.toValue = 1
    let entrance = CAAnimationGroup()
    entrance.duration = 0.28
    rise.duration = entrance.duration
    fade.duration = entrance.duration
    entrance.animations = [rise, fade]
    entrance.timingFunction = CAMediaTimingFunction(controlPoints: 0.21, 0.79, 0.18, 1)
    view.layer?.add(entrance, forKey: "toolStep")
}
