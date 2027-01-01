import AppKit
import OmpClient

private struct PairedAction: Decodable {
    let prompt: String
    let conversation, model, effort: String?
    let image: String?
    let overflow, smallWindow: Bool?
    let approvals: [Bool]?
}

/// The fixture supplies actions, never expected answers or a replacement transport.
@MainActor
func pairedWindow(_ root: URL, _ assets: URL) async throws -> Any {
    let actions = try JSONDecoder().decode([PairedAction].self, from: Data(contentsOf: root.appendingPathComponent("steps.json")))
    let defaults = DesktopDefaults(root: root)
    let look = try DesktopAppearance(directory: assets, defaults: defaults)
    let client = ChatWindow(look: look, root: root, defaults: defaults,
                            workspace: root.appendingPathComponent("workspace"), branch: "main", prepare: {})
    defer { client.window.close() }
    try await client.open()
    let session = client.session, body = client.body, editor = body.editor, menu = body.completions.modelsMenu
    try check(!client.window.isVisible && client.window.makeFirstResponder(editor.input), "offscreen editor unavailable")
    try await session.focus(true)
    // The offscreen harness supplies visibility to the real session guard.
    // A background NSWindow reports hidden again on every layout pass.
    if actions.contains(where: { !($0.approvals ?? []).isEmpty }) { body.card.visible = nil }
    var runs = [String](), drafts = [String](), replies = [String](), models = [String](), levels = [String]()
    var decisions = [[String: Any]]()
    for action in actions {
        let name = action.conversation ?? "a"
        if session.selection != name { try await session.select(name) }
        try await wait { session.canSend && session.access == .edit && editor.input.string.isEmpty &&
                        (session.service?.workspace == nil || menu.sessionModel != nil) }
        if action.smallWindow == true {
            let id = "gpt-4"
            if menu.sessionModel != id {
                guard let row = menu.option(id), row.context == 8192 && row.vision != true else {
                    throw InspectionFailure("narrow text-only model unavailable")
                }
                editor.bar.rootView.choose?()
                guard let panel = body.quickPicker else { throw InspectionFailure("missing model chooser") }
                panel.search.stringValue = row.id
                panel.controlTextDidChange(Notification(name: .init("changed")))
                // Immediately confirm before the ranked IPC reply arrives.
                try check(body.handle(key(36, "\r")), "model selection not handled")
                try await wait { body.quickPicker == nil }
                try check(panel.highlighted?.model == id, "search did not select exact model: \(panel.highlighted?.model ?? "nil")")
                let needsConfirmation = (session.snapshot.usage?.used ?? 0) > row.context
                try check((body.sessionSheet != nil) == needsConfirmation, "unexpected context confirmation")
                body.sessionSheet?.confirm.performClick(nil)
                try await wait { menu.sessionModel == id && editor.modelReady }
            }
            try check(menu.option(id)?.context == 8192 && editor.input.isEditable, "lost selected context")
        }
        let previous = session.active?.id
        if action.image != nil, let level = action.effort {
            guard let id = action.model ?? menu.sessionModel, let option = menu.option(id),
                  let from = option.levels.firstIndex(of: menu.preview(option) ?? ""),
                  let to = option.levels.firstIndex(of: level), from != to else {
                throw InspectionFailure("missing level transition for picture")
            }
            editor.input.insertText("^" + id, replacementRange: editor.input.selectedRange())
            try check(body.completions.rows.first?.value == id, "model candidate missing")
            for _ in 0..<abs(from - to) {
                try check(body.handle(key(to < from ? 123 : 124, "", .shift)), "effort key ignored")
            }
            try check(body.handle(key(36, "\r")) && editor.input.string.isEmpty &&
                      menu.once == ModelSelection(model: id, effort: level) &&
                      editor.bar.rootView.model.contains("本轮"), "picture effort was not bound")
        }
        editor.input.insertText(action.prompt, replacementRange: editor.input.selectedRange())
        if action.image == nil, action.model != nil || action.effort != nil {
            guard let id = action.model ?? menu.sessionModel, let option = menu.option(id) else {
                throw InspectionFailure("selection unavailable")
            }
            if let level = action.effort, level != "default" {
                try check(option.levels.contains(level), "unknown effort")
            }
            menu.setOnce(ModelSelection(model: id, effort: action.effort))
        }
        drafts.append(editor.input.string)
        if let path = action.image {
            editor.addFiles([root.appendingPathComponent(path)])
            await editor.pendingRead?.value
            try check(editor.attachments.items.count == 1 && editor.input.chipRanges().count == 1, "missing picture")
            let composition = editor.attachments.composition(editor.input.string)
            try check(composition.text == action.prompt && composition.chips.map(\.offset) == [action.prompt.utf16.count]
                      && composition.chips.compactMap(\.imageIndex) == [0], "picture displaced")
        }
        try check(editor.send.isEnabled, "submit disabled")
        editor.input.keyDown(with: key(36, "\r"))
        for accept in action.approvals ?? [] {
            try await wait { session.approval != nil }
            guard let prompt = session.approval else { throw InspectionFailure("missing prompt") }
            session.approvalVisible(prompt.token)
            if accept { try await wait { session.canApprove } }
            try await session.answer(accept ? .once : .deny, token: prompt.token)
            decisions.append(["call": prompt.toolCallId ?? "", "allow": accept])
        }
        try await wait {
            session.approval != nil || (session.active?.id != previous && session.active?.state.inFlight == false)
        }
        if let prompt = session.approval {
            if let run = session.active { try await session.cancel(run.id) }
            throw InspectionFailure("unexpected SDK approval on call " + (prompt.toolCallId ?? "unknown"))
        }
        guard let run = session.active, run.state == .completed else {
            throw InspectionFailure("unconfirmed turn " + (session.active?.state.rawValue ?? "none"))
        }
        try await wait { session.canSend && editor.input.string.isEmpty }
        if action.smallWindow == true { try check(run.model == "gpt-4", "run used prior model") }
        if action.overflow == true {
            try check(run.reason == "context_recovered" && !body.connectionLine.isHidden &&
                      body.connectionLine.title.stringValue == run.maintenanceStatus,
                      "overflow recovery missing or reported too early")
        }
        let page = try await session.history(limit: 2)
        let cut = page.items.last.flatMap { $0.role == "compaction" ? $0.id : nil }
        try await wait {
            let lines = client.transcript.lines
            if let cut {
                return lines.last?.id == cut && lines.last?.role == "compaction" &&
                    !lines.last!.text.isEmpty && lines.dropLast().last?.id == session.snapshot.items.last?.id &&
                    lines.dropLast().last?.role == "assistant"
            }
            return lines.last?.id == session.snapshot.items.last?.id && lines.last?.role == "assistant"
        }
        runs.append(run.id)
        replies.append(client.transcript.lines.dropLast(cut == nil ? 0 : 1).last?.text ?? "")
        models.append(run.model ?? "")
        levels.append(run.effort ?? "")
    }
    return ["pid": ProcessInfo.processInfo.processIdentifier, "runs": runs, "drafts": drafts, "replies": replies,
            "models": models, "levels": levels, "visible": client.window.isVisible, "decisions": decisions] as [String: Any]
}
