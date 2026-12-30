import AppKit
import OmpClient

@MainActor
func checkProtectedInput(_ body: Workspace) async throws -> Any {
    var state = WorkspaceState(selected: "main", connected: true, rights: .edit)
    state.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(
        #"{"configured":true,"running":false,"active":0,"stopping":false,"model":"test","project":true}"#.utf8))
    body.update(state)
    let field = body.editor, input = field.input
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    let secret = "postgres://demo:DummyExample123@localhost/test"
    try check(board.setString(secret, forType: .string), "pasteboard")
    let revision = board.changeCount
    field.replace("前替换后")
    input.setSelectedRange(NSRange(location: 1, length: 2))
    let location = field.pasteLocation()
    field.pasteText(secret, raw: true, protection: .cancel, at: location)
    try check(field.pasteLocation() == location && input.string == "前替换后" && field.attachments.items.isEmpty,
              "cancel mutated the selection")
    try check(field.attachments.project, "expected current project policy")
    var approved = [String](), finished = [String]()
    field.protectPaste = { editor, value, name, position in
        guard value == secret, editor === field else { return }
        defer { finished.append(name) }
        approved.append(name)
        await Task.yield()
        guard position == editor.pasteLocation() else { return }
        let alias = name.isEmpty ? "临时-合成" : name
        editor.insertReference("@s:" + alias, kind: "s", title: alias, replacing: position.range,
                               grant: UUID().uuidString.lowercased())
    }
    defer { field.protectPaste = nil }
    field.pasteText(secret, protection: .protect("迟到"), at: location)
    input.setSelectedRange(NSRange(location: 4, length: 0))
    try await wait { finished == ["迟到"] }
    try check(input.string == "前替换后" && field.attachments.items.isEmpty, "late protection replaced another selection")
    for name in ["", "数据源"] {
        try check(field.attachments.project, "lost project policy")
        input.setSelectedRange(location.range)
        field.pasteText(secret, protection: .protect(name))
        try await wait { field.attachments.items.count == 1 }
        guard let item = field.attachments.items.first else { throw InspectionFailure("no protected mention") }
        let composition = field.attachments.composition(input.string)
        let selected = name.isEmpty ? "临时-合成" : name
        try check(!composition.text.contains(secret), "protected value exposed")
        try check(composition.text == "前@s:" + selected + "后", "wrong replacement or neighbors")
        try check(item.reference?.title == selected, "unknown protected label")
        try check(composition.chips.first?.reference?.grant != nil, "missing protected handle")
        input.setSelectedRange(NSRange(location: 1 + item.token.utf16.count, length: 0))
        input.deleteBackward(nil)
        try check(field.attachments.items.isEmpty && input.string == "前后", "secret deletion was not atomic")
        field.replace("前替换后")
    }
    input.setSelectedRange(location.range)
    field.pasteText(secret, protection: .original)
    try check(input.string == "前" + secret + "后" && board.changeCount == revision && board.string(forType: .string) == secret,
              "only explicit original should paste, without modifying the pasteboard")
    return approved
}

extension InputJourney {
    func protection() async throws -> Any {
        let secret = "postgres://demo:Private" + values[0] + "@localhost/test"
        let alias = "测试项目", queue = body.outbox
        try await wait { session.canSend && editor.modelReady && editor.attachments.project }
        try write("主框 ")
        editor.pasteText(secret, protection: .protect(alias))
        try await wait { editor.attachments.items.first?.reference?.grant != nil && editor.modelReady }
        guard let owner = session.selection, let binding = editor.attachments.items.first?.reference else {
            throw InspectionFailure("no protected owner")
        }
        try check(editor.input.string == "主框 @s:" + alias && session.active == nil, "secret draft mutated")
        submit()
        try await wait { session.active?.state == .running && editor.interruptible && received("protected-main") }
        try await referenceBeforeSpace("@s:测试", kind: "s", title: alias)
        try write("队列 @测试")
        let panel = body.completions
        try await wait { !panel.rows.isEmpty }
        guard panel.rows.first?.mention?.kind == "file",
              let index = panel.rows.firstIndex(where: { $0.title == alias && $0.mention?.kind == "s" }),
              let selected = panel.rows[index].mention else {
            throw InspectionFailure("missing mixed file and alias candidates")
        }
        for _ in 0..<index { try check(body.handle(key(125, "")), "move to alias") }
        try check(body.handle(key(48, "")), "confirm mixed alias")
        try await wait { panel.isHidden && editor.attachments.items.first?.reference == binding }
        try check(editor.input.string == "队列 " + selected.replacement, "lost selected alias separator")
        editor.input.insertText("再用", replacementRange: editor.input.selectedRange())
        submit()
        try await wait { !queue.busy && queue.items.count == 1 }
        guard let pending = queue.items.first else { throw InspectionFailure("missing protected follow-up") }
        try check(pending.chips?.first?.reference == binding, "queue lost the non-value handle")
        try check(pending.mode == .followUp && !pending.canAdvance, "protected follow-up offered steering")
        queue.change(.advance, id: pending.id)
        try check(!queue.busy && queue.items.first == pending, "protected follow-up was promoted")
        queue.edit(pending.id)
        guard let draft = queue.draft else { throw InspectionFailure("missing queue editor") }
        draft.input.setSelectedRange(NSRange(location: draft.input.string.utf16.count, length: 0))
        draft.input.insertText(" ", replacementRange: draft.input.selectedRange())
        draft.pasteText(secret, protection: .protect(alias))
        try await wait { draft.attachments.items.count == 2 }
        try check(draft.attachments.items.allSatisfy { $0.reference == binding }, "mismatched queue aliases")
        draft.input.keyDown(with: key(36, "\r"))
        try await wait { queue.draft == nil && queue.items.first?.chips?.count == 2 }
        try signal("protected-queue")
        try await wait { queue.items.isEmpty && client.transcript.lines.count == 4 && session.canSend }
        try await wait { client.sideQuestions.loaded == owner }
        body.aside.overview()
        body.aside.new.perform?()
        try await wait { body.aside.topics.first?.session.canSend == true }
        let side = body.aside.topics[0]
        client.window.makeFirstResponder(side.editor.input)
        side.editor.input.insertText("侧问 ", replacementRange: side.editor.input.selectedRange())
        side.editor.pasteText(secret, protection: .protect(alias))
        try await wait { side.editor.attachments.items.first?.reference == binding }
        side.editor.input.keyDown(with: key(36, "\r"))
        try await wait { side.session.active?.state == .completed && side.session.canSend }
        try check(side.session.snapshot.items.contains { $0.text == "侧问 @s:" + alias },
                  "side history lost protected alias")
        return [owner, side.id]
    }
}
