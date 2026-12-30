import AppKit

final class AppWindow: NSWindow {
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, let body = contentView as? Workspace, body.handle(event) { return }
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
