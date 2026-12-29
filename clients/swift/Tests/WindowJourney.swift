import AppKit
import OmpClient

@MainActor
func wait(_ line: Int = #line, until ready: () -> Bool) async throws {
    let deadline = ContinuousClock.now.advanced(by: .seconds(10))
    while !ready() {
        if ContinuousClock.now > deadline { throw InspectionFailure("timeout", line: line) }
        try await Task.sleep(for: .milliseconds(10))
    }
}

@MainActor
private func enter(_ client: ChatWindow, _ text: String) throws {
    let editor = client.body.editor
    try check(editor.input.isEditable && editor.input.string.isEmpty, "editor not ready")
    editor.input.insertText(text, replacementRange: editor.input.selectedRange())
    try check(editor.send.isEnabled && !editor.interruptible, "not ready to send")
    editor.input.keyDown(with: key(36, "\r"))
}

@MainActor
func journey(_ action: String, root: URL, assets: URL) async throws -> Any {
    if action == "request-stop" {
        let requester = DesktopSession()
        try await requester.connect(root: root)
        defer { requester.disconnect() }
        let count = try await requester.stopService()
        try check(requester.connected && requester.service?.stopping == true, "requester missed stopping state")
        return ["active": count]
    }
    func window(prepare: @escaping () async throws -> Void = {}) async throws -> ChatWindow {
        let preferences = DesktopDefaults(root: root)
        let look = try DesktopAppearance(directory: assets, defaults: preferences)
        let client = ChatWindow(look: look, root: root, defaults: preferences,
                                workspace: root.appendingPathComponent("workspace"), branch: "测试", prepare: prepare)
        try await client.open()
        return client
    }
    if action == "drain" {
        var starts = 0, manual = false
        let first = try await window {
            starts += 1
            guard manual else { return }
            let launch = root.appendingPathComponent("manual-launch")
            try Data().write(to: launch)
            try await wait { !FileManager.default.fileExists(atPath: launch.path) }
        }
        defer { first.window.close() }
        let session = first.session
        session.connection?.close()
        try await wait { starts == 2 && session.canSend }
        try await session.select(nil)
        var draining = false
        let changed = session.onChange
        session.onChange = { [weak first] in
            changed?()
            if let view = first?.body, view.state.connected, view.state.service?.active == 1,
               !view.state.canSend, view.status.memory.value.contains("宿主 正在停止"),
               view.state.placeholder == "服务正在停止…" { draining = true }
        }
        try enter(first, "V5_HOLD17")
        try await wait { !session.connected }
        try await Task.sleep(for: .milliseconds(650))
        try check(starts == 2 && !session.connected, "automatic restart after explicit stop, prepares \(starts)")
        try check(draining, "stop accepted before work drained without a stopping state")
        try check(first.body.error.text.stringValue.contains("重新连接"), "missing manual restart guidance")
        manual = true
        first.body.onRetry?()
        try await wait { session.canSend && session.active?.state == .completed }
        try check(starts == 3, "manual restart count")
        return ["restored": session.snapshot.items.map(\.text)]
    }
    let first = try await window()
    defer { first.window.close() }
    if action == "queue-window" { return try await queueJourney(first, root: root) }
    if action == "queue-reopen" { return try await queueReopen(first, root: root) }
    if action.hasPrefix("aside-") { return try await inspectAsideJourney(action, first) }
    if action == "raw-chips" || action == "side-chips" {
        let editor = first.body.editor, input = editor.input
        let side = action == "side-chips"
        let image = root.appendingPathComponent("sample.png")
        func send() async throws {
            let last = first.session.active?.id
            try check(editor.send.isEnabled, "inactive send")
            input.keyDown(with: key(36, "\r"))
            try await wait { first.session.active?.id != last && first.session.active?.state == .completed &&
                first.session.canSend && input.string.isEmpty && editor.attachments.items.isEmpty }
        }
        try await wait { first.session.canSend }
        if side {
            editor.replace("主线 V5_MAIN")
            try await send()
            try await wait { first.sideQuestions.loaded == first.session.selection }
        }
        // Attach B first, then insert A before it. Shelf order must not decide provider order.
        let prefix = side ? "/btw 前" : "前"
        editor.replace(prefix + "中")
        editor.addFiles([root.appendingPathComponent("other.png")])
        await editor.pendingRead?.value
        input.insertText("后", replacementRange: input.selectedRange())
        input.setSelectedRange(.init(location: prefix.utf16.count, length: 0))
        editor.addFiles([image])
        await editor.pendingRead?.value
        try check(input.chipRanges().count == (side ? 3 : 2), "missing inline tags")
        if side {
            first.window.makeFirstResponder(input)
            input.keyDown(with: key(36, "\r"))
            try await wait { first.body.aside.topics.first?.session.active?.state == .completed }
            guard let topic = first.body.aside.topics.first, let parent = first.session.selection else {
                throw InspectionFailure("missing side topic")
            }
            topic.note.stringValue = "仅本地便笺"
            first.body.aside.close()
            first.window.makeFirstResponder(input)
            editor.replace("只问主线 V5_FOLLOW")
            try await send()
            return [parent, topic.id]
        }
        try await send()
        try await wait { first.transcript.lines.first?.images.count == 2 }
        try check(first.transcript.lines.first?.imageNames == ["sample.png", "other.png"], "misbound image titles")
        editor.addFiles([image])
        await editor.pendingRead?.value
        try await send()
        try await wait { first.transcript.lines.filter { $0.role == "user" }.last?.images.count == 1 }
        guard let scroll = first.body.transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
              let document = scroll.documentView as? TranscriptDocument,
              let pureID = first.transcript.lines.last(where: { $0.role == "user" })?.id,
              let bubble = document.blocks.first(where: { $0.id == pureID && $0.bubbleWidth > 0 }) else {
            throw InspectionFailure("pure image missing native bubble")
        }
        try check(bubble.chips.count == 1 && bubble.source == "", "pure image missing label or invented text")
        editor.replace("前")
        let lines = try String(contentsOf: root.appendingPathComponent("lines.txt"), encoding: .utf8)
        editor.pasteText(lines)
        input.insertText("后", replacementRange: input.selectedRange())
        try await send()
        editor.replace("前")
        editor.addFiles([root.appendingPathComponent("doc.txt")])
        await editor.pendingRead?.value
        input.insertText("后", replacementRange: input.selectedRange())
        try await send()
        guard let name = first.session.selection else { throw InspectionFailure("missing raw conversation") }
        return [name]
    }
    if action == "text-files" {
        let editor = first.body.editor, input = editor.input
        try await wait { first.session.canSend }
        editor.replace("前替换后")
        input.setSelectedRange(.init(location: 1, length: 2))
        editor.pasteText(String(repeating: "甲\n", count: 100))
        editor.addFiles([root.appendingPathComponent("private selection/private note.txt")])
        try await wait { editor.attachments.items.count == 2 }
        let items = editor.attachments.items
        try check(items.map(\.caption) == ["100 行文本", "2 行文本"], "filename in caption or wrong counts")
        try check(input.string == "前" + items[0].token + items[1].token + "后", "selection lost")
        guard let link = items[1].previewURL, !input.string.contains(link.absoluteString),
              editor.localText(link) == "V5_NOTE\n乙\n" else {
            throw InspectionFailure("wrong file preview")
        }
        try check(editor.send.isEnabled && first.session.active == nil, "file should be pending")
        input.keyDown(with: key(36, "\r"))
        try await wait { first.session.active?.state == .completed && editor.attachments.items.isEmpty }
        guard let name = first.session.selection else { throw InspectionFailure("no conversation") }
        return [name]
    }
    if action == "photo" {
        let photo = root.appendingPathComponent("private selection/private sample.png")
        let raw = try Data(contentsOf: photo)
        let editor = first.body.editor
        try await wait { first.session.canSend }
        editor.addFiles([photo])
        try await wait { editor.attachments.items.first?.image != nil }
        try check(first.session.selection == nil && first.session.active == nil, "selecting a file submitted it")
        editor.input.insertText("V5_IMAGE ", replacementRange: editor.input.selectedRange())
        editor.pasteText("sk-syntheticPrivateValue0123456789", protection: .protect("sample"))
        try check(editor.send.isEnabled, "not ready to send media")
        editor.input.keyDown(with: key(36, "\r"))
        try await wait { first.session.active?.state == .completed }
        try await wait {
            first.transcript.lines.first?.id == first.session.snapshot.items.first?.id &&
            first.transcript.lines.first?.images.first == raw
        }
        try check(editor.attachments.items.isEmpty, "accepted image retained")
        try check(first.transcript.lines.first?.imageNames == ["private sample.png"], "lost local name")
        let reopened = try await window()
        defer { reopened.window.close() }
        try await wait { reopened.transcript.lines.first?.images.first == raw }
        try check(reopened.transcript.lines.first?.imageNames == ["private sample.png"], "cold label lost")
        guard let name = first.session.selection else { throw InspectionFailure("missing session") }
        return [name, first.transcript.lines.first?.text ?? ""]
    }
    if action == "archive" || action == "archive-append" {
        return try await archive(first, append: action == "archive-append")
    }
    if action == "feedback" { return try await feedback(first) }
    if action == "stream" {
        let session = first.session
        var fragments = [String](), queued = [[String]]()
        let changed = session.onChange
        session.onChange = { [weak first] in
            guard let first else { return }
            let wasQueued = first.body.state.active?.state == .queued
            changed?()
            let lines = first.transcript.lines
            if first.session.active?.state == .queued {
                let text = lines.map(\.text)
                if !wasQueued || text != queued.last { queued.append(text) }
            }
            if let end = lines.last, end.role == "assistant", end.text != fragments.last { fragments.append(end.text) }
        }
        try await session.select("a")
        try check(fragments == ["示例"], "lost the first delta while waiting for the snapshot")
        try await session.refreshService()
        try await wait { session.snapshot.version == "recovered" && !session.loading }
        try check(session.active?.state == .running, "gap recovered after terminal state")
        let recovered = first.transcript.lines.map(\.text)
        try check(working(first), "reloading an active task lost its waiting state")
        try await session.refreshService()
        try await wait { fragments.last == "重试乙" }
        session.disconnect()
        try check(!working(first), "disconnected task still waiting")
        return ["fragments": fragments, "recovered": recovered, "queued": queued,
                "disconnected": first.transcript.lines.map(\.text)] as [String: Any]
    }
    try check(action == "dialogue", "unexpected action")
    let session = first.session
    let view = first.body
    var echo: String?
    let changed = session.onChange
    session.onChange = { [weak first] in
        changed?()
        if first?.session.active == nil, let question = first?.transcript.lines.first { echo = question.text }
    }
    let observer = try await window()
    defer { if observer.session.connected { observer.window.close() } }
    let windows = [first, observer]
    for client in windows { client.body.toggleInspector() }
    func showsCount(_ count: Int) -> Bool {
        windows.allSatisfy { client in
            client.body.layoutSubtreeIfNeeded()
            guard let drawer = client.body.sidebar.superview?.subviews.compactMap({ $0 as? Inspector }).first,
                  !drawer.host.isHiddenOrHasHiddenAncestor, !drawer.host.rootView.showingAppearance,
                  !drawer.host.visibleRect.isEmpty else { return false }
            return drawer.host.rootView.details.queue == "当前有 \(count) 个任务"
        }
    }
    try enter(first, "请开始生成 V5_HOLD16")
    try check(working(first) && first.session.active == nil, "no waiting state before the first receipt")
    try check(view.card.state == nil && !view.state.placeholder.contains("只读"),
              "new conversation showed observer controls while opening")
    try await wait { first.transcript.lines.last?.text == "REPLY_V5_HOLD16" && view.editor.interruptible }
    try await wait { session.service?.running == true && session.service?.active == 1 }
    guard let memory = session.service?.memoryMiB else { throw InspectionFailure("missing host memory") }
    try check(view.status.memory.value.hasSuffix("宿主 \(memory) MiB"), "stale host status during generation")
    try await wait { showsCount(1) }
    try check(observer.session.selection == nil && observer.session.service?.running == true,
              "service status depends on the selected conversation")
    try check(echo == "请开始生成 V5_HOLD16", "waiting for server receipt before displaying question")
    try check(!working(first) && !working(observer), "waiting state overlapped first answer")
    let start = ContinuousClock.now
    try check(view.handle(key(53, "\u{1b}")), "Esc not consumed")
    try await wait { session.active?.state == .cancelled && session.canSend }
    try check(start.duration(to: .now) < .seconds(1), "late cancellation")
    try await wait { showsCount(0) }
    try check(!working(first), "stopped task still waiting")
    view.toggleInspector()
    observer.window.close()
    let partial = first.transcript.lines.map(\.text)
    let code = "A" + String(Int.random(in: 100000...999999))
    try enter(first, "记住编号 " + code + " V5_MEM")
    try check(working(first), "missing follow-up feedback on return")
    try await wait { session.canSend && session.active?.state == .completed }
    guard let a = session.selection else { throw InspectionFailure("missing first session") }
    try enter(first, "上次告诉你的编号是什么？ V5_RECALL")
    try await wait { session.canSend && session.snapshot.items.count == 6 }
    try check(!working(first), "completed task still waiting")
    let response = first.transcript.lines.last?.text
    let ids = first.transcript.lines.map(\.id)
    let input = view.editor.input
    input.insertText("窗口 A 的草稿", replacementRange: input.selectedRange())
    view.look.toggleTheme()
    view.look.restoreScene()
    try check(input.string == "窗口 A 的草稿", "appearance changed draft")
    let second = try await window()
    defer { second.window.close() }
    try check(second.session.selection == a && second.session.access == .observe &&
              !second.body.editor.input.isEditable, "second window acquired first window's lease")
    second.body.sidebar.host.rootView.create()
    try await wait { second.session.selection == nil && second.session.canSend }
    try checkComposerBar(first.body.editor, main: true)
    try checkComposerBar(second.body.editor, main: true)
    try enter(second, "新窗口 V5_BETA")
    try await wait { second.session.canSend && second.session.active?.state == .completed }
    guard let b = second.session.selection else { throw InspectionFailure("missing new conversation") }
    let other = second.body.editor.input
    other.insertText("窗口 B 的草稿", replacementRange: other.selectedRange())
    view.sidebar.onSelect?(b)
    try await wait { session.selection == b && !session.loading }
    try check(!input.isEditable && input.string.isEmpty, "draft leaked between windows")
    view.sidebar.onSelect?(a)
    try await wait { session.selection == a && session.canSend }
    try check(first.transcript.lines.map(\.id) == ids, "history changed on switch")
    let drafts = [input.string, other.string]
    first.window.close()
    second.window.close()
    try check(!session.connected && !second.session.connected, "window still connected")
    let restored = try await window()
    defer { restored.window.close() }
    try check(restored.session.selection == a && restored.transcript.lines.map(\.id) == ids,
              "selection or records changed on reopen")
    try check(!working(restored), "history showed a busy indicator")
    try check(restored.body.editor.input.string.isEmpty && restored.body.look.hasScenery, "state not isolated")
    let result: [String: Any] = ["partial": partial, "code": code, "answer": response as Any, "drafts": drafts,
                                 "ids": ids, "a": a, "b": b, "again": restored.session.selection as Any]
    return result
}

@MainActor
private func archive(_ client: ChatWindow, append: Bool) async throws -> Any {
    let view = client.body
    let transcript = client.transcript
    if append {
        try check(client.session.selection == "archive100", "did not restore archive")
    } else {
        view.sidebar.onSelect?("archive100")
    }
    try await wait { client.session.selection == "archive100" && !client.session.loading }
    let items = transcript.lines
    try check(items.count == 50 && transcript.canReadMore &&
              items.first?.text.hasPrefix("line-100-50 ") == true, "missing bounded tail")
    guard let scroll = view.transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
          let document = scroll.documentView as? NSTextView else { throw InspectionFailure("missing document") }
    view.layoutSubtreeIfNeeded()
    let hidden = document.string
    try check(view.handle(key(17, "t", .control)), "Ctrl+T not routed")
    view.layoutSubtreeIfNeeded()
    try check(!hidden.contains("可见摘要") && document.string.contains("可见摘要") &&
              !document.string.contains("PRIVATE_STEP"), "summary scope")
    guard let short = items.first(where: { $0.text.hasPrefix("line-100-52 ") }) else {
        throw InspectionFailure("no preview")
    }
    try check(!short.text.contains("完整尾部"), "missing truncation")
    for _ in 0..<5 where transcript.canReadMore {
        let previous = transcript.lines
        view.transcript.onEarlier?()
        try await wait { transcript.lines != previous || !transcript.canReadMore }
    }
    let result = transcript.lines
    let full = result.first { $0.id == short.id }
    try check(!transcript.canReadMore && full?.text.hasSuffix("完整尾部") == true, "missing original text")
    try check(Set(result.map(\.id)).count == result.count, "duplicate entries")
    if append {
        guard let text = document as? TranscriptDocument, result.count == 100 else {
            throw InspectionFailure("missing transcript")
        }
        view.layoutSubtreeIfNeeded()
        let id = result[12].id
        func position() throws -> CGFloat {
            view.layoutSubtreeIfNeeded()
            guard let block = text.blocks.first(where: { $0.id == id }) else {
                throw InspectionFailure("earlier paragraph disappeared")
            }
            return block.frame.minY - scroll.documentVisibleRect.minY
        }
        guard let paragraph = text.blocks.first(where: { $0.id == id }) else {
            throw InspectionFailure("missing earlier paragraph")
        }
        scroll.contentView.scroll(to: NSPoint(x: 0, y: paragraph.frame.minY + 5))
        scroll.reflectScrolledClipView(scroll.contentView)
        let initial = try position()
        try check(abs(initial + 5) < 1, "failed to scroll to earlier page")
        let session = client.session
        let before = session.snapshot.version
        try enter(client, "继续 V5_ANCHOR")
        try await wait { session.canSend && session.active?.state == .completed && session.snapshot.version != before }
        let finished = session.snapshot.version
        try await wait { transcript.lines.last?.id == session.snapshot.items.last?.id }
        let completed = try position()
        try check(abs(completed - initial) <= 1, "terminal update moved earlier paragraph")
        try await session.refreshService()
        while session.service?.running == true {
            try await Task.sleep(for: .milliseconds(80))
            try await session.refreshService()
        }
        try check(session.service?.running == false && session.canSend && session.snapshot.version == finished,
                  "writer release changed the version")
        if transcript.canReadMore {
            view.transcript.onEarlier?()
            try await wait { !transcript.canReadMore }
        }
        let released = try position()
        try check(abs(released - initial) <= 1, "writer release moved earlier paragraph")
        let ids = transcript.lines.map(\.id)
        try check(Set(ids).count == 102 && ids.count == 102 && transcript.lines.starts(with: result),
                  "lost, changed or duplicate entries after update")
        return transcript.lines.suffix(2).map(\.text)
    }
    view.sidebar.onSelect?("archive10000")
    try await wait { client.session.selection == "archive10000" && !client.session.loading }
    try check(!document.string.contains("line-10000-0 "), "unbounded initial history")
    view.openReadingSearch("line-10000-0 ")
    try await wait { view.reading.search?.results.contains { $0.text.hasPrefix("line-10000-0 ") } == true }
    try check(view.handle(key(125, "")) && document.string.contains("line-10000-0 "), "did not reveal cold match")
    try check(view.handle(key(53, "")) && document.string.contains("line-10000-9999 "), "cold search lost origin")
    view.sidebar.onSelect?("archive1000")
    try await wait { client.session.selection == "archive1000" && !client.session.loading }
    try check(transcript.lines.first?.text.hasPrefix("line-1000-950 ") == true, "stale page in new session")
    view.sidebar.onSelect?("archive100")
    try await wait { client.session.selection == "archive100" && !client.session.loading }
    try check(transcript.lines == items, "reopen changed tail")
    return ["summary": items.last?.thinking as Any, "count": items.count,
            "order": result.map { String($0.text.prefix(while: { $0 != " " })) }] as [String: Any]
}

@MainActor
private func working(_ client: ChatWindow) -> Bool {
    client.body.layoutSubtreeIfNeeded()
    func visible(_ view: NSView) -> Bool {
        guard !view.isHiddenOrHasHiddenAncestor, !view.visibleRect.isEmpty else { return false }
        if view.accessibilityRole() == .progressIndicator && view.accessibilityLabel() == "工作中" { return true }
        return view.subviews.contains { visible($0) }
    }
    return visible(client.body.transcript)
}

@MainActor
private func feedback(_ client: ChatWindow) async throws -> [String] {
    let session = client.session
    try await session.select("a")
    let view = client.body
    guard let scroll = view.transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = scroll.documentView as? TranscriptDocument else { throw InspectionFailure("missing transcript") }
    try check(!working(client), "idle history is busy")
    try enter(client, "相同的问题")
    try check(working(client), "no feedback on the frame that submitted the question")
    try check(client.transcript.lines.map(\.text) == ["相同的问题", "历史回答", "相同的问题"],
              "missing, duplicate or persisted waiting line")
    try await inspectSentBubble(doc, animates: view.look.animatesControls)
    try await wait { session.streaming == " \n" }
    try check(working(client), "whitespace hid the waiting state")
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    doc.selectAll(nil)
    try check(doc.writeSelection(to: board, type: .string) && board.string(forType: .string) == "相同的问题\n\n历史回答\n\n相同的问题",
              "copy included waiting text or empty content")
    try await session.select("b")
    try check(!working(client) && doc.string.isEmpty, "waiting state leaked into another conversation")
    try await session.select("a")
    try check(working(client), "live task lost waiting state when reopened")
    try await inspectSentBubble(doc, animates: false)
    guard let id = session.active?.id, let connection = session.connection else { throw InspectionFailure("lost task") }
    _ = try await connection.run(id)
    try await wait { client.transcript.lines.last?.text == " \n示例" }
    try check(!working(client), "first visible delta did not replace waiting state")
    let render = session.onChange
    var cancelling: String?
    session.onChange = { [weak client] in
        render?()
        if client?.session.active?.state == .cancelled, client?.session.loading == true {
            cancelling = client?.transcript.lines.last?.text
        }
    }
    try await session.cancel(id)
    try await wait { session.canSend && session.active?.state == .cancelled }
    session.onChange = render
    try check(cancelling == " \n示例" && client.transcript.lines.last?.text == "示例" && session.streaming.isEmpty,
              "cancel should preserve visible text until the snapshot replaces it")
    view.look.toggleMotion()
    try enter(client, "拒收")
    try check(working(client), "paused motion hid the status")
    try await inspectSentBubble(doc, animates: false)
    try await wait { view.editor.input.string == "拒收" }
    try check(!working(client) && !doc.string.contains("拒收"), "rejected message remained in transcript")
    view.look.toggleMotion()
    view.editor.replace("")
    try enter(client, "秒答")
    try check(working(client), "next send lost its feedback")
    try await wait { session.canSend && session.snapshot.items.last?.id == "a3" }
    try check(!working(client) && doc.string.contains("收到"), "held back a fast answer")
    try await inspectSentBubble(doc, animates: view.look.animatesControls)
    let messages = client.transcript.lines.map(\.text)
    try enter(client, "仍在等待")
    try await wait { session.active?.id == "offline" }
    try check(working(client), "waiting state ended on receipt")
    session.disconnect()
    try check(!working(client), "disconnect left a waiting state")
    return messages
}
