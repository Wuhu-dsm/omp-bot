import AppKit
import OmpClient

extension Completions {
    /// The SDK already supplied the candidate and insertion text. Recheck only
    /// the live authorization that cannot be carried in a completion result.
    func confirmReference(_ item: MentionPage.Item, insertion: String, replacing range: NSRange,
                          failed: @escaping (String) -> Void) -> Task<Void, Never> {
        let editor = body.editor, location = editor.pasteLocation()
        let session = modelsMenu.session
        let owner = session?.selection, connection = session?.connection, requested = resourceGeneration
        return Task { [weak self, weak editor, weak session] in
            guard let self, let editor, let session, let owner, let connection, session.access == .edit,
                  editor.attachments.project else { failed("需要可编辑的项目会话"); return }
            var grant: String?, generation: String?
            if item.kind == "s" {
                let entries = try? await connection.protectedEntries(owner)
                if entries?.enabled == true { grant = entries?.items.first { $0.title == item.title }?.grant }
            } else if connection.supportsTools {
                let data = try? await connection.referenceResources(owner)
                if requested == data?.generation, data?.connected.contains(item.title) == true { generation = requested }
            }
            guard !Task.isCancelled, location == editor.pasteLocation(),
                  session.selection == owner, session.connection === connection, session.access == .edit,
                  editor.input.isEditable, !editor.input.hasMarkedText() else { return }
            guard grant != nil || generation != nil else {
                failed(item.kind == "s" ? "引用已失效，请重新保护" : "集成资源已变化，请重新选择")
                return
            }
            dismiss()
            editor.insertReference(insertion, kind: item.kind, title: item.title, replacing: range,
                                   grant: grant, generation: generation)
        }
    }
}
