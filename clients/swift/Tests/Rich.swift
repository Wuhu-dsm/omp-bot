import AppKit
import OmpClient

@MainActor
func inspectRich(_ action: String, _ theme: DesktopAppearance) throws -> Any {
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 820, height: 620),
                          styleMask: [.titled], backing: .buffered, defer: false)
    let view = TranscriptView(theme, pasteboard: board)
    window.contentView = view
    guard let pane = view.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = pane.documentView as? TranscriptDocument, let store = doc.textStorage else {
        throw InspectionFailure("missing transcript")
    }
    func show(_ items: [TranscriptLine], live: Bool = false, name: String = "one") {
        view.render(items, conversation: name, streamingID: live ? items.last?.id : nil)
        view.layoutSubtreeIfNeeded()
    }
    func answer(_ text: String) -> TranscriptLine {
        TranscriptLine(id: "reply", role: "assistant", text: text, thinking: nil)
    }
    func offset(_ word: String) throws -> Int {
        let start = (doc.string as NSString).range(of: word).location
        try check(start != NSNotFound, "missing \(word)")
        return start
    }
    func font(_ word: String) throws -> NSFont? {
        store.attribute(.font, at: try offset(word), effectiveRange: nil) as? NSFont
    }
    func click(_ label: String) throws {
        guard let button = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == label }) else {
            throw InspectionFailure("missing \(label)")
        }
        button.performClick(nil)
        view.layoutSubtreeIfNeeded()
    }
    var links: [String] = []
    view.onLink = { links.append($0.absoluteString) }
    func follow(_ word: String) throws {
        let i = try offset(word)
        guard let link = store.attribute(.link, at: i, effectiveRange: nil) else { throw InspectionFailure("no link") }
        doc.clicked(onLink: link, at: i)
    }
    switch action {
    case "markdown":
        let question = TranscriptLine(id: "q", role: "user", text: "**原文**", thinking: nil)
        let start = "# 标题\n**加粗**与[链接](https://example.org/path)\n|甲|乙|\n|---|---|\n|A|B|\n```python\n"
        show([question, answer(start + "pri")], live: true)
        let selection = NSRange(location: try offset("加粗"), length: 2)
        doc.setSelectedRange(selection)
        let body = start + "print(\"**x**\")\n```\n尾段"
        show([question, answer(body)], live: true)
        show([question, answer(body)])
        try check(doc.selectedRange() == selection, "stream cleared selection")
        doc.copy(nil)
        try check(board.string(forType: .string) == "加粗", "copied delimiters")
        try check(doc.string.contains("**原文**") && doc.string.contains("甲\t乙") &&
                  !doc.string.contains("# 标题") && !doc.string.contains("|---") && !doc.string.contains("https:"),
                  "lost literal or visible markdown")
        let title = try font("标题"), bold = try font("加粗"), code = try font("print")
        try check((title?.pointSize ?? 0) > 14 && bold != theme.font(14) && code != bold, "rich faces missing")
        try follow("链接")
        try click("复制代码")
        show([], name: "two")
        show([question, answer(body)])
        try check(doc.string.components(separatedBy: "print").count == 2, "duplicate code")
        show([answer("链接 https://example.org/raw，![封面](https://example.org/img.png) 和 `https://example.org/code`")])
        try follow("https://example.org/raw")
        try follow("封面")
        let literal = try offset("https://example.org/code")
        try check(store.attribute(.link, at: literal, effectiveRange: nil) == nil, "inline code turned into a link")
        return links + [board.string(forType: .string) ?? ""]
    case "diagrams":
        let svg = #"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="98" height="54" fill="red"/></svg>"#
        let content = "```svg\n\(svg)\n```\n```mermaid\nflowchart LR\nA[开始] --> B{分支}\nB -->|成功| C[结束]\nB -->|失败| D[重试]\n```"
        func previews() -> [String] {
            doc.subviews.compactMap { ($0 as? NSImageView).flatMap { $0.image?.isValid == true ? $0.accessibilityLabel() : nil } }
        }
        show([answer(content)])
        let diagramNames = previews()
        try check(!doc.string.contains("<rect") && diagramNames.count == 2, "missing diagram")
        try click("查看 SVG 代码")
        try check(doc.string.contains(svg) && previews().count == 1, "incorrect source selection")
        try click("预览 SVG")
        try check(previews() == diagramNames, "preview failed to restore")
        let unsafe = "<svg><image href=\"file:///outside\"/><script>blocked()</script></svg>"
        let html = "<html>**保留**</html>"
        let frame = "<iframe src=\"https://example.org/doc\"></iframe>"
        let source = "```svg\n\(unsafe)\n```\n```html\n\(html)\n```\n\(frame)\n\u{1b}[31m红字\u{1b}[0m\n$$x^2"
        show([answer(source)], live: true)
        show([answer(source + "$$")])
        try check(previews().isEmpty && doc.string.contains(unsafe) && doc.string.contains(html) &&
                  !doc.string.contains("<iframe") && !doc.string.contains("\u{1b}") &&
                  doc.string.contains("x²") && !doc.string.contains("$$"), "unsafe or stale rich output")
        try follow("打开链接")
        let chart = "```chart\n[1,2,3]\n```"
        show([answer(chart)])
        try check(previews() == ["图表"], "chart not rendered")
        let invalid = "```chart\n[1,bad,3]\n```\n$$\\sqrt{X}+\\unsupported{Y}$$"
        show([answer(invalid)])
        try check(previews().isEmpty && doc.string.contains("[1,bad,3]") && doc.string.contains("\\sqrt{X}"),
                  "unsupported content must preserve source")
        return diagramNames + links
    case "thumbnails":
        var item = answer("图集")
        item.images = try (0..<5).map { index in
            let image = NSImage(size: NSSize(width: 10 + index, height: 16))
            image.lockFocus()
            NSColor.systemOrange.setFill()
            NSRect(origin: .zero, size: image.size).fill()
            image.unlockFocus()
            guard let data = image.tiffRepresentation else { throw InspectionFailure("test image") }
            return data
        }
        var result: [Int] = []
        view.onImage = { images, i in if images == item.images { result = [images.count, i] } }
        show([item])
        let cells = doc.subviews.compactMap { $0 as? TranscriptThumbnail }.sorted { $0.frame.minX < $1.frame.minX }
        try check(cells.count == 5, "missing gallery")
        let frames = cells.map(\.frame)
        for (a,b) in zip(frames, frames.dropFirst()) {
            try check(a.size == b.size && a.minY == b.minY && abs(a.maxX + 3 - b.minX) < 0.01 &&
                      abs(a.width / a.height - 0.75) < 0.01, "gallery dimensions")
        }
        for type in [NSEvent.EventType.mouseEntered, .mouseExited] {
            let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0,
                    windowNumber: window.windowNumber, context: nil, eventNumber: 1, trackingNumber: 0, userData: nil)!
            if type == .mouseEntered { cells[2].mouseEntered(with: event) } else { cells[2].mouseExited(with: event) }
            try check(cells.map(\.frame) == frames && cells[1].imageScale == 1 &&
                      cells[2].imageScale == (type == .mouseEntered ? 1.075 : 1), "incorrect zoom")
        }
        cells[2].performClick(nil)
        show([], name: "two")
        try check(cells.allSatisfy { $0.superview == nil }, "stale thumbnails")
        return result
    default:
        let diff = String(repeating: "+1234567890\n-abcdefg\n", count: 2100)
        var lines = BlockCategory.allCases.enumerated().map { i, category in
            TranscriptLine(id: "category\(i)", role: "assistant", text: "内容\(i)", thinking: nil, category: category)
        }
        lines[0] = TranscriptLine(id: "first", role: "assistant", text: "段首", thinking: "公开摘要")
        show(lines + [answer("```diff\n" + diff + "+旧段")], live: true)
        show(lines + [answer("```diff\n" + diff + "+新段\n```")])
        let expected = doc.string
        try check(expected.contains(diff + "+新段") && !expected.contains("旧段") &&
                  expected.components(separatedBy: "+1234567890").count == 2101, "corrupted diff")
        view.toggleThinking()
        view.layoutSubtreeIfNeeded()
        try check(doc.string.contains("公开摘要") && doc.string.contains("段首"), "missing public summary")
        view.toggleThinking()
        show([], name: "two")
        show(lines + [answer("```diff\n" + diff + "+新段\n```")])
        try check(doc.string == expected, "reconstructed different content")
        return ["文件读取", "文件编辑", "命令执行", "网页与搜索", "任务与计划", "记忆与元数据"].filter { expected.contains($0) }
    }
}
