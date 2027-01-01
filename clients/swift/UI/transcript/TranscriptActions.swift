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
        let label = caption("Ctrl+T")
        label.font = theme.font(.micro, face: .ioskeleyMono)
        label.textColor = theme.palette.secondary
        label.alignment = .center
        label.placeLine(x: 0, centerY: bounds.midY, width: bounds.width)
        label.setAccessibilityElement(false)
        addSubview(label)
        setAccessibilityElement(false)
    }

    required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        let pill = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 4, yRadius: 4)
        theme.palette.hover.setFill()
        pill.fill()
        if NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
            theme.palette.ink.setStroke()
            pill.stroke()
        }
    }
}

final class TranscriptCopy: Action {
    var onFocus: ((Bool) -> Void)?

    init(_ theme: DesktopAppearance, _ label: String, source: String, board: NSPasteboard, size: CGFloat = 14) {
        super.init(theme, label, role: .caption)
        let icon = NianGaoIcon.copy.image(theme, size: size)
        image = icon
        perform = { [weak self] in
            board.clearContents()
            guard board.setString(source, forType: .string), let self else { return }
            image = NianGaoIcon.check.image(theme, size: size)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak self] in
                self?.image = icon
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
    private var hovered = false
    private var focused = false
    private var active: Bool { hovered || focused || NSWorkspace.shared.isVoiceOverEnabled }

    init(_ theme: DesktopAppearance, bubble: NSRect, source: String, board: NSPasteboard,
         replyColumn: CGFloat? = nil) {
        let reply = replyColumn != nil
        let size: CGFloat = reply ? 28 : Self.clearance
        // The floating return button occupies the central 32 points at any scroll offset.
        let column = replyColumn ?? 0
        let clearsCenter = abs(bubble.width + 8 + size / 2 - column / 2) >= 16 + size / 2 + 2
        let side = clearsCenter && column >= max(ReplyBubbles.compactWidth, bubble.width + ReplyBubbles.sideActionWidth)
        button = TranscriptCopy(theme, reply ? "复制回复" : "复制消息", source: source, board: board, size: 18)
        var area = bubble
        if side { area.size.width += size + 8 }
        else { area.size.height += size }
        super.init(frame: area)
        passesClicks = true
        button.radius = size / 2
        if side {
            button.frame = NSRect(x: bubble.width + 8, y: (bubble.height - size) / 2, width: size, height: size)
        } else {
            // TextKit can place the bubble on a half-point boundary.
            // Keep the full copy target inside the reserved inter-message gap.
            button.frame = NSRect(x: reply ? 0 : bounds.width - size - 6, y: bubble.height, width: size, height: size)
        }
        addSubview(button)
        button.alphaValue = active ? 1 : 0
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
        guard button.theme.animatesControls, window?.isKeyWindow == true else {
            button.alphaValue = alpha
            return
        }
        NSAnimationContext.runAnimationGroup {
            $0.duration = DesktopMotion.hoverDuration
            button.animator().alphaValue = alpha
        }
    }
}
