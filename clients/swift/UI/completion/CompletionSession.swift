import AppKit
import OmpClient

extension Completions {
    func bind(_ session: DesktopSession) {
        modelsMenu.session = session
        projectMenu.read = { [weak session] in
            guard let connection = session?.connection else { throw ClientError.disconnected }
            return try await connection.commands()
        }
        resolve = { [weak self, weak session] token, scope in
            guard let self, let connection = session?.connection else { throw ClientError.disconnected }
            let list = body.sidebar.host.rootView
            var visible = [String: String]()
            let project = session?.service?.project == true
            let selected = session?.selection
            if project, let selected { visible[selected] = "当前会话" }
            for run in list.runs where run.conversation != selected {
                guard let title = list.names[run.conversation], !title.isEmpty, title.utf16.count <= 256,
                      !ProtectedPaste.matches(title) else { continue }
                visible[run.conversation] = title
                if visible.count == 128 { break }
            }
            let editing = project && session?.access == .edit ? selected : nil
            var aliases = [String]()
            if scope == nil || scope == "s" {
                if let editing {
                    aliases = try await connection.protectedEntries(editing).items.map(\.title)
                } else if !project && body.state.editable {
                    aliases = body.editor.secretNames
                }
            }
            let page = try await connection.mentions(token: token, scope: scope, aliases: Array(aliases.prefix(128)),
                sessions: visible, conversation: connection.supportsTools && (scope == nil || scope == "int") ? editing : nil)
            guard session?.connection === connection, session?.selection == selected else { throw ClientError.disconnected }
            return page
        }
        predict = { [weak session, weak self] before, prefix, sentence in
            guard let session, let connection = session.connection else { return nil }
            let selected = session.selection
            return try await connection.predict(before: before, prefix: prefix,
                after: sentence ? session.active?.id : nil, conversation: selected) { [weak self, weak session] value in
                guard session?.connection === connection, session?.selection == selected else { return }
                self?.body.editor.usage.account(value)
            }
        }
        feedback = { [weak session] ticket, accepted in
            if let connection = session?.connection { Task { try? await connection.feedback(ticket, accepted: accepted) } }
        }
    }

    func models(_ query: String) -> [String] { modelsMenu.matches(query) }

    func pickModel(_ scope: QuickPicker.Scope = .session, query: String = "") {
        let input = body.editor.input
        guard !body.backdrop.coveredByPanel, body.state.canSend, input.isEditable,
              !input.hasMarkedText(), !models("").isEmpty else { return }
        dismiss()
        _ = QuickPicker(body, scope: scope, query: query)
        modelsMenu.loadDirectory()
    }
}
