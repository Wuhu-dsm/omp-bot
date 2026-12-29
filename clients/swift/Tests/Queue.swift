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
    var phase = "首图与入队", cause = ""
    let banner = client.body.error, layout = banner.onLayout, report = session.onError
    defer { banner.onLayout = layout; session.onError = report }
    session.onError = { error in
        cause = (error as? ClientError).map { String(describing: $0) } ?? String(describing: type(of: error))
        report?(error)
        cause = ""
    }
    banner.onLayout = { [weak banner] in
        layout?()
        if let banner, !banner.isHidden { errors.append("[\(phase) \(cause)] \(banner.text.stringValue)") }
    }
    func send(_ value: String) {
        editor.input.insertText(value, replacementRange: editor.input.selectedRange())
        editor.input.keyDown(with: key(36, "\r"))
    }
    let render = session.onChange
    var preparing = Set<String>()
    session.onChange = { [weak session] in
        render?()
        if let run = session?.active, run.state == .preparing { preparing.insert(run.id) }
    }
    let prior = root.appendingPathComponent("prior.png")
    let original = try Data(contentsOf: prior)
    func hasPhoto(_ question: String, _ image: Data) -> Bool {
        let rows = client.transcript.lines.filter { $0.role == "user" && $0.text == question }
        return rows.count == 1 && rows[0].images == [image]
    }
    let first = "V5_HOLD67 V5_MEDIA67"
    editor.addFiles([prior])
    try await wait { editor.attachments.images.count == 1 }
    send(first)
    try await wait { session.active?.state == .completed && session.canSend && hasPhoto(first, original) }
    send("V5_HOLD67")
    try await wait { session.streaming.contains("REPLY_V5_HOLD67") && editor.interruptible }
    guard let selected = session.selection else { throw InspectionFailure("selection") }
    for count in 1...2 {
        send("撤回文字")
        try await wait { view.items.count == count && !view.busy && editor.input.string.isEmpty }
    }
    client.window.makeFirstResponder(editor.input)
    editor.input.insertText("V5_HOLDSTEER67", replacementRange: editor.input.selectedRange())
    try check(client.body.handle(key(36, "\r", .option)), "steer")
    try await wait { !view.busy && editor.input.string.isEmpty }
    let ids = view.items.map(\.id)
    try check(Set(ids).count == 2, "duplicate item identifier")
    phase = "切回编辑待发消息"
    try await session.select(nil)
    try check(view.items.isEmpty, "cross-conversation leak")
    try await session.select(selected)
    try await wait { view.items.map(\.id) == ids && editor.interruptible }
    try check(client.transcript.lines.last?.text == "REPLY_V5_HOLD67", "same prior answer consumed the new stream")
    editor.input.insertText("主草稿", replacementRange: editor.input.selectedRange())
    view.edit(ids[1])
    guard let draft = view.draft else { throw InspectionFailure("missing queue draft") }
    draft.replace("V5_HOLDFOLLOW67")
    draft.addFiles([root.appendingPathComponent("append.png")])
    try await wait { draft.attachments.images.count == 1 }
    draft.input.keyDown(with: key(36, "\r"))
    try await wait { !view.busy && view.items.last?.images == 1 && view.items.last?.text == "V5_HOLDFOLLOW67" }
    try check(view.items.first?.text == "撤回文字", "neighbor changed")
    view.change(.remove, id: ids[0])
    try await wait { !view.busy && view.items.map(\.id) == [ids[1]] }
    phase = "主问结束与续发"
    guard let link = session.connection, let receive = link.onEvent else { throw InspectionFailure("missing link") }
    guard let owner = session.active?.id, let paint = session.onChange else { throw InspectionFailure("missing owner") }
    // Hold the first paint after selection until the SDK has moved beyond that snapshot.
    func appendBeforePaint(_ signal: String, until appended: () -> Bool) async throws {
        try await session.select(nil)
        session.onChange = nil
        defer { session.onChange = paint }
        try await session.select(selected)
        let before = session.snapshot.version
        try Data().write(to: root.appendingPathComponent(signal))
        try await wait(until: appended)
        try check(before != nil && session.snapshot.version == before && session.active?.id == owner,
                  "changed writer or snapshot before preview")
        session.onChange = paint
        paint()
        try await wait {
            !errors.isEmpty || (session.snapshot.version != before && hasPhoto(first, original))
        }
        try check(errors.isEmpty && session.active?.id == owner, "preview after \(signal): \(errors)")
    }
    try await appendBeforePaint("queued") { session.streaming.contains("REPLY_V5_HOLDSTEER67") }
    let responses = client.transcript.lines.filter { $0.role == "assistant" }.map(\.text)
    try check(responses == ["REPLY_V5_HOLD67 FINISH_V5_HOLD67", "REPLY_V5_HOLD67 FINISH_V5_HOLD67",
                            "REPLY_V5_HOLDSTEER67"],
              "joined preview \(responses), stream=\(session.streaming), snapshot=\(session.snapshot.items.map(\.text))")
    try await session.select(nil)
    try await session.select(selected)
    try check(client.transcript.lines.last?.text == "REPLY_V5_HOLDSTEER67", "lost joined answer on return")
    // Retain the terminal events until the second read finishes under the same owner.
    var held = [ClientEvent](), following = false
    link.onEvent = { event in
        held.append(event)
        if case .delta(let id, _, _) = event, id == ids[1] { following = true }
    }
    try await appendBeforePaint("changed") { following }
    link.onEvent = receive
    held.forEach(receive)
    try await wait {
        session.active?.id == ids[1] && session.active?.state == .running &&
        session.streaming.contains("REPLY_V5_HOLDFOLLOW67")
    }
    try check(preparing.contains(ids[1]) && editor.interruptible && !session.canSend,
              "earlier queued follow-up missed its active state")
    func row() -> Run? { client.body.sidebar.host.rootView.runs.first { $0.conversation == selected } }
    let newest = session.conversations.first { $0.conversation == selected }
    try check(newest?.id != ids[1] && newest?.state == .completed, "admission order lost")
    try check(row()?.id == ids[1] && row()?.state == .running, "sidebar hid the executing follow-up")
    phase = "续发时切回"
    try await session.select(nil)
    try check(row()?.state == .running, "left running conversation appeared idle")
    try await session.select(selected)
    try check(session.active?.id == ids[1] && session.active?.state == .running, "lost active follow-up on return")
    try check(client.transcript.lines.last?.text == "REPLY_V5_HOLDFOLLOW67", "lost visible reply on return")
    try await wait { hasPhoto(first, original) }

    // Let a manual refresh paint the final snapshot before delivering the real completion.
    // Its automatic refresh must interrupt the pending image read without losing the pictures.
    let image = try Data(contentsOf: root.appendingPathComponent("append.png"))
    func hasImage() -> Bool { hasPhoto("V5_HOLDFOLLOW67", image) }
    let changed = session.onChange
    defer { link.onEvent = receive; session.onChange = changed }
    var tail = [ClientEvent](), completion: ClientEvent?, deliveries = 0
    var interruptedVersion: String?, visibleTail: String?
    link.onEvent = { [weak client] event in
        switch event {
        case .delta(let id, _, _) where id == ids[1]: tail.append(event)
        case .changed(let run) where run.id == ids[1] && run.state == .completed:
            completion = event
            tail.forEach(receive)
            visibleTail = client?.transcript.lines.last?.text
            client?.body.status.usage.onRefresh?()
        default: receive(event)
        }
    }
    session.onChange = { [weak session] in
        changed?()
        guard let event = completion, session?.snapshot.items.last?.text.contains("FINISH_V5_HOLDFOLLOW67") == true
        else { return }
        completion = nil
        if !hasImage() { interruptedVersion = session?.snapshot.version }
        deliveries += 1
        receive(event)
    }
    phase = "手动刷新与续发结束"
    try Data().write(to: root.appendingPathComponent("following"))
    try await wait { deliveries > 0 && session.canSend && session.snapshot.items.last?.text.contains("FINISH_V5_HOLDFOLLOW67") == true }
    try check(visibleTail == "REPLY_V5_HOLDFOLLOW67 FINISH_V5_HOLDFOLLOW67", "tail did not append before refresh")
    try check(!tail.isEmpty && deliveries == 1 && interruptedVersion != nil && interruptedVersion == session.snapshot.version,
              "did not interrupt image loading with one same-version completion")
    do { try await wait { view.items.isEmpty && hasImage() } }
    catch {
        throw InspectionFailure("\(error), queueEmpty=\(view.items.isEmpty), imageVisible=\(hasImage()), errors=\(errors)")
    }
    try check(hasPhoto(first, original), "earlier image disappeared")
    try check(row()?.state == .completed && row()?.id == ids[1], "sidebar lost follow-up result")
    try check(session.active?.id == ids[1] && session.conversations.first == newest,
              "completion changed admission order or regressed to the steer")
    try check(errors.isEmpty && client.body.error.isHidden, "queue error \(errors) \(client.body.error.text.stringValue)")
    let prompts = session.snapshot.items.filter { $0.role == "user" }.map(\.text)
    try check(prompts == [first, "V5_HOLD67", "V5_HOLDSTEER67", "V5_HOLDFOLLOW67"], "wrong history")
    client.remember()
    return [editor.input.string, session.snapshot.items.last?.text ?? ""]
}

@MainActor
func queueReopen(_ client: ChatWindow, root: URL) async throws -> [String] {
    let image = try Data(contentsOf: root.appendingPathComponent("append.png"))
    try await wait { client.transcript.lines.contains { $0.text == "V5_HOLDFOLLOW67" && $0.images == [image] } }
    try check(client.body.error.isHidden && client.session.canSend, "reopened history unavailable")
    let session = client.session, editor = client.body.editor
    try await session.focus(true)
    editor.replace("V5_HOLDSTOP67")
    editor.input.keyDown(with: key(36, "\r"))
    try await wait { session.streaming.contains("REPLY_V5_HOLDSTOP67") }
    client.window.makeFirstResponder(editor.input)
    editor.replace("V5_PENDING67")
    try check(client.body.handle(key(36, "\r", .option)), "could not steer before cancel")
    try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("joined").path) }
    editor.send.performClick(nil)
    try await wait { session.conversations.first?.state == .uncertain && !session.loading }
    guard let pending = session.active, pending.state == .uncertain else { throw InspectionFailure("lost steer review") }
    try check(!session.canSend && client.body.sidebar.host.rootView.runs.first?.state == .uncertain,
              "cancelled owner masked unresolved steer")
    try await session.inspect(pending.id)
    try await session.resolve(.abandon)
    try await wait { session.canSend && client.transcript.lines.contains { $0.images == [image] } }
    try check(client.body.error.isHidden, "unexpected banner before corruption: \(client.body.error.text.stringValue)")
    try Data().write(to: root.appendingPathComponent("restored"))
    try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("damaged").path) }
    client.body.status.usage.onRefresh?()
    try await wait { !client.body.error.isHidden && !client.session.canSend }
    return [client.body.error.text.stringValue]
}
