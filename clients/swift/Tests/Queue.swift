import AppKit
import OmpClient
import SwiftUI

@MainActor
func queueChecks(_ body: Workspace, _ action: String) async throws -> [Any] {
    ShellChecks.resize(body, 640, 480)
    let view = body.outbox
    var state = try ShellChecks.state()
    state.selected = "a"
    state.rights = .edit
    func active(_ id: String, _ phase: RunState) throws {
        let raw = ["id": id, "conversation": "a", "seq": 1, "state": phase.rawValue] as [String: Any]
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
    try active("f1", action == "queue-retry" ? .failed : .running)
    let editor = body.editor
    body.window?.makeFirstResponder(editor.input)
    editor.replace("主草稿")
    if action == "queue-retry" {
        ShellChecks.resize(body, 1100, 680)
        guard let window = body.window, !body.sidebar.isHidden, window.makeFirstResponder(body.sidebar.filter),
              body.sidebar.filtering else { throw InspectionFailure("cannot focus the session filter") }
        window.sendEvent(key(15, "r", .option))
        try check(!view.busy && ids.isEmpty && editor.input.string == "主草稿",
                  "Option R retried a failed turn while filtering sessions")
        try check(window.makeFirstResponder(editor.input), "cannot return from search to the editor")
        for event in [key(15, "r", .option), key(96, "")] {
            try ShellChecks.interruptResize(body, with: event)
            try check(!view.busy && ids.isEmpty, "dragging the divider retried a turn")
        }
        ShellChecks.resize(body, 640, 480)
        let retry = key(96, "")
        try check(body.handle(retry), "F5 missing")
        _ = body.handle(key(96, "", repeated: true))
        _ = body.handle(key(15, "r", .option))
        try await wait { ids.count == 1 && !view.busy }
        try active("f1", .failed)
        _ = body.handle(retry)
        try active("f2", .failed)
        try check(body.handle(key(15, "r", .option)), "Option R missing")
        try await wait { ids.count >= 2 && !view.busy }
        try check(requests.count == 2 && ids.count == 2, "reused request or replay")
        state.rights = .observe
        try active("f3", .failed)
        try check(!body.handle(retry) && view.isHidden, "retry read-only")
        return ids + [editor.input.string]
    }

    let tagged = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"tag","text":"前内容后","images":1,"mode":"followUp","chips":[{"offset":1,"length":0,"label":"〔图片 #9〕","imageIndex":0},{"offset":1,"length":2,"label":"〔文档 #8〕"}]}]"#.utf8))
    view.show(tagged)
    body.layoutSubtreeIfNeeded()
    try await Task.sleep(for: .milliseconds(90))
    func badges(_ node: NSView) -> [NSHostingView<DesktopBadge>] {
        if let badge = node as? NSHostingView<DesktopBadge> { return [badge] }
        return node.subviews.flatMap { badges($0) }
    }
    let tags = badges(view)
    try check(tags.map { $0.rootView.title } == ["图片 9", "文档 8"] &&
              tags.allSatisfy { $0.rootView.inline && $0.rootView.palette.ink == body.look.palette.ink &&
                  $0.frame.width > 50 && !$0.isHiddenOrHasHiddenAncestor }, "queue flattened inline labels")
    for tag in tags {
        try checkBadgeBaseline(tag, at: 0)
        try check(tag.superview?.bounds.contains(tag.frame) == true, "clipped queue label")
    }
    view.edit("tag")
    body.layoutSubtreeIfNeeded()
    guard let editing = view.draft else { throw InspectionFailure("missing tagged editor") }
    try check(editing.sendPresentation == .save && editing.sendVisible, "queued draft lost its save action")
    let field = editing.input
    try check(field.string == "前〔图片 #9〕〔文档 #8〕后" && badges(field).count == 2, "edit lost existing chips")
    for tag in badges(field) { try checkBadgeBaseline(tag, at: 0) }
    field.setSelectedRange(NSRange(location: 0, length: 0))
    field.insertText("改", replacementRange: field.selectedRange())
    let edited = editing.attachments.composition(field.string, kept: [0])
    try check(edited.text == "改前内容后" && edited.chips.map(\.offset) == [2, 2] &&
              edited.chips.first?.imageIndex == 0 &&
              edited.chips.map(\.label) == ["〔图片 #9〕", "〔文档 #8〕"], "queue lost source or chip positions")
    guard let firstTag = field.chipRanges().first else { throw InspectionFailure("missing editable image") }
    field.setSelectedRange(NSRange(location: NSMaxRange(firstTag), length: 0))
    field.deleteBackward(nil)
    try check(field.string == "改前〔文档 #8〕后" && editing.attachments.composed(field.string) == "改前内容后",
              "queue backspace removed a neighbor")
    view.endEdit()
    let pure = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"pure","text":"","images":1,"mode":"followUp","chips":[{"offset":0,"length":0,"label":"〔图片 #9〕","imageIndex":0}]}]"#.utf8))
    view.show(pure)
    body.layoutSubtreeIfNeeded()
    try await Task.sleep(for: .milliseconds(90))
    try check(badges(view).filter { !$0.isHiddenOrHasHiddenAncestor }.map { $0.rootView.title } == ["图片 9"],
              "pure image missing queue badge")
    view.edit("pure")
    body.layoutSubtreeIfNeeded()
    try check(view.draft?.input.string == "〔图片 #9〕" && view.draft?.input.chipRanges().count == 1,
              "pure image missing queue editor badge")
    view.endEdit()
    let quoted = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"ref","text":"前session://abc后","images":0,"mode":"followUp","chips":[{"offset":1,"length":13,"label":"〔引用 #1〕","reference":{"kind":"chat","title":"设计"}}]}]"#.utf8))
    view.show(quoted)
    body.layoutSubtreeIfNeeded()
    try await Task.sleep(for: .milliseconds(90))
    let references = badges(view).filter { !$0.isHiddenOrHasHiddenAncestor }
    try check(references.map { $0.rootView.title } == ["设计"], "queue reference flattened or displayed its raw ID")
    try checkBadgeBaseline(references[0], at: 0)
    view.edit("ref")
    body.layoutSubtreeIfNeeded()
    guard let draft = view.draft else { throw InspectionFailure("missing reference draft") }
    let after = draft.attachments.composition(draft.input.string)
    try check(after.text == quoted.first?.text && after.chips == quoted.first?.chips &&
              badges(draft.input).map { $0.rootView.title } == ["设计"], "queue reference changed on edit")
    try checkBadgeBaseline(badges(draft.input)[0], at: 0)
    view.endEdit()
    let rows = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"a","text":"相同","images":0,"mode":"followUp"},{"id":"b","text":"相同","images":1,"mode":"followUp"}]"#.utf8))
    view.show(rows)
    body.layoutSubtreeIfNeeded()
    try check(!view.isHidden && view.frame.height >= 92 && view.frame.maxY <= editor.frame.minY &&
              body.bounds.contains(view.frame), "outbox geometry")
    let original = body.look.isDark
    defer { if body.look.isDark != original { body.look.toggleTheme() } }
    for _ in 0..<2 {
        body.look.toggleTheme()
        body.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(50))
        guard let panel = view.subviews.compactMap({ $0 as? Panel }).first,
              let host = panel.subviews.compactMap({ $0 as? NSHostingView<QueueCard> }).first,
              let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
            throw InspectionFailure("missing queue appearance")
        }
        host.cacheDisplay(in: host.bounds, to: pixels)
        let expected = body.look.palette.ink.rgba
        let scale = CGFloat(pixels.pixelsWide) / host.bounds.width
        var matching = 0
        for x in 12..<85 {
            for y in 4..<min(85, Int(host.bounds.height) - 1) {
                guard let color = pixels.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale)),
                      color.alphaComponent > 0.8 else { continue }
                let difference = color.rgba - expected
                if (difference * difference).sum() < 0.08 { matching += 1 }
            }
        }
        try check(matching > 20, "queue text kept its old color after theme change: \(matching)")
    }
    view.toggle()
    body.layoutSubtreeIfNeeded()
    try check(view.frame.height < 60 && view.items.count == 2, "collapsed queue")
    view.toggle()
    view.edit("b")
    guard let draft = view.draft else { throw InspectionFailure("editor not opened") }
    try checkComposerBar(draft, main: false)
    try check(draft.sendPresentation == .save && draft.send.accessibilityLabel() == "保存修改",
              "editing queued content advertised another send")
    draft.pasteText("sk-syntheticPrivateValue0123456789", protection: .cancel)
    try check(draft.input.string == "相同", "cancelled paste changed the queued draft")
    var picked: (([URL]) -> Void)?
    draft.presentFiles = { _, completion in picked = completion }
    draft.addFile.performClick(nil)
    try check(picked != nil && body.composerPopup == nil, "queued plus did not open the file picker directly")
    let before = view.items
    view.show(before.filter { $0.id != "b" })
    body.layoutSubtreeIfNeeded()
    picked?([URL(fileURLWithPath: "/unavailable-queued-test")])
    try check(draft.pendingRead == nil && view.draft == nil && body.composerPopup == nil && !body.backdrop.coveredByPanel &&
              body.window?.firstResponder === editor.input, "removed queued item accepted a late file")
    view.show(before)
    try check(editor.input.string == "主草稿", "cancel changed draft")
    var stops = 0
    editor.onCancel = { stops += 1 }
    editor.input.setSelectedRange(.init(location: 0, length: 0))
    editor.input.insertText("/usage", replacementRange: editor.input.selectedRange())
    try check(body.handle(key(36, "\r")) && body.status.usage.isPresented && ids.isEmpty,
              "command queued during generation")
    body.status.closeUsage()
    try check(stops == 0 && editor.input.string == "主草稿", "usage interrupted or replaced the draft")
    editor.replace("")
    editor.input.insertText("/", replacementRange: editor.input.selectedRange())
    try check(body.handle(key(124, "")) && body.handle(key(36, "\r", .option)) &&
              !view.busy && editor.input.string == "/", "steered the menu filter")
    editor.replace("")
    editor.input.insertText("/usage context", replacementRange: editor.input.selectedRange())
    try check(body.handle(key(53, "")) && body.handle(key(36, "\r", .option)) &&
              !view.busy && editor.input.string == "/usage context", "steered a cancelled action")
    editor.replace("主草稿")
    editor.input.setSelectedRange(.init(location: 0, length: 0))
    editor.input.insertText("/stop", replacementRange: editor.input.selectedRange())
    try check(body.completions.rows.isEmpty, "stop command still shown during generation")
    editor.replace("主草稿")
    editor.send.perform?()
    try check(stops == 1 && ids.isEmpty && editor.input.string == "主草稿", "stop button sent/erased the draft")
    let explicitStops = stops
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
    var shortcutStops = 0
    editor.onCancel = { shortcutStops += 1 }
    try check(editor.sendPresentation == .stop && editor.send.isEnabled &&
              body.handle(key(53, "\u{1b}", repeated: true)) && shortcutStops == 0,
              "holding Escape stopped a run")
    try check(body.handle(key(53, "\u{1b}")) && shortcutStops == 1, "Escape did not interrupt the run")
    try active("f1", .cancelling)
    try check(editor.sendPresentation == .stop && !editor.send.isEnabled &&
              editor.send.accessibilityLabel() == "正在中断", "interrupting run still invites a click")
    editor.send.performClick(nil)
    _ = body.handle(key(53, "\u{1b}"))
    try check(shortcutStops == 1 && editor.input.string == changed && ids == ["b", "new"],
              "repeated stop changed the draft or cancelled twice")
    return [ids.first ?? "", kept, explicitStops, stops - explicitStops]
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
    draft.addFiles([prior])
    try await wait { draft.attachments.images.count == 1 }
    draft.input.keyDown(with: key(36, "\r"))
    try await wait { !view.busy && view.items.last?.images == 1 && view.items.last?.text == "V5_HOLDFOLLOW67" }
    view.edit(ids[1])
    guard let reopened = view.draft else { throw InspectionFailure("missing reopened draft") }
    try check(reopened.input.string == "V5_HOLDFOLLOW67〔图片 #1〕", "existing picture lost after reopening queue")
    reopened.input.deleteBackward(nil)
    reopened.addFiles([root.appendingPathComponent("append.png")])
    try await wait { reopened.attachments.images.count == 1 }
    reopened.input.keyDown(with: key(36, "\r"))
    try await wait { !view.busy && view.draft == nil }
    try check(view.items.last?.images == 1 && view.items.last?.chips?.first?.label == "〔图片 #2〕" &&
              view.items.last?.chips?.first?.imageIndex == 0, "old photo retained or new marker renumbered")
    try check(view.items.first?.text == "撤回文字", "neighbor changed")
    view.change(.remove, id: ids[0])
    try await wait { !view.busy && view.items.map(\.id) == [ids[1]] }
    phase = "主问结束与续发"
    guard let link = session.connection, let receive = link.onEvent else { throw InspectionFailure("missing link") }
    guard let owner = session.active?.id, let paint = session.onChange else { throw InspectionFailure("missing owner") }
    // Hold the first paint after selection until the SDK has moved beyond that snapshot.
    func appendBeforePaint(_ signal: String, until appended: () -> Bool) async throws {
        try await session.select(nil)
        let stream = session.onStream
        session.onChange = nil
        session.onStream = nil
        defer { session.onChange = paint; session.onStream = stream }
        try await session.select(selected)
        let before = session.snapshot.version
        try Data().write(to: root.appendingPathComponent(signal))
        try await wait(until: appended)
        try check(before != nil && session.snapshot.version == before && session.active?.id == owner,
                  "changed writer or snapshot before preview")
        session.onChange = paint
        session.onStream = stream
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
    let session = client.session, editor = client.body.editor
    try await session.focus(true)
    guard let connection = session.connection, let selected = session.selection else { throw InspectionFailure("no connection") }
    let canceled = try await connection.runs(selected)
    try check(canceled.count == 100 && canceled.allSatisfy { $0.state == .cancelled }, "missing terminal page")
    let older = try await connection.runs(selected, before: canceled.last?.seq)
    try check(older.first?.state == .uncertain, "missing second page")
    func pending(_ text: String) async throws -> String {
        try await wait { !session.loading }
        guard let run = session.active, run.state == .uncertain else { throw InspectionFailure("lost review " + text) }
        try check(!session.canSend && client.body.sidebar.host.rootView.runs.first?.id == run.id &&
                  client.body.sidebar.host.rootView.runs.first?.state == .uncertain, "review hidden by newer record")
        try await session.inspect(run.id)
        try check(session.review?.id == run.id && session.review?.input == text, "different task under review")
        try await session.resolve(.abandon)
        return run.id
    }
    let cold = try await pending("V5_HOLDLOST67")
    try check(cold == older.first?.id, "wrong page")
    try await wait { session.canSend }
    try check(client.body.error.isHidden, "reopened history unavailable")
    editor.replace("V5_HOLDSTOP67")
    editor.input.keyDown(with: key(36, "\r"))
    try await wait { session.streaming.contains("REPLY_V5_HOLDSTOP67") }
    for text in ["V5_PENDING67", "V5_SECOND67"] {
        client.window.makeFirstResponder(editor.input)
        editor.replace(text)
        try check(client.body.handle(key(36, "\r", .option)), "could not steer before cancel")
        try await wait { editor.input.string.isEmpty && !client.body.outbox.busy }
    }
    try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("joined").path) }
    editor.send.performClick(nil)
    try await wait { session.conversations.first?.state == .uncertain && !session.loading }
    let newest = try await pending("V5_SECOND67")
    try await wait { !session.loading }
    try check(!session.canSend && session.active?.state == .uncertain && session.active?.id != newest,
              "second pending steer lost")
    try await session.select(nil)
    try await session.select(selected)
    let prior = try await pending("V5_PENDING67")
    try check(Set([cold, newest, prior]).count == 3, "duplicate review")
    try await wait { session.canSend && client.transcript.lines.contains { $0.images == [image] } }
    try check(client.body.error.isHidden, "unexpected banner before corruption: \(client.body.error.text.stringValue)")
    try Data().write(to: root.appendingPathComponent("restored"))
    try await wait { FileManager.default.fileExists(atPath: root.appendingPathComponent("damaged").path) }
    client.body.status.usage.onRefresh?()
    try await wait { !client.body.error.isHidden && !client.session.canSend }
    return [client.body.error.text.stringValue]
}
