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
                  session.service?.workspace != nil else { failed("请在工作区的可编辑会话中选择引用"); return }
            let data = connection.supportsTools ? try? await connection.referenceResources(owner) : nil
            guard !Task.isCancelled, location == editor.pasteLocation(),
                  session.selection == owner, session.connection === connection, session.access == .edit,
                  editor.input.isEditable, !editor.input.hasMarkedText() else { return }
            guard let requested, requested == data?.generation, data?.connected.contains(item.title) == true else {
                failed("集成资源已变化，请重新选择")
                return
            }
            dismiss()
            editor.insertReference(insertion, kind: item.kind, title: item.title, replacing: range,
                                   generation: requested)
        }
    }
}
