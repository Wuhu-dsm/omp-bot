import AppKit

class MotionButton: NSButton {
    let theme: DesktopAppearance
    private var hover: NSTrackingArea?
    @objc dynamic var rollover: CGFloat = 0 { didSet { needsDisplay = true } }
    @objc dynamic private var press: CGFloat = 0 { didSet { needsDisplay = true } }
    var rolloverDuration: TimeInterval { 0.15 }
    var pointer: NSCursor { isEnabled ? .pointingHand : .arrow }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        isBordered = false
    }

    required init?(coder: NSCoder) { nil }

    override var isEnabled: Bool {
        didSet {
            if oldValue != isEnabled {
                if !isEnabled { rollover = 0; press = 0 }
                window?.invalidateCursorRects(for: self)
                needsDisplay = true
            }
        }
    }

    override func resetCursorRects() { addCursorRect(visibleRect, cursor: pointer) }

    override func updateTrackingAreas() {
        if let hover { removeTrackingArea(hover) }
        let area = NSTrackingArea(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect],
                                  owner: self)
        hover = area
        addTrackingArea(area)
        super.updateTrackingAreas()
    }

    override class func defaultAnimation(forKey key: NSAnimatablePropertyKey) -> Any? {
        switch key {
        case #keyPath(rollover), #keyPath(press): return CABasicAnimation()
        default: return super.defaultAnimation(forKey: key)
        }
    }

    private func feedback(_ duration: TimeInterval, changes: (MotionButton) -> Void) {
        guard theme.animatesControls, window?.isKeyWindow == true else { changes(self); return }
        NSAnimationContext.runAnimationGroup {
            $0.duration = duration
            $0.timingFunction = CAMediaTimingFunction(name: .easeOut)
            changes(animator())
        }
    }

    override func mouseEntered(with event: NSEvent) {
        if isEnabled { feedback(rolloverDuration) { $0.rollover = 1 } }
    }

    override func mouseExited(with event: NSEvent) {
        feedback(rolloverDuration) { $0.rollover = 0 }
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        feedback(0.09) { $0.press = 1 }
        super.mouseDown(with: event)
        feedback(0.14) { $0.press = 0 }
    }

    final override func draw(_ dirtyRect: NSRect) {
        let amount = theme.animatesControls ? press : 0
        if let ctx = NSGraphicsContext.current?.cgContext, amount > 0 {
            ctx.translateBy(x: bounds.width * 0.0175 * amount, y: bounds.height * 0.0175 * amount)
            ctx.scaleBy(x: 1 - amount * 0.035, y: 1 - amount * 0.035)
        }
        drawFace(dirtyRect)
    }

    func drawFace(_ dirtyRect: NSRect) {}
}

extension Landscape {
    func drawPreview(in rect: NSRect, zoom: CGFloat, bias: CGFloat, pressed: Bool) {
        let size = preview.size
        let scale = max(rect.width / size.width, rect.height / size.height) * zoom
        let width = size.width * scale, height = size.height * scale
        let frame = NSRect(x: rect.minX + (rect.width - width) * bias, y: rect.midY - height / 2,
                           width: width, height: height)
        preview.draw(in: frame, from: .zero, operation: .sourceOver, fraction: pressed ? 0.78 : 1,
                     respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high])
    }
}
