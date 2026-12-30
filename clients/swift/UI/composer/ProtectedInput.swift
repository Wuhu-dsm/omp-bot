import AppKit
import OmpClient

extension Connection {
    func referenceToken(_ entry: ProtectedEntry) async throws -> MentionPage.Item {
        let page = try await mentions(token: "@", scope: "s", aliases: [entry.title], sessions: [:])
        guard let item = page.items.first(where: { $0.kind == "s" && $0.title == entry.title }),
              !item.directory else { throw ClientError.invalidFrame }
        return item
    }
}

extension ChatWindow {
    // An empty welcome editor has no owner yet. Carry exactly this draft
    // across the first successful selection, as for opening a new side topic.
    func claimDraft(keepingModel: Bool = true) async throws {
        guard session.selection == nil else { return }
        let parent = UUID().uuidString, editor = body.editor
        let draft = editor.input.string, range = editor.input.selectedRange()
        let files = editor.attachments.items
        let menu = body.completions.modelsMenu
        let choice = keepingModel ? menu.initial : nil
        let temporary = menu.once, task = menu.taskModel, link = session.connection
        editor.onEdit?("")
        editor.attachments.items = []
        defer {
            if (session.selection == parent || session.selection == nil) &&
                (editor.input.string.isEmpty || editor.input.string == draft) && editor.attachments.items.isEmpty {
                editor.attachments.items = files
                editor.replace(draft)
                if let temporary, session.connection === link { menu.setOnce(temporary) }
                editor.onEdit?(draft)
                editor.input.setSelectedRange(range)
            }
        }
        draftOwner = parent
        try await session.select(parent)
        guard session.selection == parent, session.connection === link,
              editor.input.string.isEmpty, editor.attachments.items.isEmpty else {
            throw ClientError.staleSelection
        }
        if let choice { try await menu.applyInitial(choice, to: parent) }
        menu.moveTaskChoice(task, to: parent)
    }

    func bindProtection() {
        body.editor.protectPaste = { [weak self] field, text, name, original in
            guard let self, let server = session.connection, field.window === window,
                  session.service?.project == true, original == field.pasteLocation() else { return }
            var location = original
            do {
                if session.selection == nil {
                    guard field === body.editor else { throw ClientError.staleSelection }
                    let state = try await server.protectedEntries(nil)
                    guard state.enabled, session.selection == nil, session.connection === server,
                          original == field.pasteLocation() else { throw ClientError.staleSelection }
                    try await claimDraft()
                    location = field.pasteLocation()
                }
                guard let owner = session.selection, session.access == .edit,
                      session.connection === server else { throw ClientError.staleSelection }
                let entry = try await server.protect(text, title: name, conversation: owner)
                let token = try await server.referenceToken(entry)
                guard session.selection == owner, session.connection === server, session.access == .edit,
                      field.window === window, location == field.pasteLocation(), !field.input.hasMarkedText(),
                      field.input.isEditable, !Task.isCancelled else { return }
                field.insertReference(token.value, kind: token.kind, title: token.title,
                                      replacing: location.range, grant: entry.grant)
            } catch {
                body.error.present("保护未完成。请检查项目授权、编辑权及名称是否已用，原文未插入。")
            }
        }
    }
}
