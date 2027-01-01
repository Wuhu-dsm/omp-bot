import OmpClient
import AppKit
import WebKit
import SwiftUI

@MainActor
func inspectSelectedFiles(_ view: Workspace, root: URL) async throws -> [String] {
    var state = try ShellChecks.state()
    state.selected = "files"
    state.rights = .edit
    view.update(state)
    ShellChecks.resize(view, 1280, 820)
    let editor = view.editor, shelf = editor.attachments, drawer = view.reading.drawer
    let directory = root.appendingPathComponent("隔离 文档", isDirectory: true)
    let foreign = root.appendingPathComponent("另一目录", isDirectory: true)
    for url in [directory, foreign] { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
    func write(_ name: String, _ text: String, to folder: URL? = nil) throws -> URL {
        let url = (folder ?? directory).appendingPathComponent(name)
        try text.write(to: url, atomically: true, encoding: .utf8)
        return url
    }
    let guide = """
    [同批](notes%20one.md) [网页](page.html) [越界](../root.md) [未选](hidden.md) [其他](foreign.md) [另选](later.md)
    仅作示例 〔文档 #2〕
    """
    let html = """
    <title>同批网页</title><script>document.title='执行了脚本'</script>
    <link rel="stylesheet" href="paint.css"><link rel="stylesheet" href="later.css">
    <link rel="stylesheet" href="hidden.css"><link rel="stylesheet" href="foreign.css">
    <link rel="stylesheet" href="../root.css"><body>已打开</body>
    """
    let valid = "body { background: #178239 !important }"
    let forbidden = "body { background: #d03020 !important }"
    let files = try [write("入口 私有.md", guide), write("notes one.md", "原始文档"), write("page.html", html),
                     write("paint.css", valid), write("foreign.md", "不同目录", to: foreign),
                     write("foreign.css", forbidden, to: foreign)]
    _ = try write("hidden.md", "禁止读取")
    _ = try write("hidden.css", forbidden)
    _ = try write("root.css", forbidden, to: root)
    _ = try write("root.md", "上一级", to: root)
    editor.addFiles(files)
    await editor.pendingRead?.value
    editor.addFiles(try [write("later.md", "不同批次"), write("later.css", forbidden)])
    await editor.pendingRead?.value
    _ = try write("notes one.md", "磁盘已更改")
    _ = try write("paint.css", forbidden)
    try check(shelf.items.count == 8 && !shelf.failed, "file selection rejected valid text")
    let items = shelf.items
    guard let page = items[2].previewURL, let css = items[3].previewURL else {
        throw InspectionFailure("selected HTML lost its type and opened as text")
    }
    try check(files.indices.allSatisfy { items[$0].previewURL?.absoluteString.contains(files[$0].lastPathComponent) == false },
              "selected document URL contained filename")
    func open(_ item: DraftAttachment) {
        shelf.open?(item)
        view.layoutSubtreeIfNeeded()
    }
    func follow(_ title: String) throws {
        let pos = (drawer.text.string as NSString).range(of: title)
        guard pos.location != NSNotFound,
              let link = drawer.text.textStorage?.attribute(.link, at: pos.location, effectiveRange: nil)
        else { throw InspectionFailure("missing document link \(title)") }
        drawer.text.clicked(onLink: link, at: pos.location)
        view.layoutSubtreeIfNeeded()
    }
    open(items[2])
    try check(drawer.browser is WKWebView, "selected HTML lost its type and opened as text")
    open(items[0])
    try check(drawer.browser == nil && drawer.text.string.contains("同批"), "Markdown did not open natively")
    let pos = (drawer.text.string as NSString).range(of: "越界")
    try check(pos.location != NSNotFound &&
              drawer.text.textStorage?.attribute(.link, at: pos.location, effectiveRange: nil) == nil, "linked to parent folder")
    for rejected in ["未选", "其他", "另选"] {
        try follow(rejected)
        try check(drawer.text.string.contains("未授权"), "unauthorized sibling \(rejected)")
        open(items[0])
    }
    try follow("同批")
    let native = drawer.text.string
    try check(native == "原始文档", "lost Markdown snapshot")
    open(items[0])
    let tabs = drawer.tabs.numberOfItems
    try follow("网页")
    guard let web = drawer.browser as? WKWebView else { throw InspectionFailure("HTML link skipped WebKit") }
    let deadline = ContinuousClock.now.advanced(by: .seconds(8))
    while web.title == nil || web.isLoading {
        if ContinuousClock.now > deadline { throw InspectionFailure("HTML loading timed out") }
        try await Task.sleep(for: .milliseconds(20))
    }
    let title = web.title ?? ""
    try check(!web.configuration.defaultWebpagePreferences.allowsContentJavaScript &&
              !web.configuration.websiteDataStore.isPersistent && title == "同批网页", "local web session not isolated")
    let snapshot = try await web.takeSnapshot(configuration: nil)
    guard let data = snapshot.tiffRepresentation, let bitmap = NSBitmapImageRep(data: data),
          let sample = bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?.rgba else {
        throw InspectionFailure("missing web preview pixels")
    }
    try check(sample.x < 0.25 && sample.y > 0.4 && sample.z < 0.3, "wrong selected CSS \(sample)")
    try check(drawer.tabs.numberOfItems == tabs && drawer.tabs.itemTitles.allSatisfy { $0.hasPrefix("本地文档") },
              "duplicated a tab or exposed a filename")
    let output = (1...160).map { "FRONT_LEG \($0) = " + String(repeating: "座标 282.0 386.2 ", count: 12) }
        .joined(separator: "\n")
    let marker = (output as NSString).range(of: "FRONT_LEG 120")
    let result = ToolReadingResult(entry: "eval-output", title: "代码执行", output: output,
                                   category: .shellExec, selection: marker)
    let viewport = web.frame
    view.openToolResult(result)
    view.layoutSubtreeIfNeeded()
    let paper = drawer.resultPaper
    try check(drawer.browser === web && web.isHiddenOrHasHiddenAncestor &&
              paper.frame.minX == 24 && paper.frame.minY == 60 && paper.text.string == output &&
              paper.text.selectedRange() == marker && view.window?.firstResponder === paper.text,
              "result hid the command, lost its selection, or recreated the held preview")
    drawer.zoom.performClick(nil)
    try await ShellChecks.frame(view, "reading pane did not expand") { view.enlargement == 1 }
    try check(view.handle(key(53, "")), "full width result ignored Escape")
    try await ShellChecks.frame(view, "Escape did not restore the split") { view.enlargement == 0 }
    try check(drawer.presented && paper.result?.entry == result.entry && paper.text.selectedRange() == marker,
              "restoring the split dismissed or changed the result")
    view.toggleInspector()
    try await ShellChecks.frame(view, "profile did not open beside tool output") { view.drawer == 1 }
    try check(view.profileIsFloating && !paper.isHiddenOrHasHiddenAncestor &&
              paper.result?.entry == result.entry && paper.text.selectedRange() == marker,
              "profile covered or reset the tool output")
    try check(view.handle(key(53, "")), "profile ignored Escape")
    try await ShellChecks.frame(view, "profile remained open") { view.drawer == 0 }
    try check(view.handle(key(53, "")), "tool detail did not return to the preview")
    view.layoutSubtreeIfNeeded()
    try check(drawer.browser === web && !web.isHiddenOrHasHiddenAncestor && web.frame == viewport &&
              web.title == title && drawer.tabs.numberOfItems == tabs && !view.inspector.showingAppearance,
              "back created another preview or displaced the original")

    let done = try JSONDecoder().decode(ToolProgress.self, from: Data(
        #"{"id":"run","conversation":"files","toolCallId":"patch","tool":"edit","summary":"编辑 · 完成","seq":1,"state":"completed"}"#.utf8))
    let failed = try JSONDecoder().decode(ToolProgress.self, from: Data(
        #"{"id":"run","conversation":"files","toolCallId":"failed","tool":"edit","summary":"编辑 · 失败","seq":2,"state":"failed"}"#.utf8))
    let edits = InspectorFeed([
        TranscriptLine(id: "patch", role: "toolResult", text: "修改完成", thinking: nil,
                       operation: ToolRow(done), category: .fileEdit),
        TranscriptLine(id: "failed", role: "toolResult", text: "未写入", thinking: nil,
                       operation: ToolRow(failed), category: .fileEdit)
    ])
    try check(edits.changes.map(\.id) == ["patch"] && edits.results["failed"]?.output == "未写入",
              "failed write reported as a change or lost its result")
    let sources = InspectorFeed(["one", "two"].map {
        TranscriptLine(id: $0, role: "user", text: "", thinking: nil, imageNames: ["同名.png"])
    })
    try check(sources.sources.map(\.entry) == ["one", "two"], "same-name uploads shared a destination")
    try check(!editor.input.string.contains("local://") && !editor.input.string.contains("私有"),
              "leaked file metadata into input")
    let composed = shelf.composed(editor.input.string)
    shelf.expand?(items[0])
    try check(shelf.composed(editor.input.string) == guide + "原始文档" + items.dropFirst(2).compactMap(\.text).joined(),
              "expanded guide substituted its example for the second document")
    shelf.remove?(items[3])
    try check(!drawer.presented && drawer.browser == nil && editor.localText(css) == nil &&
              editor.localText(page.deletingLastPathComponent().appendingPathComponent("paint.css")) == nil,
              "removed resource still accessible")
    open(items[1])
    shelf.items[0].text = "已编辑"
    try check(!drawer.presented, "edited preview still displayed stale content")
    open(items[1])
    let edited = drawer.text.string
    shelf.expand?(items[1])
    let expanded = editor.input.string.hasPrefix(guide + "已编辑") && !editor.input.string.contains(native)
    let unmodified = composed == items.compactMap(\.text).joined()
    try check(unmodified && expanded, "source preserved \(unmodified), expanded latest edit \(expanded)")
    let transfer = shelf.items
    shelf.items = []
    let side = view.aside.create().editor
    side.attachments.items = transfer
    side.replace(transfer.map(\.token).joined())
    side.addFiles([try write("增加.md", "侧问补充")])
    await side.pendingRead?.value
    let ids = side.attachments.items.map(\.id)
    try check(editor.localText(page) == nil && side.localText(page) == html, "document leaked across composers")
    try check(ids.count == transfer.count + 1 && ids.last == 9 && Set(ids).count == ids.count,
              "restored shelf reused a document number \(ids)")
    let first = transfer[0], tail = side.attachments.items.dropFirst().map(\.token).joined()
    let before = "🐱\(first.token) 是示例 ", after = " 另一个 \(first.token)"
    side.input.insertText(before, replacementRange: NSRange(location: 0, length: 0))
    side.input.insertText(after, replacementRange: NSRange(location: side.input.string.utf16.count, length: 0))
    let expected = before + transfer.compactMap(\.text).joined() + "侧问补充" + after
    try check(side.attachments.composed(side.input.string) == expected, "sent a literal copy as an attachment")
    let saved = side.input.string, restored = side.attachments.items
    side.attachments.items = []
    side.replace("其他会话")
    side.attachments.items = restored
    side.replace(saved)
    try check(side.attachments.composed(side.input.string) == expected, "lost attachment on restore")
    try check(side.window?.makeFirstResponder(side.input) == true, "side composer unavailable")
    side.input.setSelectedRange(NSRange(location: 0, length: 0))
    guard let undo = side.input.undoManager else { throw InspectionFailure("side composer lacks undo") }
    undo.beginUndoGrouping()
    side.input.replaceSelection("临时")
    undo.endUndoGrouping()
    undo.undoNestedGroup()
    try check(side.input.string == saved, "undo changed draft")
    try check(side.attachments.composed(saved) == expected, "undo lost document anchor")
    let history = before + first.token + " 来自历史"
    side.recall.prompts = { [.init(text: history)] }
    let pending = side.pasteLocation()
    try check(side.recall.handle(key(126, "\u{f700}"), input: side.input) && side.input.string == history,
              "did not enter prompt history")
    side.input.setSelectedRange(pending.range)
    side.pasteText("历史前发起的读取", at: pending)
    try check(side.attachments.composed(side.input.string) == history && side.attachments.items.isEmpty,
              "history submitted the draft attachment at a matching location")
    side.input.setSelectedRange(NSRange(location: history.utf16.count, length: 0))
    try check(side.recall.handle(key(125, "\u{f701}"), input: side.input), "did not return from prompt history")
    try check(side.input.string == saved && side.attachments.composed(saved) == expected, "history lost document anchor")
    side.attachments.remove?(first)
    try check(side.input.string == before + tail + after, "removed a literal copy")
    side.input.insertText("只剩 \(first.token) 与 \(transfer[1].token)",
                          replacementRange: NSRange(location: 0, length: side.input.string.utf16.count))
    try check(side.attachments.items.isEmpty && side.attachments.composed(side.input.string) == side.input.string,
              "typing a literal reattached a file")
    editor.attachments.items = restored
    editor.replace(saved)
    editor.recall.prompts = { [.init(text: history)] }
    view.openShortcuts(.history)
    try check(view.handle(key(36, "\r")) && editor.input.string == history, "failed to choose a history entry")
    try check(shelf.items.isEmpty && shelf.composed(editor.input.string) == history, "search inherited draft files")
    editor.attachments.items = restored
    editor.replace(saved)
    editor.input.setSelectedRange(NSRange(location: 0, length: 0))
    try check(editor.recall.handle(key(126, "\u{f700}"), input: editor.input), "history reopening failed")
    let parked = editor.recall.draftItems
    editor.replace("另一段草稿")
    shelf.items = parked
    editor.replace(saved)
    try check(shelf.composed(saved) == expected, "switching while reading history lost original attachments")
    editor.input.setSelectedRange(NSRange(location: 0, length: 0))
    try check(editor.recall.handle(key(126, "\u{f700}"), input: editor.input), "cannot recall before submission")
    editor.replace("")
    try check(editor.recall.draftItems.isEmpty && shelf.items.isEmpty, "history submission restored old files")
    return [native, title, edited]
}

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
    func checkResultInk(_ host: NSView) async throws {
        view.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(60))
        guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
            throw InspectionFailure("missing result text pixels")
        }
        host.cacheDisplay(in: host.bounds, to: pixels)
        let scale = CGFloat(pixels.pixelsWide) / host.bounds.width
        let expected = view.look.palette.ink.rgba
        var matches = 0
        for x in 10..<min(Int(host.bounds.width), 155) {
            for y in 0..<Int(host.bounds.height) {
                guard let color = pixels.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale)),
                      color.alphaComponent > 0.8 else { continue }
                let difference = color.rgba - expected
                if (difference * difference).sum() < 0.08 { matches += 1 }
            }
        }
        try check(matches > 24, "results kept their old text color: \(matches)")
    }
    func fallback() throws {
        try check(window.firstResponder === input && input.string == "保留我的草稿" &&
                  input.selectedRange() == selection, "reading focus changed the draft")
    }
    guard let pane = transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = pane.documentView as? TranscriptDocument else { throw InspectionFailure("no transcript") }
    let url = URL(string: "local://selected/guide.md")!
    let other = URL(string: "local://selected/more.md")!
    reader.localText = { $0 == url ? "# 手册\n**内容**\n[下一节](more.md)" : $0 == other ? "# 附录" : nil }
    switch action {
    case "drawer-switch":
        view.update(WorkspaceState(selected: "test", connected: true, rights: .edit))
        let topic = view.aside.create()
        topic.editor.replace("侧边草稿")
        func controls(_ root: NSView) -> [Action] {
            root.subviews.filter { !$0.isHidden }.flatMap { child -> [Action] in
                if let action = child as? Action { return [action] }
                return controls(child)
            }
        }
        func frame(_ label: String, _ drawer: NSView) throws -> NSRect {
            guard let button = controls(drawer).first(where: { $0.accessibilityLabel()?.hasPrefix(label) == true })
            else { throw InspectionFailure("missing \(label) in \(drawer)") }
            return button.convert(button.bounds, to: drawer)
        }
        func zoom(_ pane: NSView) throws {
            guard let button = controls(pane).first(where: { $0.accessibilityLabel()?.hasPrefix("放大") == true }) else {
                throw InspectionFailure("zoom unavailable")
            }
            let original = pane.frame
            button.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(pane.frame.width > original.width && pane.frame.minY >= 44 && !input.isEditable &&
                      button.image != nil && button.accessibilityLabel()?.hasPrefix("还原") == true,
                      "zoom failed to shield composer or expose restore")
            button.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(pane.frame == original && input.isEditable, "restore changed drawer size")
        }
        func checkSurface(_ container: NSView, under target: NSView) throws {
            let rect = target.convert(target.bounds, to: container)
            try check(!target.isHiddenOrHasHiddenAncestor && !rect.isEmpty && container.bounds.contains(rect),
                      "hidden or clipped control " + (target.accessibilityLabel() ?? target.description))
            let panel = (container as? Panel) ?? view.aside.panel
            let hosts = panel.subviews.compactMap { $0 as? DesktopHost }
            try check(hosts.count == 1 && hosts[0].paintedColor?.matches(view.look.palette.stock) == true &&
                      hosts[0].frame.contains(panel.convert(target.bounds, from: target)) &&
                      hosts[0].hitTest(panel.convert(rect.origin, from: container)) == nil,
                      "missing solid backing or blocked control " + (target.accessibilityLabel() ?? target.description))
        }
        for w in [1280, 960, 640] {
            view.look.setTheme(w == 960 ? .light : .dark)
            ShellChecks.resize(view, w, 680)
            view.aside.show(topic)
            view.layoutSubtreeIfNeeded()
            try checkSurface(view.aside.panel, under: view.aside.closeButton)
            for control in [topic.note, topic.save, topic.transfer, topic.copyReply, topic.branch] as [NSView] {
                try checkSurface(topic, under: control)
            }
            let side = view.aside.frame
            let close = try frame("关闭", view.aside)
            view.openReadingURL(url)
            view.layoutSubtreeIfNeeded()
            let drawer = reader.drawer
            try check(view.aside.isHidden && !drawer.isHidden && side == drawer.frame,
                      "switch displaced drawer \(side) / \(drawer.frame)")
            try checkSurface(drawer.panel, under: drawer.tabs)
            try checkSurface(drawer.panel, under: drawer.closeButton)
            let readingClose = try frame("关闭", drawer)
            try check(readingClose == close, "mismatched close controls")
            let readingZoom = try? frame("放大", drawer)
            if w == 1280 {
                guard let readingZoom else { throw InspectionFailure("missing zoom") }
                try check(!close.intersects(readingZoom), "mismatched zoom controls")
                try zoom(drawer)
            } else {
                try check(readingZoom == nil, "compact zoom does nothing")
            }
            if w == 640 { try check(window.firstResponder !== input, "overlay still types in main editor") }
            try check(view.handle(key(53, "")), "reader ignored Esc")
            try check(drawer.isHidden && drawer.text.string.isEmpty && drawer.tabs.numberOfItems == 0,
                      "non-animated dismissal retained contents")
            try fallback()
            view.openReadingURL(url)
            view.aside.show(topic)
            view.layoutSubtreeIfNeeded()
            let sideZoom = try? frame("放大", view.aside)
            try check(drawer.isHidden && sideZoom == readingZoom && window.firstResponder === topic.editor.input,
                      "side chat displaced controls or focus")
            if w == 1280 { try zoom(view.aside) }
            try check(view.handle(key(53, "")), "side chat ignored Esc")
            try fallback()
        }
        ShellChecks.resize(view, 1280, 680)
        view.update(WorkspaceState(selected: "test", connected: true, rights: .edit, focused: true))
        if view.look.animatesControls {
            let drawer = reader.drawer
            func closeHalfway() async throws {
                view.openReadingURL(url)
                try await ShellChecks.frame(view, "reading failed to open") { drawer.alphaValue == 1 }
                try check(view.handle(key(53, "")), "ignored reading Esc during animation")
                try await ShellChecks.frame(view, "no reading exit animation") {
                    !drawer.isHidden && drawer.alphaValue > 0.2 && drawer.alphaValue < 0.9
                }
                try check(drawer.text.string.contains("手册") && !drawer.text.isHiddenOrHasHiddenAncestor &&
                          drawer.tabs.titleOfSelectedItem == "guide.md", "reading faded as an empty panel")
                try check(drawer.hitTest(NSPoint(x: drawer.frame.midX, y: drawer.frame.midY)) == nil,
                          "closing reader intercepted clicks")
                try fallback()
            }
            try await closeHalfway()
            try await ShellChecks.frame(view, "reading failed to close") { drawer.isHidden }
            try check(drawer.text.string.isEmpty && drawer.tabs.numberOfItems == 0, "reader retained closed content")
            try await closeHalfway()
            view.openReadingURL(other)
            try await ShellChecks.frame(view, "reading failed to reopen") { drawer.alphaValue == 1 }
            try check(drawer.tabs.numberOfItems == 1 && drawer.text.string == "附录", "reopened stale content")
            drawer.revoke(other)
            try check(drawer.isHidden && drawer.text.string.isEmpty, "revoked reader remained visible")
            try await closeHalfway()
            view.update(WorkspaceState(selected: "other", connected: true, rights: .edit, focused: true))
            try check(drawer.isHidden && drawer.text.string.isEmpty, "reader leaked to a different conversation")
            view.update(WorkspaceState(selected: "test", connected: true, rights: .edit, focused: true))
            view.openReadingURL(url)
            try await ShellChecks.frame(view, "drawer jumped directly to final size") {
                let progress = reader.drawer.alphaValue
                return progress > 0 && progress < 1
            }
            view.aside.show(topic)
            try await ShellChecks.frame(view, "interrupted drawer did not settle") {
                reader.drawer.isHidden && view.aside.alphaValue == 1
            }
            let target = view.aside.frame.minX
            view.aside.closeButton.performClick(nil)
            try await ShellChecks.frame(view, "closing drawer remained visible") { view.aside.isHidden }
            try fallback()

            view.aside.show(topic)
            try await ShellChecks.frame(view, "side drawer failed to start") { view.aside.alphaValue > 0 }
            let first = view.aside.alphaValue
            usleep(100_000) // A late display callback after the first visible layout.
            try await ShellChecks.frame(view, "side drawer never advanced") { view.aside.alphaValue > first }
            let next = view.aside.alphaValue
            try check(next > 0.08 && next < 0.75 && !view.aside.isHidden &&
                      abs(view.aside.frame.minX - target - 32 * (1 - next)) <= 1,
                      "side drawer skipped middle after missed frames: \(first) to \(next)")
            view.aside.closeButton.performClick(nil)
            try await ShellChecks.frame(view, "side drawer reversal never closed") { view.aside.isHidden }
            try fallback()
        }
        return [topic.editor.input.string, input.string]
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
        var layouts = 0
        let updateMask = transcript.onReadingLayout
        transcript.onReadingLayout = { layouts += 1; updateMask?() }
        show(items, live: true)
        transcript.onReadingLayout = updateMask
        try check(layouts == 0, "offscreen delta laid out unchanged history")
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        try check(anchor != nil && transcript.readingID == anchor && doc.writeSelection(to: board, type: .string),
                  "stream moved a selected anchor")
        let copied = board.string(forType: .string)?.components(separatedBy: "\n\n") ?? []
        try check(copied == (5000...5102).map { "第 \($0) 条" }, "non-contiguous selection")
        items[4999] = .init(id: "id5000", role: "assistant", text: "更新的正文", thinking: nil)
        show(items, live: true)
        try check(doc.string.contains("更新的正文"), "changed visible text skipped layout")
        transcript.returnToTail()
        items[10000] = .init(id: "stream", role: "assistant", text: "新消息继续", thinking: nil)
        show(items, live: true)
        try check(doc.string.contains("新消息继续") && transcript.readingID == nil, "lost live tail")
        return [copied.first!, copied.last!, copied.count]
    case "reader-search":
        var items = (1...35).map { TranscriptLine(id: "a\($0)", role: "assistant", text: "正文\($0)", thinking: nil) }
        items[1] = .init(id: "doc", role: "assistant",
                         text: "# 标题 Cat\n|Cat|返回|\n|---|---|\n[Cat](https://example.org/secret)\n```text\n**Cat**\n```", thinking: nil)
        let art = #"<svg width="80" height="40"><!-- 测试线条 --><rect width="20" height="10"/></svg>"#
        items += [.init(id: "inline", role: "assistant", text: #"\(x^2\)"#, thinking: nil),
                  .init(id: "drawing", role: "assistant", text: "```svg\n\(art)\n```", thinking: nil)]
        show(items)
        view.openReadingSearch("测试线条")
        try await until { reader.search?.busy == false }
        try check(reader.search?.results.isEmpty == true, "hidden SVG source in search")
        try check(view.handle(key(53, "")), "failed to dismiss search")
        guard let source = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "查看 SVG 代码" })
        else { throw InspectionFailure("missing SVG source switch") }
        source.performClick(nil)
        view.layoutSubtreeIfNeeded()
        try check(doc.string.contains("测试线条") && doc.string.contains("x²"), "missing visible source or math")
        try check(view.handle(key(44, "/", .option)), "search shortcut")
        guard let search = reader.search else { throw InspectionFailure("missing reader search") }
        try check(search.scopes.segmentCount == 7, "search scopes")
        try check(search.field.frame.minY < 25 && search.field.focusRingType == .none,
                  "reading field retained the extra title and system focus bezel")
        search.query("测试线条")
        try await until { !search.busy && search.results.count == 1 }
        guard let resultPanel = search.subviews.compactMap({ $0 as? Panel }).first,
              let resultHost = resultPanel.subviews.compactMap({ $0 as? NSHostingView<SearchRows> }).first else {
            throw InspectionFailure("missing result list")
        }
        let original = search.frame
        for size in [NSSize(width: 450, height: 340), original.size] {
            search.setFrameSize(size)
            search.layoutSubtreeIfNeeded()
            try check(search.header.frame.maxY <= resultHost.frame.minY &&
                      resultHost.frame.maxY <= search.scopes.frame.minY &&
                      resultPanel.bounds.contains(search.scopes.frame) && resultHost.frame.height > 80 &&
                      search.scopes.subviews.first?.frame == search.scopes.bounds, "search region clipped or covered")
        }
        try await checkResultInk(resultHost)
        let firstInk = search.field.textColor
        view.look.toggleTheme()
        try check(reader.search === search && search.field.textColor == view.look.palette.ink &&
                  search.field.textColor != firstInk && search.results.count == 1, "open search did not adopt its new theme")
        try await checkResultInk(resultHost)
        view.look.toggleTheme()
        search.query("x²")
        try await until { !search.busy }
        let math = search.results.map(\.text)
        search.query("测试线条")
        try await until { !search.busy }
        let sourceResults = search.results.map(\.text)
        try check(math == ["x²"] && sourceResults == [art], "visible search: \(math), \(sourceResults)")
        search.query("x^2")
        try await until { !search.busy }
        try check(search.results.isEmpty, "matched unrendered TeX")
        search.query("正文")
        search.query("secret")
        try await until { !search.busy }
        try check(search.results.isEmpty, "leaked a target or stale query")
        let accept = key(36, "\r", .control)
        try check(window.performKeyEquivalent(with: accept) && reader.search === search,
                  "empty search let Ctrl+Return reach another AppKit command")
        search.query("cat")
        try await until { !search.busy }
        let matches = search.results.map(\.text)
        for (scope, count) in [(1, 4), (2, 0), (3, 1), (4, 0), (5, 4), (6, 0), (0, 4)] {
            search.scopes.select(scope)
            try await until { !search.busy }
            try check(search.results.count == count && search.field.currentEditor() != nil,
                      "scope \(scope) returned \(search.results.count) results or lost focus")
        }
        try check(view.handle(key(125, "", [])) && transcript.readingID != nil, "preview did not move")
        let selected = doc.selectedRange()
        try check(view.handle(key(125, "")) && doc.selectedRange().location > selected.location,
                  "second match incorrectly jumped back to first occurrence")
        try check(view.handle(key(53, "")) && transcript.readingID == nil, "cancel did not restore")
        try fallback()
        let ref = "session://409fe8fa-b877-4124-b16a-aaf15ec3c5d8", before = "同名讨论\n这里是 "
        let chip = PromptChip(range: NSRange(location: before.utf16.count, length: ref.utf16.count),
                              label: "〔引用 #1〕", reference: PromptReference(kind: "chat", title: "同名讨论"))
        items.append(.init(id: "ref", role: "user", text: before + ref, thinking: nil, chips: [chip]))
        show(items)
        view.openReadingSearch("409fe8fa")
        try await until { reader.search?.busy == false }
        try check(reader.search?.results.isEmpty == true, "reference ID leaked into search")
        reader.search?.query("讨论")
        try await until { reader.search?.busy == false }
        try check(reader.search?.results.map(\.text) == ["同名讨论", "这里是 同名讨论"], "wrong reference snippets")
        for value in ["讨论", ref] {
            try check(view.handle(key(125, "")), "missing search result")
            let board = NSPasteboard.withUniqueName()
            defer { board.releaseGlobally() }
            try check(doc.writeSelection(to: board, type: .string) && board.string(forType: .string) == value,
                      "wrong source range for selected title")
        }
        try check(view.handle(key(53, "")), "failed to dismiss reference search")
        view.openReadingSearch("新消息")
        items.append(.init(id: "new", role: "assistant", text: "新消息", thinking: nil))
        show(items, live: true)
        try await until { reader.search?.results.count == 1 }
        _ = window.performKeyEquivalent(with: key(36, "\r", [.control, .shift]))
        try check(reader.search != nil, "extra modifier accepted a search result")
        guard let fieldEditor = reader.search?.field.currentEditor() as? NSTextView else {
            throw InspectionFailure("missing search editor focus")
        }
        fieldEditor.setMarkedText("pinyin", selectedRange: NSRange(location: 6, length: 0),
                                  replacementRange: NSRange(location: NSNotFound, length: 0))
        try check(fieldEditor.hasMarkedText(), "missing search composition")
        _ = window.performKeyEquivalent(with: accept)
        try check(reader.search != nil, "search accepted a result during input composition")
        fieldEditor.unmarkText()
        reader.search?.query("新消息")
        try await until { reader.search?.results.count == 1 }
        try check(window.performKeyEquivalent(with: accept) && reader.search == nil,
                  "native Ctrl+Return did not accept the search result")
        try fallback()
        _ = window.performKeyEquivalent(with: accept)
        try fallback()
        let completed = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"visible","conversation":"test","seq":1,"state":"completed"}"#.utf8))
        view.list([completed], titles: ["test": "湖畔剪影"])
        view.openShortcuts(.sessions)
        guard let picker = view.shortcuts,
              let panel = picker.subviews.compactMap({ $0 as? Panel }).first,
              let sessionHost = panel.subviews.compactMap({ $0 as? NSHostingView<ShortcutRows> }).first else {
            throw InspectionFailure("missing session results")
        }
        try await checkResultInk(sessionHost)
        view.look.toggleTheme()
        try await checkResultInk(sessionHost)
        try check(view.shortcuts === picker && picker.search.textColor == view.look.palette.ink,
                  "switching theme replaced the session picker or kept old search ink")
        view.look.toggleTheme()
        view.closeShortcuts()
        try fallback()
        return matches
    case "reader-links":
        show([.init(id: "a", role: "assistant", text: "[用法](\(url)) [附录](\(other))", thinking: nil)])
        try check(view.handle(key(31, "o", .option)) && view.handle(key(0, "a")), "history hint shortcut")
        view.layoutSubtreeIfNeeded()
        let drawer = reader.drawer
        try check(!drawer.isHidden && drawer.frame.minX >= transcript.frame.maxX && drawer.frame.width >= 320 &&
                  drawer.text.string.contains("手册"), "native preview overlapped transcript")
        let outline = drawer.tabs.superview?.subviews.compactMap { $0 as? NSPopUpButton }
            .first { $0 !== drawer.tabs }
        try check(outline?.isHidden == false && outline?.itemTitles == ["目录", "手册"],
                  "missing book-weight heading from outline: \(String(describing: outline?.itemTitles))")
        func checkSurface(_ surface: NSView) throws {
            guard let panel = surface.subviews.compactMap({ $0 as? Panel }).first,
                  let host = panel.subviews.compactMap({ $0 as? DesktopHost }).first else {
                throw InspectionFailure("missing drawer finish")
            }
            try check(host.frame == panel.bounds && host.paintedColor?.matches(view.look.palette.stock) == true,
                      "drawer base color did not follow appearance")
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
        func checkOverlay(_ panel: NSView) throws {
            try check(panel.frame.minY >= 66 && panel.frame.maxY == view.status.frame.minY &&
                      panel.frame.minX == 0 && panel.frame.maxX == view.bounds.maxX,
                      "narrow drawer clipped title, status or window edge: \(panel.frame) in \(view.bounds)")
        }
        try checkOverlay(drawer)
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
        try checkOverlay(view.aside)
        view.aside.close()
        return [start, end]
    default:
        view.update(WorkspaceState(selected: "test", connected: true, rights: .edit, focused: true))
        let source = URL(string: "local://selected/page.html")!
        var requests = [URL]()
        let style = URL(string: "local://selected/theme.css")!
        reader.localText = { resource in
            requests.append(resource)
            if resource == style { return "body { background: green }" }
            guard resource == source else { return nil }
            return """
            <title>静态页</title><script>document.title='不可执行'</script>
            <link rel="stylesheet" href="theme.css">
            <link rel="stylesheet" href="local://other/denied.css">
            <body>本地网页</body>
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
        try check(browser?.isHidden == true && browser?.underPageBackgroundColor.alphaComponent == 0,
                  "uncommitted web page obscured drawer content")
        try await until { browser?.title == "静态页" && browser?.isLoading == false }
        try check(requests.contains(style) && requests.allSatisfy { $0 == source || $0 == style },
                  "local stylesheet missing or unauthorized resource exposed")
        let facts: [Any] = [browser?.title ?? "", browser?.configuration.websiteDataStore.isPersistent ?? true,
                            browser?.configuration.defaultWebpagePreferences.allowsContentJavaScript ?? true]
        let drawer = reader.drawer
        func showsPage() -> Bool {
            let point = NSRect(x: drawer.bounds.midX, y: drawer.bounds.midY, width: 1, height: 1)
            guard let pixels = drawer.panel.bitmapImageRepForCachingDisplay(in: point) else { return false }
            drawer.panel.cacheDisplay(in: point, to: pixels)
            guard let sample = pixels.colorAt(x: 0, y: 0)?.rgba else { return false }
            return sample.y > sample.x + 0.25 && sample.y > sample.z + 0.25
        }
        try await ShellChecks.frame(view, "preview never painted its style") { drawer.alphaValue == 1 && showsPage() }
        let requestCount = requests.count
        view.look.toggleTheme()
        view.layoutSubtreeIfNeeded()
        try check(browser === drawer.browser && browser?.isHidden == false && requests.count == requestCount,
                  "theme switch replaced the loaded page")
        try check(view.handle(key(53, "")) && drawer.browser == nil && browser?.superview == nil, "preview dismissal")
        if view.look.animatesControls {
            try await ShellChecks.frame(view, "missing preview transition") {
                !drawer.isHidden && drawer.alphaValue > 0.2 && drawer.alphaValue < 0.85
            }
            try check(showsPage(), "preview lost the painted page on exit")
        }
        try await ShellChecks.frame(view, "browser survived dismissal") { drawer.isHidden && browser == nil }
        try check(drawer.tabs.numberOfItems == 0 && !showsPage(), "stale preview after dismissal")
        return facts
    }
}
