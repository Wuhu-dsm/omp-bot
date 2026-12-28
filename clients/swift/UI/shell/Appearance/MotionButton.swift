import AppKit

class MotionButton: NSButton {
    let theme: DesktopAppearance
    private var inside = false
    @objc dynamic var rollover: CGFloat = 0 { didSet { needsDisplay = true } }
    @objc dynamic private var press: CGFloat = 0 { didSet { needsDisplay = true } }
    var rolloverDuration: TimeInterval { GlassMotion.hoverDuration }
    var pointer: NSCursor { isEnabled ? .pointingHand : .arrow }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        isBordered = false
        addTrackingArea(.init(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect],
                              owner: self))
    }

    required init?(coder: NSCoder) { nil }

    override var isEnabled: Bool {
        didSet {
            if oldValue != isEnabled {
                rollover = isEnabled && inside ? 1 : 0
                if !isEnabled { press = 0 }
                window?.invalidateCursorRects(for: self)
                needsDisplay = true
            }
        }
    }

    override func resetCursorRects() { addCursorRect(visibleRect, cursor: pointer) }

    override func viewDidHide() {
        super.viewDidHide()
        inside = false
        rollover = 0
        press = 0
    }

    override class func defaultAnimation(forKey key: NSAnimatablePropertyKey) -> Any? {
        switch key {
        case #keyPath(rollover): return CABasicAnimation()
        case #keyPath(press):
            let spring = CASpringAnimation(keyPath: key)
            let omega = 2 * Double.pi / GlassMotion.pressResponse
            spring.mass = 1
            spring.stiffness = omega * omega
            spring.damping = 2 * GlassMotion.pressDamping * omega
            return spring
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
        inside = true
        if isEnabled { feedback(rolloverDuration) { $0.rollover = 1 } }
    }

    override func mouseExited(with event: NSEvent) {
        inside = false
        feedback(rolloverDuration) { $0.rollover = 0 }
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        feedback(0.09) { $0.press = 1 }
        super.mouseDown(with: event)
        feedback(GlassMotion.pressResponse) { $0.press = 0 }
    }

    final override func draw(_ dirtyRect: NSRect) {
        let amount = theme.animatesControls ? press : 0
        if let ctx = NSGraphicsContext.current?.cgContext, amount != 0 {
            let delta = GlassMotion.compression * amount
            ctx.translateBy(x: bounds.midX * delta, y: bounds.midY * delta)
            ctx.scaleBy(x: 1 - delta, y: 1 - delta)
        }
        drawFace(dirtyRect)
    }

    func drawFace(_ dirtyRect: NSRect) {
        if isEnabled && (rollover > 0 || isHighlighted) {
            let tint = theme.palette.hover
            (isHighlighted ? theme.palette.picked : tint.withAlphaComponent(tint.alphaComponent * rollover)).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 9, yRadius: 9).fill()
        }
        super.draw(dirtyRect)
    }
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
