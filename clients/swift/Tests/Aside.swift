import AppKit
import OmpClient

@MainActor
func inspectAside(_ view: Workspace) throws -> Any {
    for (input, result) in [("/btw 你好", "你好"), ("? 你好", "你好"), ("?", "")] {
        try check(SideQuestions.prompt(input, automatic: false) == result, "explicit side question")
    }
    for command in ["/btwX", "/usage", "/help", "!pwd"] {
        try check(SideQuestions.prompt(command, automatic: true) == nil, "stole command")
    }
    try check(SideQuestions.prompt("正常", automatic: false) == nil, "unexpected automatic side question")
    let panel = view.aside
    view.update(WorkspaceState(selected: "test", connected: true, rights: .edit))
    panel.overview()
    try check(!panel.home.isHidden && panel.back.isHidden && !panel.new.isHidden, "empty controls")
    let a = panel.create("side-a")
    // Service readiness may arrive before SwiftUI first hosts the native send button.
    a.editor.update(welcome: false, editable: true, ready: true, active: false, stopping: false,
                    chatOnly: true, model: "loopback", placeholder: "")
    var emptySent = false
    a.editor.onSubmit = { _ in emptySent = true }
    view.layoutSubtreeIfNeeded()
    a.editor.input.keyDown(with: key(36, "\r"))
    try check(a.editor.send.isDescendant(of: a.editor.bar) && !a.editor.send.isEnabled && !emptySent,
              "mounting side toolbar enabled empty return")
    a.editor.replace("单独的草稿")
    let range = NSRange(location: 1, length: 2)
    a.editor.input.setSelectedRange(range)
    let lines = (1...80).map { TranscriptLine(id: "a\($0)", role: "assistant", text: "第 \($0) 条", thinking: nil) }
    a.transcript.render(lines, conversation: "side-a", streamingID: nil)
    view.layoutSubtreeIfNeeded()
    a.transcript.reveal("a22")
    let anchor = a.transcript.readingID
    let b = panel.create("side-b")
    b.editor.replace("新的草稿")
    panel.overview()
    try check(!panel.back.isHidden && b.isHidden && a.isHidden, "overlapping navigation")
    panel.close()
    panel.show(a)
    view.layoutSubtreeIfNeeded()
    try check(!a.isHidden && b.isHidden && a.editor.input.selectedRange() == range, "lost selection")
    try check(anchor != nil && anchor == a.transcript.readingID, "lost reading anchor")
    view.update(WorkspaceState(selected: "test", connected: true, rights: .observe))
    panel.overview()
    try check(panel.new.isHidden, "new available to observer")
    return [a.editor.input.string, b.editor.input.string]
}

@MainActor
func inspectAsideJourney(_ action: String, _ first: ChatWindow) async throws -> Any {
    let main = first.session, panel = first.body.aside, side = first.sideQuestions
    func until(_ line: Int = #line, _ predicate: () -> Bool) async throws {
        let deadline = ContinuousClock.now.advanced(by: .seconds(10))
        while !predicate() {
            if ContinuousClock.now > deadline { throw InspectionFailure("aside timeout", line: line) }
            try await Task.sleep(for: .milliseconds(15))
        }
    }
    if action == "aside-branch" {
        try await until { main.canSend && panel.topics.count == 1 }
        let topic = panel.topics[0]
        let parent = main.selection!
        panel.show(topic)
        try await until { topic.session.canSend }
        try check(topic.note.stringValue == "便笺绝密", "lost note")
        let version = main.snapshot.version
        topic.branch.perform?()
        try await until { main.selection == topic.id && main.canSend }
        try check(main.snapshot.items.filter { $0.text.contains("REPLY_V5_ASIDE") }.count == 1, "branch content")
        try await main.select(parent)
        try check(main.snapshot.version == version && !main.snapshot.items.contains { $0.text.contains("便笺绝密") }, "main changed")
        return ["main": parent, "side": topic.id]
    }
    let live = action == "aside-live"
    try await until { main.canSend }
    if !live {
        let editor = first.body.editor
        editor.replace("欢迎草稿")
        editor.input.setSelectedRange(NSRange(location: 1, length: 2))
        panel.overview()
        panel.new.perform?()
        try await until { panel.topics.first?.session.canSend == true && main.canSend }
        try check(editor.input.string == "欢迎草稿" && editor.input.selectedRange() == NSRange(location: 1, length: 2),
                  "welcome draft lost")
        let topic = panel.topics[0]
        let sideEditor = topic.editor, field = sideEditor.input, shelf = sideEditor.attachments
        first.body.layoutSubtreeIfNeeded()
        try await until { sideEditor.send.isDescendant(of: sideEditor.bar) }
        try check(first.window.makeFirstResponder(field), "side input not focusable")
        let issue = "请检查附件或缩短消息后再发送。"
        func warned() -> Bool {
            topic.subviews.contains { !$0.isHidden && ($0 as? NSTextField)?.stringValue == issue }
        }
        first.window.sendEvent(key(36, "\r"))
        sideEditor.onSubmit?("")
        try check(!warned() && topic.session.active == nil, "empty side return reported invalid attachments")
        try check(!sideEditor.send.isEnabled, "empty side send enabled")
        field.insertText("问", replacementRange: field.selectedRange())
        try check(sideEditor.send.isEnabled, "first side character not sendable")
        field.deleteBackward(nil)
        try check(field.string.isEmpty && !sideEditor.send.isEnabled, "deleting last side character left send enabled")
        sideEditor.replace("　 \n")
        first.window.sendEvent(key(36, "\r"))
        try check(!sideEditor.send.isEnabled && !warned(), "whitespace side send")
        let vision = shelf.vision
        shelf.vision = true
        shelf.add("坏图.png", bytes: nil)
        try check(!sideEditor.send.isEnabled, "failed side attachment counted as content")
        shelf.add("图.png", bytes: testPNG)
        try check(sideEditor.send.isEnabled, "side image alone not sendable")
        sideEditor.replace("描述图片")
        shelf.vision = false
        try check(!sideEditor.send.isEnabled, "side image sent to text-only model")
        shelf.items = []
        shelf.vision = vision
        sideEditor.replace(String(repeating: "问", count: 32769))
        first.window.sendEvent(key(36, "\r"))
        try check(warned() && topic.session.active == nil, "oversize side message missing warning")
        topic.editor.replace("临时想法")
        panel.close()
        let input = editor.input
        editor.replace("")
        input.insertText("/stop", replacementRange: input.selectedRange())
        try check(first.body.completions.rows.isEmpty && main.active == nil, "removed action returned")
        editor.replace("")
        input.insertText("/b", replacementRange: input.selectedRange())
        first.window.sendEvent(key(48, "\t"))
        try check(input.chipRanges().count == 1 && !panel.presented, "Tab skipped confirmation")
        first.window.sendEvent(key(36, "\r"))
        try check(input.string.isEmpty && panel.presented, "confirmed side command did not open")
        try check(!panel.isHidden && first.window.firstResponder === topic.editor.input && panel.topics.count == 1 &&
                  topic.editor.input.string == "临时想法", "side command did not reopen existing draft")
        first.window.sendEvent(key(53, "\u{1b}"))
        try check(first.window.firstResponder === input && input.string.isEmpty && panel.isHidden &&
                  main.active == nil && topic.session.active == nil, "command leaked into transcript or lost focus")
    }
    first.body.editor.replace(live ? "主输入独有 V5_HOLD681" : "V5_MAIN")
    first.body.editor.input.keyDown(with: key(36, "\r"))
    try await until { live ? main.streaming.contains("REPLY_V5_HOLD681") : main.active?.state == .completed && main.canSend }
    let parent = main.selection!
    try await until { side.loaded == parent }
    let input = live ? "停在这里 V5_HOLD682" : "/btw 第一问 V5_ASIDE"
    let field = first.body.editor.input
    first.window.makeFirstResponder(field)
    field.insertText(input, replacementRange: field.selectedRange())
    try check(first.body.completions.isHidden, "prompt covered by empty suggestions")
    first.window.sendEvent(key(36, "\r"))
    try await until { panel.topics.count == (live ? 1 : 2) }
    let topic = panel.topics[0], session = topic.session
    try await until { live ? session.streaming.contains("REPLY_V5_HOLD682") : session.active?.state == .completed && session.canSend }
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    topic.pasteboard = board
    if live {
        try check(board.setString("原剪贴板", forType: .string), "failed to seed side clipboard")
        topic.copyReply.performClick(nil)
        try check(!topic.copyReply.isEnabled && board.string(forType: .string) == "原剪贴板",
                  "copied unfinished side answer")
        try check(topic.editor.input.string.isEmpty && topic.editor.interruptible && topic.editor.send.isEnabled,
                  "empty side editor disabled stop")
        try checkComposerBar(topic.editor, main: false)
        try checkComposerBar(first.body.editor, main: true)
        topic.editor.send.performClick(nil)
        try await until { session.active?.state == .cancelled && session.canSend }
        try check(!topic.editor.send.isEnabled && !topic.retry.isHidden && topic.retry.isEnabled,
                  "cancelled side question lost retry or re-enabled empty send")
        try check(main.active?.state.inFlight == true, "stopped wrong run")
        try await main.cancel(main.active!.id)
        try await until { main.canSend }
    } else {
        topic.note.stringValue = "便笺绝密"
        topic.save.perform?()
        try await until { topic.savedNote == "便笺绝密" }
    }
    let previous = session.active?.id
    topic.editor.replace("仅在旁支 V5_FOLLOW")
    topic.editor.input.keyDown(with: key(36, "\r"))
    try await until { session.active?.id != previous && session.active?.state == .completed && session.canSend }
    guard live else { return ["main": parent, "side": topic.id] }
    let reply = "REPLY_V5_FOLLOW FINISH_V5_FOLLOW"
    topic.copyReply.performClick(nil)
    try check(topic.copyReply.isEnabled && board.string(forType: .string) == reply,
              "copy did not write the completed side answer verbatim")
    let before = main.snapshot.version
    first.body.editor.replace("主线草稿")
    topic.transfer.perform?()
    try check(!topic.confirm.isHidden, "no confirmation")
    topic.dismiss.perform?()
    try check(main.snapshot.version == before && topic.confirm.isHidden, "cancel mutated main")
    topic.transfer.perform?()
    topic.confirm.perform?()
    topic.confirm.perform?()
    try await until { main.active?.state == .completed && main.canSend && topic.injected != nil }
    let id = topic.injected
    panel.close()
    panel.show(topic)
    try await main.refresh()
    try check(main.active?.id == id && main.snapshot.items.filter { $0.role == "user" && $0.text.contains(reply) }.count == 1,
              "wrong injection")
    try check(first.body.editor.input.string == "主线草稿", "main draft lost")
    return ["main": parent, "side": topic.id, "reply": reply]
}
