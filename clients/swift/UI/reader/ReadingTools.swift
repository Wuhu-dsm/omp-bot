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
        drawer.onChange = { [weak body] in body?.needsLayout = true }
        body.transcript.onLink = { [weak body] url in body?.openReadingURL(url) }
        body.transcript.onLinesChanged = { [weak self] in self?.search?.changeScope() }
    }

    func handle(_ event: NSEvent) -> Bool {
        if let search { return search.handle(event) }
        if event.keyCode == 53 && !drawer.isHidden { close(); return true }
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
        guard search == nil && drawer.isHidden else { return }
        let input = body.editor.input
        focus = body.window?.firstResponder
        selection = input.selectedRange()
    }

    func open(_ url: URL) {
        guard PreviewPolicy.accept(url) else { return }
        body.aside.close()
        saveFocus()
        drawer.show(url) { [weak self] url in self?.localText?(url) }
        body.needsLayout = true
    }

    func start(_ query: String, links: Bool = false) {
        guard body.card.state?.token == nil, body.state.approval == nil, body.state.review == nil else { return }
        body.aside.close()
        if !drawer.isHidden { close() }
        if let search { search.query(query); return }
        saveFocus()
        let transcript = body.transcript
        restore = transcript.bookmark()
        let panel = ReadingSearch(body.look, links: links, items: { [weak transcript] in transcript?.lines ?? [] }) {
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
        guard search != nil || !drawer.isHidden else { return }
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
            if let selection, NSMaxRange(selection) <= input.string.utf16.count { input.setSelectedRange(selection) }
        }
    }

    func layout(available width: CGFloat, left: CGFloat, bottom: CGFloat) -> CGFloat {
        guard !drawer.isHidden else { return 0 }
        let overlay = width < 680 || drawer.expanded
        let size = overlay ? width : min(580, max(340, (width * 0.4).rounded()))
        return DrawerLayout.place(drawer, left: left, available: width, bottom: bottom, size: size, overlay: overlay)
    }
}

@MainActor
enum DrawerLayout {
    static func place(_ drawer: NSView, left: CGFloat, available: CGFloat, bottom: CGFloat,
                      size: CGFloat, overlay: Bool) -> CGFloat {
        let gap = GlassMetrics.gutter
        // An overlay sits below the native traffic lights and the second title row.
        let top: CGFloat = overlay ? (left == 0 ? 66 : 44) : gap
        let leading: CGFloat = overlay ? gap : 0
        drawer.place(left + available - size + leading, top, size - gap - leading, bottom - top - gap)
        return overlay ? 0 : size
    }
}

extension Workspace {
    func openReadingSearch(_ query: String = "") { reading.start(query) }
    func openReadingURL(_ url: URL) {
        guard card.state?.token == nil, state.approval == nil, state.review == nil else { return }
        reading.open(url)
    }
}
