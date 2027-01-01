import AppKit

// NSButton keeps tracking, native keyboard activation and VoiceOver behaviour.
class MotionButton: NSButton {
    let theme: DesktopAppearance
    private lazy var clock = WindowFrameClock()
    private var inside = false
    private(set) var rollover: CGFloat = 0 {
        didSet { if rollover != oldValue { needsDisplay = true } }
    }
    var rolloverDuration: TimeInterval { DesktopMotion.hoverDuration }
    var pointer: NSCursor { isEnabled ? .pointingHand : .arrow }
    var faceRadius: CGFloat { DesktopMetrics.controlRadius }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        isBordered = false
        focusRingType = .exterior
        addTrackingArea(.init(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .cursorUpdate, .inVisibleRect],
                              owner: self))
    }

    required init?(coder: NSCoder) { nil }

    override var isEnabled: Bool {
        didSet {
            guard isEnabled != oldValue else { return }
            refreshHover(animated: false)
            window?.invalidateCursorRects(for: self)
            needsDisplay = true
        }
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if let window {
            NotificationCenter.default.removeObserver(self, name: NSWindow.didResignKeyNotification, object: window)
        }
        leave()
        super.viewWillMove(toWindow: newWindow)
        if let newWindow {
            NotificationCenter.default.addObserver(self, selector: #selector(leave),
                name: NSWindow.didResignKeyNotification, object: newWindow)
        }
    }

    override func viewDidHide() {
        super.viewDidHide()
        leave()
    }

    @objc private func leave() {
        inside = false
        refreshHover(animated: false)
    }

    override func resetCursorRects() {
        if isEnabled { addCursorRect(visibleRect, cursor: pointer) }
    }

    override func cursorUpdate(with event: NSEvent) {
        guard let window, window.attachedSheet == nil,
              let hit = window.contentView?.hitTest(event.locationInWindow), hit === self || hit.isDescendant(of: self)
        else { return }
        pointer.set()
    }

    override func mouseEntered(with event: NSEvent) {
        inside = true
        refreshHover(animated: true)
    }

    override func mouseExited(with event: NSEvent) {
        inside = false
        refreshHover(animated: true)
    }

    private func refreshHover(animated: Bool) {
        clock.stop()
        let target: CGFloat = isEnabled && inside ? 1 : 0
        let initial = rollover
        let duration = rolloverDuration * Double(abs(initial - target))
        guard duration > 0, animated, theme.animatesControls, window?.isKeyWindow == true else {
            rollover = target
            return
        }
        let start = CACurrentMediaTime()
        clock.start(in: window) { [weak self] now, _ in
            guard let self else { return }
            let t = theme.animatesControls ? min(1, max(0, (now - start) / duration)) : 1
            rollover = target + (initial - target) * CGFloat(pow(1 - t, 3))
            if t >= 1 { clock.stop() }
        }
    }

    override var focusRingMaskBounds: NSRect { bounds }

    override func drawFocusRingMask() {
        NSBezierPath(roundedRect: bounds, xRadius: faceRadius, yRadius: faceRadius).fill()
    }

    final override func draw(_ dirtyRect: NSRect) {
        drawFace(dirtyRect)
    }

    func drawFace(_ dirtyRect: NSRect) {
        if isEnabled && (rollover > 0 || isHighlighted) {
            let p = theme.palette
            (isHighlighted ? Palette.press : p.hover.withAlphaComponent(p.hover.alphaComponent * rollover)).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: faceRadius, yRadius: faceRadius).fill()
        }
        super.draw(dirtyRect)
    }
}
