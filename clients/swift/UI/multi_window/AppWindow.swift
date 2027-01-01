import AppKit

final class AppWindow: NSWindow {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.type == .keyDown, [36, 76].contains(event.keyCode), event.desktopModifiers == [.control],
           let body = contentView as? Workspace, (firstResponder as? NSTextView)?.hasMarkedText() != true {
            let searchEditor = body.reading.search?.field.currentEditor()
            let searching = searchEditor != nil && firstResponder === searchEditor
            let approving = event.keyCode == 36 && body.card.state?.token != nil && !body.card.covered
            if (searching || approving) && body.handle(event) { return true }
        }
        return super.performKeyEquivalent(with: event)
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, let body = contentView as? Workspace, body.handle(event) { return }
        if event.type == .leftMouseDown || event.type == .rightMouseDown {
            (contentView as? Workspace)?.editor.location.dismissIfOutside(event)
        }
        if event.type == .leftMouseDown, let body = contentView as? Workspace,
           !body.backdrop.coveredByPanel, !body.editor.input.hasMarkedText(),
           !body.editor.covered, body.completions.isHidden,
           let hit = body.hitTest(event.locationInWindow) {
            let editor = body.editor
            if !hit.isDescendant(of: editor), firstResponder === editor.input || firstResponder === editor {
                makeFirstResponder(nil)
            } else if hit.isDescendant(of: editor), !hit.isDescendant(of: editor.bar),
                      !hit.isDescendant(of: editor.location), editor.input.isEditable,
                      !(hit is NSControl) {
                makeFirstResponder(editor.input)
            }
        }
        super.sendEvent(event)
    }
}

extension ChatWindow {
    // Keep the last windowed light positions while AppKit moves the title bar between spaces.
    func windowWillEnterFullScreen(_ notification: Notification) { body.changingSpace = true }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) { body.changingSpace = false }
    func windowDidEnterFullScreen(_ notification: Notification) {
        body.setFullScreen(true)
        body.changingSpace = false
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        body.changingSpace = true
        body.setFullScreen(false)
    }

    func windowDidExitFullScreen(_ notification: Notification) { body.restoreWindowedTitle() }
    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        body.setFullScreen(true)
        body.changingSpace = false
    }
}
