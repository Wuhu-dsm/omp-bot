import AppKit
import OmpClient

@MainActor
func inspectProjectReading(_ body: Workspace, root: URL) async throws -> [Any] {
    guard let window = body.window else { throw InspectionFailure("missing window") }
    let transcript = body.transcript, reader = body.reading, input = body.editor.input
    var state = try ShellChecks.state()
    state.rights = .edit
    state.selected = "inspect"
    state.focused = true
    body.update(state)
    body.editor.replace("要保留的草稿")
    let cursor = NSRange(location: 2, length: 2)
    try check(window.makeFirstResponder(input), "editor focus")
    input.setSelectedRange(cursor)
    let photos = try (0..<3).map { try Data(contentsOf: root.appendingPathComponent("page-\($0).png")) }
    let markdown = #"""
    项目定位点 $x^2$
    ```chart
    [2,5,3]
    ```
    ```mermaid
    unsupportedFeature A ==> B
    ```
    $$\sqrt{X}+\unsupported{Y}$$
    """#
    var lines = (0..<70).map { TranscriptLine(id: "m\($0)", role: "assistant", text: "记录 \($0)", thinking: nil) }
    lines[25] = TranscriptLine(id: "focus", role: "assistant", text: markdown, thinking: "未展开摘要", images: photos)
    var opened = [Int]()
    transcript.onImage = { list, index in if list == photos { opened.append(index) } }
    transcript.render(lines, conversation: state.selected, streamingID: nil)
    body.layoutSubtreeIfNeeded()
    let doc = try projectChild(transcript, TranscriptDocument.self)
    transcript.reveal("focus", matching: "项目定位点")
    let copied = try projectCopy(doc)
    try check(copied.contains("项目定位点 x²") && copied.contains("unsupportedFeature A ==> B") &&
              copied.contains(#"\sqrt{X}+\unsupported{Y}"#) && !copied.contains("未展开摘要") &&
              !copied.contains("[2,5,3]"), "wrong rendered or fallback copy")
    let source = URL(string: "local://project/index.md")!, other = URL(string: "local://project/detail.md")!
    reader.localText = { url in url == source ? "# 项目手册\n材料一" : url == other ? "# 最新手册\n材料二" : nil }
    var widths = [Int]()
    for size in [(1160, 760), (640, 480)] {
        ShellChecks.resize(body, size.0, size.1)
        if size.0 == 640 { body.look.toggleTheme() }
        transcript.reveal("focus", matching: "项目定位点")
        let chart = doc.subviews.compactMap { $0 as? NSImageView }.first { $0.accessibilityLabel() == "图表" }
        let cells = doc.subviews.compactMap { $0 as? TranscriptThumbnail }.sorted { $0.frame.minX < $1.frame.minX }
        try check(chart?.image?.isValid == true && cells.count == 3 &&
                  cells.allSatisfy { doc.bounds.contains($0.frame) }, "chart missing or image group clipped")
        cells[2].performClick(nil)
        transcript.reveal("focus", matching: "项目定位点")
        let anchor = transcript.readingID
        try check(anchor != nil, "missing reading anchor")
        reader.start("项目定位点")
        guard let search = reader.search else { throw InspectionFailure("missing search") }
        try await wait { !search.busy }
        try check(search.results.count == 1, "missing live search result")
        search.query("没有这样的结果")
        _ = body.handle(key(36, "\r"))
        try await wait { !search.busy }
        try check(reader.search === search && search.results.isEmpty, "stale search result activated")
        search.query("x²")
        let dark = body.look.isDark
        body.look.toggleTheme()
        try await wait { !search.busy }
        try check(reader.search === search && dark != body.look.isDark && search.field.textColor == body.look.palette.ink &&
                  search.results.count == 1, "search lost scope, hit or appearance")
        reader.close()
        try check(window.firstResponder === input && input.selectedRange() == cursor && transcript.readingID == anchor,
                  "search lost reading position or draft focus")
        let drawer = reader.drawer
        body.openReadingURL(source)
        try await ShellChecks.frame(body, "document failed to open") { drawer.alphaValue == 1 }
        let selected = (drawer.text.string as NSString).range(of: "材料一")
        try check(selected.location != NSNotFound, "project document missing")
        drawer.text.setSelectedRange(selected)
        body.look.toggleTheme()
        body.layoutSubtreeIfNeeded()
        let ink = drawer.text.textStorage?.attribute(.foregroundColor, at: selected.location, effectiveRange: nil) as? NSColor
        try check(ink?.rgba == body.look.palette.ink.rgba && drawer.text.selectedRange() == selected &&
                  body.bounds.contains(drawer.frame), "reader theme or selection not retained")
        reader.close()
        if body.look.animatesControls {
            try await ShellChecks.frame(body, "drawer skipped reverse motion") { (0.2...0.9).contains(drawer.alphaValue) }
            try check(drawer.hitTest(NSPoint(x: drawer.frame.midX, y: drawer.frame.midY)) == nil,
                      "closing drawer stole input")
        }
        body.openReadingURL(other)
        try await ShellChecks.frame(body, "reversed drawer stalled") { drawer.alphaValue == 1 && drawer.presented }
        try check(drawer.text.string.contains("材料二") && !drawer.text.string.contains("材料一"), "old page reused")
        reader.close()
        try await ShellChecks.frame(body, "reader still visible") { drawer.isHidden }
        try check(window.firstResponder === input && input.string == "要保留的草稿" && input.selectedRange() == cursor,
                  "drawer lost draft selection")
        transcript.reveal("focus", matching: "项目定位点")
        lines.append(TranscriptLine(id: "later-\(size.0)", role: "assistant", text: "流式增量", thinking: nil))
        transcript.render(lines, conversation: state.selected, streamingID: lines.last?.id)
        body.layoutSubtreeIfNeeded()
        try check(transcript.readingID == anchor, "stream moved the reader")
        widths.append(Int(body.bounds.width))
    }
    let connection = body.connectionLine
    let run = try JSONDecoder().decode(Run.self, from: Data(
        #"{"id":"step","conversation":"inspect","seq":1,"state":"running"}"#.utf8))
    let start = ContinuousClock.now
    var delayed = [Bool]()
    for (seconds, sequence) in [(0, 1), (59, 1), (60, 1), (61, 2), (120, 2), (121, 2)] {
        connection.update(run, bytes: 9, sequence: sequence, now: start.advanced(by: .seconds(seconds)))
        delayed.append(!connection.isHidden)
    }
    connection.update(nil, bytes: 0)
    try check(connection.isHidden && connection.title.stringValue.isEmpty, "stale progress")
    return [widths, opened, delayed]
}


@MainActor
private final class MenuProbe: NSObject, WindowMenuTarget {
    var events = [String]()
    var onWorkspace: (() -> Void)?
    func another() { events.append("window") }
    func openWorkspace() { events.append("project"); onWorkspace?() }
    func stop() { events.append("stop") }
    func show() { events.append("show") }
    func service() { events.append("service") }
    func sideChat() { events.append("side") }
}

@MainActor
func inspectProjectShell(_ body: Workspace, root: URL) async throws -> [Any] {
    guard let window = body.window, !window.isVisible else { throw InspectionFailure("not offscreen") }
    let input = body.editor.input, editor = body.editor
    let space = root.appendingPathComponent("workspace", isDirectory: true)
    try FileManager.default.createDirectory(at: space, withIntermediateDirectories: true)
    let launch = try ServiceLaunch(root: root, workspace: space)
    var calls = [URL]()
    body.bindWorkspacePicker(launch, choose: { _, directory, finish in
        calls.append(directory)
        finish(nil)
    }) { _ in calls.append(root) }
    let target = MenuProbe()
    target.onWorkspace = body.sidebar.onWorkspace
    let menus = WindowMenus(target)
    let title = "打开工作区…"
    try check(menus.main.item(withTitle: title)?.keyEquivalent == "o" &&
              menus.bar.items.map(\.submenu) == [menus.main, menus.edit, menus.window] &&
              menus.edit.items.filter { !$0.isSeparatorItem }.map(\.keyEquivalent) == ["z", "Z", "x", "c", "v", "a"] &&
              menus.tray.items.filter { !$0.isSeparatorItem }.map(\.title) ==
                 ["显示主窗口", "新建窗口", "停止后台服务…", "退出"], "menu or tray routes changed")
    var state = try ShellChecks.state()
    state.focused = true
    body.update(state)
    ShellChecks.resize(body, 1160, 760)
    try check(!editor.send.isEnabled && !body.cat.isHidden && !body.strip.more.isHiddenOrHasHiddenAncestor &&
              body.sidebar.optionsMenu().item(withTitle: "查看用量")?.action != nil &&
              body.status.usageButton.toolTip?.contains("loopback") == true, "welcome controls")
    try check(window.makeFirstResponder(input), "welcome focus")
    let motion = body.look.motion
    if motion { body.look.toggleMotion() }
    try check(editor.sendVisible && editor.sendPresentation == .send && !editor.send.isEnabled,
              "empty composer lost its inactive send button")
    editor.replace("编辑草稿")
    body.layoutSubtreeIfNeeded()
    try check(editor.sendVisible && editor.sendPresentation == .send, "send did not appear")
    try ShellChecks.checkHover(editor.send)
    if motion { body.look.toggleMotion() }
    for type in [NSEvent.EventType.mouseEntered, .mouseExited] {
        guard let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0,
              windowNumber: window.windowNumber, context: nil, eventNumber: 1, trackingNumber: 0, userData: nil)
        else { throw InspectionFailure("missing pointer event") }
        if type == .mouseEntered { editor.send.mouseEntered(with: event) } else { editor.send.mouseExited(with: event) }
        try await ShellChecks.frame(body, "animated hover did not settle") {
            editor.send.rollover == (type == .mouseEntered ? 1 : 0)
        }
    }
    let cursor = NSRange(location: 2, length: 0)
    input.setSelectedRange(cursor)
    menus.main.performActionForItem(at: menus.main.indexOfItem(withTitle: title))
    menus.window.performActionForItem(at: menus.window.indexOfItem(withTitle: "会话与服务"))
    menus.tray.performActionForItem(at: menus.tray.indexOfItem(withTitle: "新建窗口"))
    try check(calls == [space] && target.events == ["project", "service", "window"] &&
              window.firstResponder === input && input.selectedRange() == cursor, "menu action lost focus")
    func indicator(_ stage: Int = #line) throws {
        if #available(macOS 14.0, *) {
            // AppKit can give a zero-width insertion range to the blinking indicator.
            let bars = input.subviews.compactMap { $0 as? NSTextInsertionIndicator }
            let range = input.firstRect(forCharacterRange: cursor, actualRange: nil)
            let origin = input.convert(window.convertFromScreen(range), from: nil)
            try check(bars.count == 1 && bars[0].displayMode != .hidden &&
                      !bars[0].isHiddenOrHasHiddenAncestor && bars[0].frame.height > 0 &&
                      abs(bars[0].frame.minX - origin.minX) < 1 && input.selectedRange() == cursor &&
                      window.firstResponder === input, "indicator \(stage) actual \(bars.map(\.frame)) caret \(origin)")
        }
    }
    try indicator()
    if body.look.animatesControls {
        let open = body.sidebar.frame.maxX
        try check(body.handle(key(11, "b", .command)), "sidebar shortcut")
        try await ShellChecks.frame(body, "no partial panel") { (79..<(open - 1)).contains(body.sidebar.frame.maxX) }
        let midpoint = body.sidebar.frame.maxX
        body.toggleSidebar()
        body.layoutSubtreeIfNeeded()
        try check(abs(body.sidebar.frame.maxX - midpoint) <= 1, "reversal skipped the displayed edge")
        try await ShellChecks.frame(body, "panel did not return") { body.sidebar.frame.maxX == open }
        try indicator()
    }
    if body.look.motion { body.look.toggleMotion() }
    body.toggleSidebar()
    body.layoutSubtreeIfNeeded()
    try check(body.sidebar.isHidden && body.rail.frame.maxX == 78 && abs(body.editor.frame.midX - body.bounds.midX - 39) <= 1, "motion-disabled panel remained")
    ShellChecks.resize(body, 640, 480)
    body.toggleSidebar()
    body.layoutSubtreeIfNeeded()
    try check(editor.covered && !editor.send.isEnabled && window.firstResponder !== input,
              "covered draft still accepts actions")
    try check(body.handle(key(53, "")), "narrow panel missed Escape")
    body.layoutSubtreeIfNeeded()
    try check(!editor.covered && window.firstResponder === input && input.selectedRange() == cursor &&
              input.string == "编辑草稿", "narrow panel lost draft caret")
    try indicator()
    var decisions = [Choice]()
    body.card.onChoice = { decisions.append($0) }
    state.selected = "project"
    state.rights = .edit
    state.canSend = false
    state.approval = .approve(token: "attempt", description: "写入项目说明")
    state.canApprove = true
    body.update(state)
    body.layoutSubtreeIfNeeded()
    guard let button = body.card.buttons.first, button.isEnabled else {
        throw InspectionFailure("approved action unavailable before blur")
    }
    state.focused = false
    state.canApprove = false
    body.update(state)
    _ = body.handle(key(36, "\r", .control))
    button.performClick(nil)
    try check(!button.isEnabled && decisions.isEmpty && !editor.send.isEnabled, "blur allowed approval")
    state.focused = true
    body.update(state)
    _ = body.handle(key(36, "\r", .control))
    try check(decisions.isEmpty, "return inherited approval")
    state.canApprove = true
    body.update(state)
    try check(body.handle(key(36, "\r", .control)) && decisions == [.respond(.once, "attempt")],
              "restored action lost authority or duplicated")
    return [target.events, calls.count, input.string, decisions.count, Int(body.bounds.width)]
}
