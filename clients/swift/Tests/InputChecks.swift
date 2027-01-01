import AppKit
import OmpClient

@MainActor
func inputChecks(_ body: Workspace, _ action: String) async throws -> Any {
    switch action {
    case "documents": return try await inspectInputDocuments(body)
    case "references": return try await checkReferences(body)
    case "prediction": return try await checkPredictions(body)
    case "protected": return try await checkProtectedInput(body)
    case "editing": return try await checkEditing(body)
    case "paste": return try checkPastes(body)
    case "mixed": return try await checkMixed(body)
    case "queue": return try await checkDelayedQueue(body)
    case "retry": return try await checkBusyRetry(body)
    case "transfer": return try checkTransfer(body)
    case "routing": return try checkRoutes(body)
    case "commands": return try await checkCommands(body)
    default: throw InspectionFailure("unknown input check")
    }
}

@MainActor
private func checkEditing(_ body: Workspace) async throws -> Any {
    let sizes = try ShellChecks.editorSize(body, keyWindow: false)
    let rotated = try ShellChecks.editing(body)
    let recalled = try ShellChecks.recall(body)
    try check(sizes == [1280, 640] && !recalled.isEmpty && rotated[0] != rotated[1], "incomplete editor setup")
    let editor = body.editor, input = editor.input
    let original = "前👨‍👩‍👧‍👧后"
    let selected = NSRange(location: 1, length: "👨‍👩‍👧‍👧".utf16.count)
    var sent: [String] = []
    editor.onSubmit = { sent.append($0) }
    editor.replace("")
    input.keyDown(with: key(36, "\r"))
    editor.replace(original)
    body.window?.makeFirstResponder(input)
    input.setSelectedRange(selected)
    input.setMarkedText("shu", selectedRange: NSRange(location: 3, length: 0), replacementRange: selected)
    input.setMarkedText("shuru", selectedRange: NSRange(location: 5, length: 0), replacementRange: input.markedRange())
    try check(!body.handle(key(15, "r", .control)) && !body.handle(key(36, "\r")), "marked input lost focus")
    input.endComposition()
    try check(input.string == original && input.selectedRange() == selected && body.window?.firstResponder === input,
              "IME cancel lost the original selection")
    input.insertText("替换", replacementRange: input.selectedRange())
    input.keyDown(with: key(36, "\r", .shift))
    input.insertText("新行", replacementRange: input.selectedRange())
    input.keyDown(with: key(36, "\r", repeated: true))
    try check(sent.isEmpty, "return repeat or empty text submitted")
    for code: UInt16 in [36, 76, 36] { input.keyDown(with: key(code, "\r")) }
    return sent
}

@MainActor
private func checkPastes(_ body: Workspace) throws -> Any {
    body.update(WorkspaceState(selected: "main", connected: true, rights: .edit))
    let aside = body.aside.create("side")
    let samples = [99, 100, 999, 1000].map { String(repeating: "行\n", count: $0) }
        + [1000, 1001].map { String(repeating: "字", count: $0) }
    var rows: [[String]] = []
    for editor in [body.editor, aside.editor] {
        editor.update(welcome: false, editable: true, ready: true, active: false, stopping: false,
                      model: "loopback", placeholder: "")
        let input = editor.input, shelf = editor.attachments
        var sent = false
        editor.onSubmit = { _ in sent = true }
        var styles: [String] = []
        for (index, sample) in samples.enumerated() {
            shelf.items = []
            editor.replace("🔖选中尾")
            let selected = NSRange(location: 2, length: 2)
            input.setSelectedRange(selected)
            let board = NSPasteboard.withUniqueName()
            defer { board.releaseGlobally() }
            try check(board.setString(sample, forType: .string) && input.receivePaste?(board, false) == true, "private paste")
            try check(shelf.composed(input.string) == "🔖" + sample + "尾", "paste changed bytes or neighbors")
            let expectedLines = [99, 100, 999, 1000, 1, 1]
            try check(PasteStyle.lines(sample) == expectedLines[index], "trailing line break counted")
            if let item = shelf.items.first {
                try check(shelf.items.count == 1 && input.string == "🔖" + item.token + "尾", "extra paste attachment")
                styles.append(item.previewURL == nil ? "capsule" : "local")
                if let link = item.previewURL {
                    try check(link.scheme == "local" && editor.localText(link) == sample, "unreadable local paste")
                }
                var panel: AttachmentPreview?
                input.badges.present = { preview, _ in panel = preview }
                shelf.edit?(item)
                guard let opened = panel, opened.field.string == sample else { throw InspectionFailure("paste preview") }
                opened.field.string = "换"
                opened.done.performClick(nil)
                try check(input.string == "🔖" + item.token + "尾" && shelf.composed(input.string) == "🔖换尾", "paste save")
                shelf.expand?(shelf.items[0])
                try check(input.string == "🔖换尾" && shelf.items.isEmpty, "paste expand")
            } else {
                styles.append("inline")
                try check(input.string == "🔖" + sample + "尾", "direct paste")
            }
            let stale = editor.pasteLocation()
            input.setSelectedRange(.init(location: 0, length: 0))
            let before = input.string
            editor.pasteText("迟到", at: stale)
            try check(input.string == before, "late paste after cursor move")
            let prior = editor.pasteLocation()
            editor.replace("新稿")
            input.setSelectedRange(.init(location: 0, length: 0))
            editor.pasteText("迟到", raw: true, at: prior)
            try check(input.string == "新稿", "late raw paste after draft change")
        }
        editor.pasteText(samples[3], raw: true)
        try check(input.string == samples[3] + "新稿" && shelf.items.isEmpty && !sent, "raw paste changed or sent")
        rows.append(styles)
    }
    return rows
}

@MainActor
private func checkMixed(_ body: Workspace) async throws -> Any {
    let editor = body.editor, input = editor.input, shelf = editor.attachments
    editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                  model: "loopback", placeholder: "")
    shelf.vision = true
    editor.replace("👩🏽‍💼末")
    let offset = "👩🏽‍💼".utf16.count
    input.setSelectedRange(.init(location: offset, length: 0))
    let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let urls = try [0, 1, 2].map { index in
        let folder = base.appendingPathComponent(String(index))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("同名 文件.png")
        if index != 1 { try testPNG.write(to: file) }
        return file
    }
    editor.addFiles(urls)
    await editor.pendingRead?.value
    try check(shelf.failed && shelf.items.count == 3 && shelf.items[1].failure != nil &&
              shelf.visibleItems.map(\.name) == Array(repeating: "同名 文件.png", count: 3), "invalid neighbor not surfaced")
    shelf.removeFailed()
    let before = shelf.composition(input.string)
    let ids = shelf.items.map(\.id)
    try check(before.text == "👩🏽‍💼末" && before.chips.map(\.offset) == [offset, offset] &&
              before.chips.compactMap(\.imageIndex) == [0, 1] && Set(before.chips.compactMap(\.imageKey)).count == 2,
              "adjacent images lost their original offsets")
    guard let undo = input.undoManager else { throw InspectionFailure("undo unavailable") }
    undo.removeAllActions()
    undo.groupsByEvent = false
    undo.beginUndoGrouping()
    input.deleteBackward(nil)
    undo.endUndoGrouping()
    try check(shelf.items.map(\.id) == [ids[0]] && shelf.images.count == 1, "removed the wrong neighbor")
    undo.undo()
    try check(shelf.items.map(\.id) == ids && shelf.images.map(\.data) == [testPNG, testPNG], "lost image on undo")
    let after = shelf.composition(input.string)
    try check(after.chips.map(\.label) == before.chips.map(\.label) && input.chipRanges().count == 2, "image index drift")
    let stored = after.draft(keepingImages: true)
    try check(stored.items.compactMap(\.queuedImage) == [0, 1] &&
              stored.items.compactMap(\.imageKey) == after.chips.compactMap(\.imageKey), "queue lost retained image keys")
    return ids
}

@MainActor
private func checkCommands(_ body: Workspace) async throws -> Any {
    let input = body.editor.input, panel = body.completions
    var state = try ShellChecks.state()
    state.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(
        #"{"configured":true,"running":false,"active":0,"stopping":false,"model":"test","workspace":"/workspace"}"#.utf8))
    let examples = (0..<13).map { #"{"name":"task\#($0)","aliases":[],"kind":"template","arguments":true}"# }
    let extra = [
        #"{"name":"reload","aliases":["refresh"],"kind":"builtin","arguments":true}"#,
        #"{"name":"quit","aliases":["q"],"kind":"builtin","arguments":false,"reason":"unsupported"}"#,
        #"{"name":"locked","aliases":[],"kind":"file","arguments":true,"reason":"read_required"}"#,
        #"{"name":"usage","aliases":[],"kind":"builtin","arguments":true}"#,
    ]
    let data = Data(("[" + (extra + examples).joined(separator: ",") + "]").utf8)
    let commands = try JSONDecoder().decode([PromptCommand].self, from: data)
    var submitted = [String](), workflow = [String]()
    body.editor.onSubmit = { submitted.append($0) }
    panel.handleWorkflow = { name, argument in workflow.append(name + " " + argument); return true }
    panel.projectMenu.read = { commands }
    func type(_ text: String) {
        body.editor.replace("")
        body.window?.makeFirstResponder(input)
        input.insertText(text, replacementRange: input.selectedRange())
    }
    for welcome in [true, false] {
        state.selected = welcome ? nil : "main"
        state.rights = .edit
        body.update(state)
        ShellChecks.resize(body, 1280, 1000)
        type("/")
        try await wait { panel.rows.count >= 19 }
        body.layoutSubtreeIfNeeded()
        try check(panel.rows.allSatisfy { NSImage(systemSymbolName: $0.icon, accessibilityDescription: nil) != nil },
                  "missing command icon")
        for height in [1000, 1440] {
            ShellChecks.resize(body, 1280, height)
            let count = panel.list.rootView.items.count
            try check(count == 4 && panel.list.bounds.height == 56 * CGFloat(count) &&
                      panel.frame.height <= 256 && panel.frame.maxY == body.editor.frame.minY - 8,
                      "command viewport \(panel.frame) at height \(height), welcome \(welcome)")
        }
        try check(panel.rows.first(where: { $0.value == "/reload" })?.disabled == welcome, "stale access")
        for index in 1...14 {
            _ = panel.handle(key(125, ""))
            let visible = panel.list.rootView
            try check(visible.items.indices.contains(visible.selected) &&
                      visible.items[visible.selected].value == panel.rows[index].value,
                      "command selection scrolled offscreen at \(index)")
        }
        try check(!panel.list.rootView.items.contains { $0.value == "/usage" }, "scroll did not reveal lower commands")
        type("/u")
        _ = panel.handle(key(124, ""))
        try check(panel.rows.map(\.value) == ["/usage show", "/usage context"], "submenu did not replace parent")
        _ = panel.handle(key(123, ""))
        try check(panel.rows.first?.value == "/usage" && input.string == "/u", "submenu exit wrote text")
        type("/locked")
        try await wait { panel.rows.first?.value == "/locked" }
        try check(panel.rows[0].disabled && panel.rows[0].status.contains("读取"), "missing disabled reason")
        panel.select(0, execute: true)
        try check(input.string == "/locked" && submitted.isEmpty, "disabled command ran")
        type("/q")
        try await wait { panel.rows.first?.value == "/quit" }
        _ = panel.handle(key(36, "\r"))
        try check(input.string == "/q" && submitted.isEmpty, "disabled alias escaped")
        type("/refresh")
        try await wait { panel.rows.first?.value == "/reload" }
        _ = panel.handle(key(36, "\r"))
        try check(input.string == (welcome ? "/refresh" : ""), "alias was not consumed exactly once")
        type("/task12")
        try await wait { panel.rows.first?.value == "/task12" }
        panel.list.rootView.action(0, false)
        try check(input.string == "/task12 " && submitted.isEmpty, "template confirmation sent a message")
        ShellChecks.resize(body, 640, 620)
        type("/ta")
        try await wait { panel.rows.count == 13 }
        body.layoutSubtreeIfNeeded()
        try check(panel.frame.maxY < body.editor.frame.minY && panel.frame.minY >= 0, "narrow commands obscured editor")
        _ = panel.handle(key(53, ""))
    }
    var pending: CheckedContinuation<[PromptCommand], Never>?
    panel.projectMenu.read = { await withCheckedContinuation { pending = $0 } }
    type("/ta")
    try await wait { pending != nil }
    body.editor.replace("后来的草稿")
    pending?.resume(returning: commands)
    await Task.yield()
    try check(panel.isHidden && input.string == "后来的草稿", "late command list overwrote draft")
    return workflow
}

@MainActor
private func queueState(_ id: String, _ state: String) throws -> WorkspaceState {
    var result = try ShellChecks.state()
    let value: [String: Any] = ["state": state, "id": id, "conversation": "main", "seq": 1]
    result.selected = "main"
    result.rights = .edit
    result.active = try JSONDecoder().decode(Run.self, from: JSONSerialization.data(withJSONObject: value))
    result.canSend = !result.active!.state.inFlight
    return result
}

@MainActor
private func checkDelayedQueue(_ body: Workspace) async throws -> Any {
    let queue = body.outbox, editor = body.editor
    let original = try queueState("owner", "running")
    body.update(original)
    let restored = try capsuleReceipts(body)
    let items = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"one","text":"相同","images":0,"mode":"followUp"},{"id":"two","text":"相同","images":0,"mode":"followUp"}]"#.utf8))
    let fresh = try JSONDecoder().decode([QueueItem].self, from: Data(
        #"[{"id":"two","text":"更新","images":0,"mode":"followUp"}]"#.utf8))
    var captured: QueueIntent?
    var pending: CheckedContinuation<[QueueItem], Never>?
    queue.commit = { intent in
        captured = intent
        return await withCheckedContinuation { pending = $0 }
    }
    queue.show(items)
    editor.replace("主草稿")
    queue.edit("one")
    queue.draft?.replace("放弃")
    queue.endEdit()
    try check(queue.items[0].text == "相同" && editor.input.string == "主草稿", "cancel escaped its draft")
    queue.edit("two")
    guard let draft = queue.draft else { throw InspectionFailure("queue editor missing") }
    draft.replace("修改")
    queue.change(.edit, id: "two")
    try await wait { pending != nil && queue.busy }
    try check(captured?.id == "two" && captured?.text == "修改" && captured?.images.isEmpty == true,
              "edited wrong twin")
    var other = original
    other.selected = "other"
    body.update(other)
    try check(queue.draft == nil && queue.items.isEmpty, "leaked queue into another conversation")
    body.update(original)
    editor.replace("新草稿")
    queue.show(fresh)
    pending?.resume(returning: items)
    await Task.yield()
    try await wait { !queue.busy }
    try check(queue.items == fresh && editor.input.string == "新草稿", "stale queue receipt replaced latest selection")
    return [queue.items.map(\.id), queue.items.map(\.text), restored]
}

@MainActor
private func checkBusyRetry(_ body: Workspace) async throws -> Any {
    let shortcuts = try await queueChecks(body, "queue-retry")
    try check(shortcuts.compactMap { $0 as? String } == ["f1", "f2", "主草稿"], "repeated retry")
    let editor = body.editor, queue = body.outbox
    let state = try queueState("busy", "running")
    body.update(state)
    body.window?.makeFirstResponder(editor.input)
    var cancels = 0, attempts = 0
    editor.onCancel = { cancels += 1 }
    queue.commit = { _ in attempts += 1; return [] }
    editor.replace("")
    editor.input.insertText("/usage", replacementRange: editor.input.selectedRange())
    editor.input.keyDown(with: key(36, "\r"))
    try check(body.status.usage.isPresented && editor.input.string.isEmpty && !queue.busy && attempts == 0 &&
              cancels == 0, "local action interrupted active task")
    body.status.closeUsage()
    editor.replace("保留草稿")
    editor.send.perform?()
    try check(cancels == 1 && attempts == 0, "stop enqueued a draft")
    for value in ["cancelled", "uncertain", "completed"] {
        body.update(try queueState("busy", value))
        try check(!queue.handle(key(96, "")) && !queue.handle(key(15, "r", .option)), "unsafe retry")
    }
    try check(attempts == 0 && editor.input.string == "保留草稿", "stale completion removed draft")
    return shortcuts
}

@MainActor
private func checkTransfer(_ body: Workspace) throws -> Any {
    let review = AsideTransfer(body.look)
    var notices = [String]()
    review.notify = { notices.append($0) }
    func update(_ mode: String, _ text: String?, _ answer: String = "answer", writable: Bool = true) throws {
        var proposal = ["answer": answer, "mode": mode] as [String: Any]
        proposal["text"] = text
        proposal["branch"] = true
        let snapshot: [String: Any] = ["items": [["text": "可见正文", "role": "assistant", "id": "answer"]], "side": proposal]
        let decoded = try JSONDecoder().decode(Snapshot.self, from: JSONSerialization.data(withJSONObject: snapshot))
        review.update(decoded, request: "carry-one", writable: writable, sent: false)
    }
    try update("blocked", nil)
    review.transfer.perform?()
    try check(review.selection == nil && !review.transfer.isEnabled, "partial transfer eligible")
    try update("suggestion", "最后一段")
    review.transfer.perform?()
    try check(review.selection?.text == "最后一段" && review.original.string == "最后一段" &&
              notices.last?.contains("主会话") == true, "missing transfer target")
    review.dismiss.perform?()
    try check(review.selection == nil && notices.last == "", "preview cancelled without clearing intent")
    review.transfer.perform?()
    try update("suggestion", "下一段", "stale")
    try check(review.selection == nil && !review.transfer.isEnabled, "stale selection")
    try update("suggestion", "下一段", writable: false)
    review.transfer.perform?()
    try check(review.selection == nil && !review.transfer.isEnabled, "read only preview")
    try update("answer", nil)
    review.transfer.perform?()
    try check(review.selection?.text == "来自侧问\n可见正文", "unmarked answer no longer transferable")
    return notices
}

@MainActor
private func checkRoutes(_ body: Workspace) throws -> Any {
    let checks = ["/btw 问题", "  ? 问题", "?? 原文", "/usage", "/whatever", "! echo", "忙态普通消息"]
    let expected: [String?] = ["问题", "问题", nil, nil, nil, nil, "忙态普通消息"]
    for (index, text) in checks.enumerated() {
        try check(SideQuestions.prompt(text, automatic: true) == expected[index], "wrong automatic route")
        try check(SideQuestions.prompt(text, automatic: false) == (index < 2 ? expected[index] : nil), "wrong main route")
    }
    let input = body.editor.input
    body.editor.automatic = true
    try check(input.toolTip?.contains("连按") == true && input.toolTip?.contains("⌥") == true, "override inaccessible")
    body.editor.automatic = false
    try check(input.toolTip == nil, "stale override")
    return try inspectAside(body)
}
