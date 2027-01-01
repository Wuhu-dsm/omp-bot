import AppKit
import OmpClient

@MainActor
final class ReadingTools {
    private unowned let body: Workspace
    let drawer: ReadingDrawer
    private(set) var search: ReadingSearch?
    var localText: ((URL) -> String?)?
    var loadHistory: (() async throws -> Void)?
    private var pending: Task<Void, Never>?
    private var restore: (() -> Void)?
    private var selection: NSRange?
    private weak var focus: NSResponder?

    init(_ body: Workspace) {
        self.body = body
        drawer = ReadingDrawer(body.look)
        drawer.onClose = { [weak self] in self?.close() }
        let shelf = body.editor.attachments
        shelf.preview = { [weak body] url in body?.openReadingURL(url) }
        shelf.revoke = { [weak drawer] url in drawer?.revoke(url) }
        drawer.resolveDocument = { [weak shelf] url in shelf?.selectedDocument(url)?.previewURL }
        body.transcript.onLink = { [weak body] url in body?.openReadingURL(url) }
        body.transcript.onLinesChanged = { [weak self] in
            self?.search?.changeScope()
            self?.body.refreshInspectorActivity()
        }
    }

    func handle(_ event: NSEvent) -> Bool {
        if let search { return search.handle(event) }
        if event.keyCode == 53 && drawer.presented {
            if drawer.expanded { drawer.restoreSplit() }
            else if !drawer.backFromResult() { close() }
            return true
        }
        let flags = event.modifierFlags.intersection([.control, .command, .shift, .option])
        if flags == .option && event.keyCode == 44 || flags == .command && event.keyCode == 3 {
            start("")
            return true
        }
        if flags == .option && event.keyCode == 31 {
            start("", links: true)
            return true
        }
        return false
    }

    private func saveFocus() {
        guard search == nil && !drawer.presented else { return }
        let input = body.editor.input
        focus = body.window?.firstResponder
        selection = input.selectedRange()
    }

    func open(_ url: URL) {
        guard PreviewPolicy.accept(url) else { return }
        body.aside.close()
        saveFocus()
        drawer.show(url) { [weak self] url in self?.localText?(url) }
        body.window?.makeFirstResponder(drawer.readerFocus)
    }

    func open(_ result: ToolReadingResult) {
        body.aside.close()
        saveFocus()
        drawer.show(result)
        body.window?.makeFirstResponder(drawer.readerFocus)
    }

    func start(_ query: String, links: Bool = false) {
        guard body.card.state?.token == nil, body.state.approval == nil, body.state.review == nil else { return }
        body.aside.close()
        if drawer.presented { close() }
        if let search { search.query(query); return }
        saveFocus()
        let transcript = body.transcript
        restore = transcript.bookmark()
        let panel = ReadingSearch(body.look, links: links, transcript: transcript) {
            [weak self] hit, preview in self?.select(hit, preview: preview)
        }
        search = panel
        panel.frame = body.bounds
        panel.autoresizingMask = [.width, .height]
        body.addSubview(panel)
        panel.layoutSubtreeIfNeeded()
        if !links { body.window?.makeFirstResponder(panel.field) }
        panel.query(query)
        if let loadHistory, transcript.hasEarlier {
            pending = Task { [weak self] in
                do { try await loadHistory() }
                catch { if !Task.isCancelled { self?.body.error.present("更早的消息暂时无法读取") } }
            }
        }
    }

    private func select(_ hit: ReadingHit?, preview: Bool) {
        let term = search?.field.stringValue ?? ""
        guard let hit else { close(); return }
        if case .message(let id, let number) = hit.action {
            if !preview, let result = body.transcript.result(id, matching: term, occurrence: number) {
                body.transcript.reveal(id)
                close(keep: true)
                body.openToolResult(result)
                return
            }
            body.transcript.reveal(id, matching: term, occurrence: number)
            if !preview { close(keep: true) }
            return
        }
        if preview { return }
        close()
        switch hit.action {
        case .url(let url): body.openReadingURL(url)
        case .top: if let line = body.transcript.lines.first { body.transcript.reveal(line.id) }
        case .resume: body.window?.makeFirstResponder(body.editor.input)
        case .links: start("", links: true)
        case .message: break
        }
    }

    func close(keep: Bool = false, focus returnFocus: Bool = true) {
        if !returnFocus { drawer.isHidden = true }
        guard search != nil || drawer.presented else { return }
        let preserveSelection = search != nil
        pending?.cancel()
        pending = nil
        search?.removeFromSuperview()
        search = nil
        drawer.clear()
        if !keep && returnFocus { restore?() }
        restore = nil
        body.needsLayout = true
        defer { selection = nil; focus = nil }
        guard returnFocus else { return }
        let input = body.editor.input
        if let focus, focus === body.transcript || (focus as? NSView)?.isDescendant(of: body.transcript) == true {
            body.window?.makeFirstResponder(focus)
        } else if input.isEditable {
            body.window?.makeFirstResponder(input)
            if preserveSelection, let selection, NSMaxRange(selection) <= input.string.utf16.count { input.setSelectedRange(selection) }
        }
    }
}

extension Workspace {
    func openReadingSearch(_ query: String = "") { reading.start(query) }
    func openReadingURL(_ url: URL) {
        guard card.state?.token == nil, state.approval == nil, state.review == nil else { return }
        reading.open(url)
    }

    func openToolResult(_ result: ToolReadingResult) {
        guard card.state?.token == nil, state.approval == nil, state.review == nil else { return }
        reading.open(result)
    }
}
