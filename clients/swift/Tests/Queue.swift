import AppKit
import OmpClient

@MainActor
func queueChecks(_ body: Workspace, _ action: String) async throws -> [Any] {
    ShellChecks.resize(body, 640, 480)
    let view = body.outbox
    var state = try ShellChecks.state()
    state.selected = "a"
    state.rights = .edit
    func active(_ id: String, failed: Bool) throws {
        let raw = ["id": id, "conversation": "a", "seq": 1, "state": failed ? "failed" : "running"] as [String: Any]
        state.active = try JSONDecoder().decode(Run.self, from: JSONSerialization.data(withJSONObject: raw))
        body.update(state)
    }
    var ids = [String](), requests = Set<String>(), modes = [Delivery]()
    view.commit = { [weak view] intent in
        if intent.kind == .add { modes.append(intent.mode) }
        ids.append(intent.id ?? "new")
        requests.insert(intent.request)
        try await Task.sleep(for: .milliseconds(20))
        return view?.items ?? []
    }
    try active("f1", failed: action == "queue-retry")
    let editor = body.editor
    body.window?.makeFirstResponder(editor.input)
    editor.replace("主草稿")
    if action == "queue-retry" {
        let retry = key(96, "")
        try check(body.handle(retry), "F5 missing")
        _ = body.handle(key(96, "", repeated: true))
        _ = body.handle(key(15, "r", .option))
        try await wait { ids.count == 1 && !view.busy }
        try active("f1", failed: true)
        _ = body.handle(retry)
        try active("f2", failed: true)
        try check(body.handle(key(15, "r", .option)), "Option R missing")
        try await wait { ids.count >= 2 && !view.busy }
        try check(requests.count == 2 && ids.count == 2, "reused request or replay")
        state.rights = .observe
        try active("f3", failed: true)
        try check(!body.handle(retry) && view.isHidden, "retry read-only")
        return ids + [editor.input.string]
    }

    let rows = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"a","text":"相同","images":0,"mode":"followUp"},{"id":"b","text":"相同","images":1,"mode":"followUp"}]"#.utf8))
    view.show(rows)
    body.layoutSubtreeIfNeeded()
    try check(!view.isHidden && view.frame.height >= 92 && view.frame.maxY <= editor.frame.minY &&
              body.bounds.contains(view.frame), "outbox geometry")
    view.toggle()
    body.layoutSubtreeIfNeeded()
    try check(view.frame.height < 60 && view.items.count == 2, "collapsed queue")
    view.toggle()
    view.edit("b")
    guard let draft = view.draft else { throw InspectionFailure("editor not opened") }
    try checkComposerBar(draft, main: false)
    draft.pasteText("sk-syntheticPrivateValue0123456789", protection: .protect("demo"))
    try check(draft.input.string == "相同@s:demo", "unsafe paste or wrong target")
    view.endEdit()
    try check(editor.input.string == "主草稿", "cancel changed draft")
    var stops = 0
    editor.onCancel = { stops += 1 }
    editor.input.setSelectedRange(.init(location: 0, length: 0))
    editor.input.insertText("/usage", replacementRange: editor.input.selectedRange())
    try check(body.handle(key(36, "\r")) && body.status.usage.isPresented && ids.isEmpty,
              "command queued during generation")
    body.status.closeUsage()
    view.change(.advance, id: "b")
    try await wait { !view.busy }
    try check(ids.count == 1, "unexpected calls")
    let kept = editor.input.string
    try check(body.handle(key(36, "\r", .option)), "steer not bound")
    editor.input.insertText("有新输入", replacementRange: editor.input.selectedRange())
    let changed = editor.input.string
    try await wait { !view.busy }
    try check(modes == [.steer] && changed == editor.input.string && kept != changed, "late ack erased draft")
    try check(requests.count == 2 && ids == ["b", "new"], "advance or steer duplicated")
    return [ids.first ?? "", kept, stops]
}

@MainActor
func queueJourney(_ client: ChatWindow, root: URL) async throws -> [String] {
    let view = client.body.outbox, editor = client.body.editor, session = client.session
    var errors = [String]()
    let banner = client.body.error, layout = client.body.error.onLayout
    banner.onLayout = { [weak banner] in
        layout?()
        if let banner, !banner.isHidden { errors.append(banner.text.stringValue) }
    }
    func send(_ value: String) {
        editor.input.insertText(value, replacementRange: editor.input.selectedRange())
        editor.input.keyDown(with: key(36, "\r"))
    }
    send("V5_HOLD67")
    try await wait { session.streaming.contains("REPLY_V5_HOLD67") && editor.interruptible }
    guard let selected = session.selection else { throw InspectionFailure("selection") }
    client.window.makeFirstResponder(editor.input)
    editor.input.insertText("V5_STEER67", replacementRange: editor.input.selectedRange())
    try check(client.body.handle(key(36, "\r", .option)), "steer")
    try await wait { !view.busy && editor.input.string.isEmpty }
    for count in 1...2 {
        send("撤回文字")
        try await wait { view.items.count == count && !view.busy && editor.input.string.isEmpty }
    }
    let ids = view.items.map(\.id)
    try check(Set(ids).count == 2, "duplicate item identifier")
    try await session.select(nil)
    try check(view.items.isEmpty, "cross-conversation leak")
    try await session.select(selected)
    try await wait { view.items.map(\.id) == ids && editor.interruptible }
    editor.input.insertText("主草稿", replacementRange: editor.input.selectedRange())
    view.edit(ids[1])
    guard let draft = view.draft else { throw InspectionFailure("missing queue draft") }
    draft.replace("V5_FOLLOW67")
    draft.addFiles([root.appendingPathComponent("append.png")])
    try await wait { draft.attachments.images.count == 1 }
    draft.input.keyDown(with: key(36, "\r"))
    try await wait { !view.busy && view.items.last?.images == 1 && view.items.last?.text == "V5_FOLLOW67" }
    try check(view.items.first?.text == "撤回文字", "neighbor changed")
    view.change(.remove, id: ids[0])
    try await wait { !view.busy && view.items.map(\.id) == [ids[1]] }
    try Data().write(to: root.appendingPathComponent("queued"))
    try await wait { session.canSend && session.snapshot.items.last?.text.contains("FINISH_V5_FOLLOW67") == true }
    let image = try Data(contentsOf: root.appendingPathComponent("append.png"))
    try await wait { view.items.isEmpty && client.transcript.lines.contains { $0.images == [image] } }
    try check(errors.isEmpty && client.body.error.isHidden, "queue error \(errors) \(client.body.error.text.stringValue)")
    try check(session.snapshot.items.filter { $0.role == "user" }.map(\.text) == ["V5_HOLD67", "V5_STEER67", "V5_FOLLOW67"], "wrong history")
    client.remember()
    return [editor.input.string, session.snapshot.items.last?.text ?? ""]
}

@MainActor
func queueReopen(_ client: ChatWindow, root: URL) async throws -> [String] {
    let image = try Data(contentsOf: root.appendingPathComponent("append.png"))
    try await wait { client.transcript.lines.contains { $0.text == "V5_FOLLOW67" && $0.images == [image] } }
    try check(client.body.error.isHidden && client.session.canSend, "reopened history unavailable")
    try Data().write(to: root.appendingPathComponent("restored"))
    try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("damaged").path) }
    client.body.status.usage.onRefresh?()
    try await wait { !client.body.error.isHidden }
    try check(!client.session.canSend, "corrupt history remained writable")
    return [client.body.error.text.stringValue]
}
