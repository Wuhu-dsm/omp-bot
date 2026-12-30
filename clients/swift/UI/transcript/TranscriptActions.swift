import AppKit

final class ReadingPane: NSScrollView {
    var onScroll: (() -> Void)?
    var onReachTop: (() -> Void)?
    var onUserScroll: (() -> Void)?

    override func reflectScrolledClipView(_ cView: NSClipView) {
        super.reflectScrolledClipView(cView)
        onScroll?()
    }

    override func scrollWheel(with event: NSEvent) {
        let previous = contentView.bounds.minY
        super.scrollWheel(with: event)
        if event.scrollingDeltaY != 0 { onUserScroll?() }
        if previous > 0, contentView.bounds.minY <= 0 { onReachTop?() }
    }
}

final class DisclosureShortcut: Plane {
    let theme: DesktopAppearance

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: NSRect(x: 92, y: 8, width: 49, height: 18))
        passesClicks = true
        setAccessibilityElement(false)
    }

    required init?(coder: NSCoder) { nil }

    override func draw(_ dirtyRect: NSRect) {
        let pill = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 4, yRadius: 4)
        theme.palette.hover.setFill()
        pill.fill()
        if NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
            theme.palette.ink.setStroke()
            pill.stroke()
        }
        let key = NSAttributedString(string: "Ctrl+T", attributes: [
            .font: theme.font(.micro, face: .ioskeleyMono), .foregroundColor: theme.palette.secondary
        ])
        key.draw(at: NSPoint(x: (bounds.width - key.size().width) / 2, y: (bounds.height - key.size().height) / 2))
    }
}

final class TranscriptCopy: Action {
    var onFocus: ((Bool) -> Void)?

    init(_ theme: DesktopAppearance, _ label: String, text: String = "", source: String, board: NSPasteboard) {
        super.init(theme, label, icon: "doc.on.doc", text: text, role: .caption)
        perform = { [weak self] in
            board.clearContents()
            guard board.setString(source, forType: .string) else { return }
            self?.image = symbol("checkmark", 13)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak self] in
                self?.image = symbol("doc.on.doc", 13)
            }
        }
    }

    required init?(coder: NSCoder) { nil }

    override func becomeFirstResponder() -> Bool {
        guard super.becomeFirstResponder() else { return false }
        onFocus?(true)
        return true
    }

    override func resignFirstResponder() -> Bool {
        guard super.resignFirstResponder() else { return false }
        onFocus?(false)
        return true
    }
}

final class BubbleActions: Plane {
    static let clearance: CGFloat = 24
    private let button: TranscriptCopy
    private var backing: GlassHost?
    private var hovered = false
    private var focused = false
    private var active: Bool { hovered || focused || NSWorkspace.shared.isVoiceOverEnabled }

    init(_ theme: DesktopAppearance, bubble: NSRect, source: String, board: NSPasteboard) {
        button = TranscriptCopy(theme, "复制消息", source: source, board: board)
        var area = bubble
        area.size.height += Self.clearance
        super.init(frame: area)
        passesClicks = true
        button.style = theme.hasScenery ? .subtle : .plain
        button.radius = Self.clearance / 2
        button.place(bounds.width - Self.clearance - 2, bubble.height, Self.clearance, Self.clearance)
        addSubview(button)
        button.alphaValue = active ? 1 : 0
        if active { highlight() }
        button.onFocus = { [weak self] focused in
            self?.focused = focused
            self?.highlight()
        }
        addTrackingArea(.init(rect: .zero, options: [.activeInKeyWindow, .inVisibleRect, .mouseEnteredAndExited],
                              owner: self))
    }

    required init?(coder: NSCoder) { nil }

    override func mouseEntered(with event: NSEvent) { hovered = true; highlight() }
    override func mouseExited(with event: NSEvent) { hovered = false; highlight() }

    override func hitTest(_ point: NSPoint) -> NSView? { active ? super.hitTest(point) : nil }

    private func highlight() {
        let alpha: CGFloat = active ? 1 : 0
        if active && button.theme.usesGlass && backing == nil {
            let glass = GlassHost(button.theme, radius: button.radius)
            glass.frame = button.frame
            glass.alphaValue = button.alphaValue
            addSubview(glass, positioned: .below, relativeTo: button)
            backing = glass
        }
        guard button.theme.animatesControls, window?.isKeyWindow == true else {
            backing?.alphaValue = alpha
            button.alphaValue = alpha
            return
        }
        NSAnimationContext.runAnimationGroup {
            $0.duration = GlassMotion.hoverDuration
            backing?.animator().alphaValue = alpha
            button.animator().alphaValue = alpha
        }
    }
}
