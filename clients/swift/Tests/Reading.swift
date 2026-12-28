import OmpClient
import AppKit
import WebKit

@MainActor
func inspectReading(_ action: String, _ view: Workspace) async throws -> Any {
    guard let window = view.window else { throw InspectionFailure("missing window") }
    view.update(WorkspaceState(selected: "test", rights: .edit))
    view.layoutSubtreeIfNeeded()
    let input = view.editor.input
    view.editor.replace("保留我的草稿")
    window.makeFirstResponder(input)
    let selection = NSRange(location: 2, length: 2)
    input.setSelectedRange(selection)
    let transcript = view.transcript
    let reader = view.reading
    func show(_ items: [TranscriptLine], live: Bool = false) {
        transcript.render(items, conversation: "test", streamingID: live ? items.last?.id : nil)
        view.layoutSubtreeIfNeeded()
    }
    func until(_ predicate: () -> Bool) async throws {
        let timeout = ContinuousClock.now.advanced(by: .seconds(6))
        while !predicate() {
            if ContinuousClock.now >= timeout { throw InspectionFailure("reading action timed out") }
            try await Task.sleep(for: .milliseconds(15))
        }
    }
    func fallback() throws {
        try check(window.firstResponder === input && input.string == "保留我的草稿" &&
                  input.selectedRange() == selection, "reading focus changed the draft")
    }
    guard let pane = transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = pane.documentView as? TranscriptDocument else { throw InspectionFailure("no transcript") }
    let url = URL(string: "local://selected/guide.md")!
    let other = URL(string: "local://selected/more.md")!
    reader.localText = { $0 == url ? "# 手册\n[下一节](more.md)" : $0 == other ? "# 附录" : nil }
    switch action {
    case "history-window":
        var items = (1...10000).map { TranscriptLine(id: "id\($0)", role: "assistant", text: "第 \($0) 条", thinking: nil) }
        show(items)
        try check(doc.blocks.count < 1000 && doc.string.contains("第 10000 条"), "unbounded layout")
        transcript.reveal("id1")
        try check(doc.string.contains("第 1 条"), "missing head")
        transcript.reveal("id5000")
        let first = (doc.string as NSString).range(of: "第 5000 条")
        let last = (doc.string as NSString).range(of: "第 5102 条")
        try check(first.location != NSNotFound && last.location != NSNotFound, "window too short for selection")
        doc.setSelectedRange(NSUnionRange(first, last))
        pane.contentView.scroll(to: NSPoint(x: 0, y: pane.documentVisibleRect.minY + 102))
        pane.reflectScrolledClipView(pane.contentView)
        let anchor = transcript.readingID
        items.append(.init(id: "stream", role: "assistant", text: "新消息", thinking: nil))
        show(items, live: true)
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        try check(anchor != nil && transcript.readingID == anchor && doc.writeSelection(to: board, type: .string),
                  "stream moved a selected anchor")
        let copied = board.string(forType: .string)?.components(separatedBy: "\n\n") ?? []
        try check(copied == (5000...5102).map { "第 \($0) 条" }, "non-contiguous selection")
        transcript.returnToTail()
        items[10000] = .init(id: "stream", role: "assistant", text: "新消息继续", thinking: nil)
        show(items, live: true)
        try check(doc.string.contains("新消息继续") && transcript.readingID == nil, "lost live tail")
        return [copied.first!, copied.last!, copied.count]
    case "reader-search":
        var items = (1...35).map { TranscriptLine(id: "a\($0)", role: "assistant", text: "正文\($0)", thinking: nil) }
        items[1] = .init(id: "doc", role: "assistant",
                         text: "# 标题 Cat\n|Cat|返回|\n|---|---|\n[Cat](https://example.org/secret)\n```text\n**Cat**\n```", thinking: nil)
        show(items)
        try check(view.handle(key(44, "/", .option)), "search shortcut")
        guard let search = reader.search else { throw InspectionFailure("missing reader search") }
        try check(search.scopes.segmentCount == 7, "search scopes")
        search.query("正文")
        search.query("secret")
        try await until { !search.busy }
        try check(search.results.isEmpty, "leaked a target or stale query")
        search.query("cat")
        try await until { !search.busy }
        let matches = search.results.map(\.text)
        try check(view.handle(key(125, "", [])) && transcript.readingID != nil, "preview did not move")
        let selected = doc.selectedRange()
        try check(view.handle(key(125, "")) && doc.selectedRange().location > selected.location,
                  "second match incorrectly jumped back to first occurrence")
        try check(view.handle(key(53, "")) && transcript.readingID == nil, "cancel did not restore")
        try fallback()
        view.openReadingSearch("新消息")
        items.append(.init(id: "new", role: "assistant", text: "新消息", thinking: nil))
        show(items, live: true)
        try await until { reader.search?.results.count == 1 }
        try check(view.handle(key(36, "\r", .control)) && reader.search == nil, "failed to accept result")
        try fallback()
        return matches
    case "reader-links":
        show([.init(id: "a", role: "assistant", text: "[用法](\(url)) [附录](\(other))", thinking: nil)])
        try check(view.handle(key(31, "o", .option)) && view.handle(key(0, "a")), "history hint shortcut")
        view.layoutSubtreeIfNeeded()
        let drawer = reader.drawer
        try check(!drawer.isHidden && drawer.frame.minX >= transcript.frame.maxX && drawer.frame.width >= 320 &&
                  drawer.text.string.contains("手册"), "native preview overlapped transcript")
        func checkSurface(_ surface: NSView) throws {
            guard let panel = surface.subviews.compactMap({ $0 as? Panel }).first,
                  let shade = panel.subviews.compactMap({ $0 as? Wash }).first,
                  let fill = shade.gradient.backgroundColor.flatMap({ NSColor(cgColor: $0) }) else {
                throw InspectionFailure("missing drawer finish")
            }
            let expected = view.look.palette.chrome.rgba
            let actual = fill.rgba
            try check(abs(expected.x - actual.x) + abs(expected.y - actual.y) + abs(expected.z - actual.z) < 0.05,
                      "drawer still uses old theme")
        }
        let range = NSRange(location: 0, length: 2)
        drawer.text.setSelectedRange(range)
        for _ in 0..<2 {
            view.look.toggleTheme()
            view.layoutSubtreeIfNeeded()
            try checkSurface(drawer)
            try checkSurface(view.aside)
            let color = drawer.text.textStorage?.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor
            try check(color?.rgba == view.look.palette.ink.rgba && drawer.text.selectedRange() == range,
                      "drawer content did not follow theme or lost selection")
        }
        let start = drawer.text.string.components(separatedBy: "\n").first ?? ""
        let pos = (drawer.text.string as NSString).range(of: "下一节")
        guard pos.location != NSNotFound, let link = drawer.text.textStorage?.attribute(.link, at: pos.location, effectiveRange: nil)
        else { throw InspectionFailure("lost relative link") }
        drawer.text.clicked(onLink: link, at: pos.location)
        view.layoutSubtreeIfNeeded()
        try check(drawer.tabs.numberOfItems == 2 && drawer.text.string == "附录", "missing tab")
        let end = drawer.text.string
        ShellChecks.resize(view, 640, 480)
        try check(drawer.frame.width > 600 && drawer.frame.minY >= 66 && drawer.frame.minX > 0,
                  "narrow preview clipped title bar")
        let paste = URL(string: "local://paste/" + UUID().uuidString)!
        reader.localText = { $0 == paste ? "正文" : nil }
        view.openReadingURL(paste)
        try check(drawer.tabs.titleOfSelectedItem?.contains("粘贴文本") == true &&
                  !drawer.tabs.title.contains(paste.lastPathComponent), "exposed paste identifier")
        view.openReadingURL(URL(string: "local://selected/missing.md")!)
        try check(!drawer.text.string.contains("附录") && drawer.text.string.contains("未授权"), "stale authorization")
        try check(view.handle(key(53, "")), "drawer dismissal")
        try fallback()
        view.aside.overview()
        view.layoutSubtreeIfNeeded()
        try check(view.aside.frame.minY >= 66 && view.aside.frame.minX > 0, "side question hides title bar")
        view.aside.close()
        return [start, end]
    default:
        let source = URL(string: "local://selected/page.html")!
        var requests = [URL]()
        let style = URL(string: "local://selected/theme.css")!
        reader.localText = { resource in
            requests.append(resource)
            if resource == style { return "body { color: green }" }
            guard resource == source else { return nil }
            return """
            <title>静态页</title><script>document.title='不可执行'</script>
            <link rel="stylesheet" href="theme.css">
            <link rel="stylesheet" href="local://other/denied.css">
            """
        }
        try check(!PreviewPolicy.accept(URL(string: "file:///outside")!) &&
                  !PreviewPolicy.accept(URL(string: "https://user:pass@example.org/")!) &&
                  !PreviewPolicy.accept(URL(string: "javascript:alert(1)")!), "unsafe navigation")
        try check(!PreviewPolicy.relative("../outside", to: source) &&
                  !PreviewPolicy.relative("//other/page.html", to: source) &&
                  PreviewPolicy.relative("guide.md", to: source), "escaped document folder")
        view.openReadingURL(source)
        view.layoutSubtreeIfNeeded()
        let browserRef = NSHashTable<WKWebView>.weakObjects()
        if let browser = reader.drawer.browser as? WKWebView { browserRef.add(browser) }
        var browser: WKWebView? { browserRef.anyObject }
        try await until { browser?.title == "静态页" && browser?.isLoading == false }
        try check(requests.contains(style) && requests.allSatisfy { $0 == source || $0 == style },
                  "local stylesheet missing or unauthorized resource exposed")
        let facts: [Any] = [browser?.title ?? "", browser?.configuration.websiteDataStore.isPersistent ?? true,
                            browser?.configuration.defaultWebpagePreferences.allowsContentJavaScript ?? true]
        try check(view.handle(key(53, "")), "preview dismissal")
        try await until { browser == nil }
        return facts
    }
}
