import AppKit

enum SendPresentation {
    case hidden, send, stop, locked, save

    var icon: NianGaoIcon? {
        switch self {
        case .hidden: nil
        case .send: .arrow
        case .stop: .stop
        case .locked: .lock
        case .save: .check
        }
    }
}

/// Keep one target/action and one focus ring. Only the artwork cross-fades.
final class SendAction: Action {
    private let frames = WindowFrameClock()
    private var faces: [SendPresentation: CGFloat] = [:]
    private(set) var presentation = SendPresentation.hidden
    private var generation: UInt64 = 0
    private var held: UInt64?
    var heldAvailability: Bool? { didSet { needsDisplay = true } }

    // The icon can stay unchanged when a queued run starts or sessions switch.
    var actionID: String? {
        didSet { if oldValue != actionID { generation &+= 1 } }
    }

    override var isEnabled: Bool {
        didSet { if oldValue != isEnabled { generation &+= 1 } }
    }

    // Keep native press tracking, including drag-out cancellation. A click belongs
    // to the one action visible at mouse-down, even if it switches away and back.
    private var acceptsPointer: Bool {
        isEnabled && !isHiddenOrHasHiddenAncestor && faces.count == 1 && (faces[presentation] ?? 0) > 0
    }

    override func mouseDown(with event: NSEvent) {
        guard acceptsPointer else { return }
        held = generation
        defer { held = nil }
        super.mouseDown(with: event)
    }

    override func sendAction(_ action: Selector?, to target: Any?) -> Bool {
        if let held, held != generation || !acceptsPointer { return false }
        return super.sendAction(action, to: target)
    }

    func present(_ next: SendPresentation, stopping: Bool) {
        let label = switch next {
        case .hidden, .send: "发送"
        case .stop: stopping ? "正在中断" : "中断"
        case .locked: "只读"
        case .save: "保存修改"
        }
        if toolTip != label { identify(label) }
        let animated = theme.animatesControls && window?.isKeyWindow == true
        if next == presentation {
            if !animated && frames.isRunning { settle() }
            return
        }
        generation &+= 1
        presentation = next
        image = next.icon?.image(theme, size: 18)
        frames.stop()
        setAccessibilityElement(next != .hidden)
        guard animated else { settle(); return }

        isHidden = false
        let start = CACurrentMediaTime()
        let previous = faces
        frames.start(in: window) { [weak self] now, _ in
            guard let self else { return }
            let elapsed = max(0, now - start)
            let duration = next == .hidden ? DesktopMotion.sendOut : DesktopMotion.sendDelay + DesktopMotion.sendIn
            guard elapsed < duration, theme.animatesControls, window?.isKeyWindow == true else {
                settle()
                return
            }
            let remaining = CGFloat(pow(max(0, 1 - elapsed / DesktopMotion.sendOut), 2))
            faces = previous.mapValues { $0 * remaining }.filter { $0.value > 0 && $0.key != next }
            if next != .hidden {
                // The signed 520 / 42 spring uses unit mass and zero initial velocity.
                let t = max(0, elapsed - DesktopMotion.sendDelay)
                let omega = sqrt(520.0 - 21 * 21) as Double
                let decay = exp(-21 * t) * (cos(omega * t) + 21 / omega * sin(omega * t))
                faces[next] = 1 - (1 - (previous[next] ?? 0)) * CGFloat(decay)
            }
            needsDisplay = true
        }
    }

    private func settle() {
        frames.stop()
        isHidden = presentation == .hidden
        faces = isHidden ? [:] : [presentation: 1]
        needsDisplay = true
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if newWindow == nil { generation &+= 1; settle() }
        super.viewWillMove(toWindow: newWindow)
    }

    override func drawFace(_ dirtyRect: NSRect) {
        for (face, amount) in faces where face != presentation { paint(face, amount) }
        if let amount = faces[presentation] { paint(presentation, amount) }
    }

    private func paint(_ face: SendPresentation, _ amount: CGFloat) {
        guard amount > 0, let glyph = face == presentation ? image : face.icon?.image(theme, size: 18) else { return }
        let p = theme.palette
        let scale = 0.6 + 0.4 * amount
        let side = DesktopMetrics.sendSize * scale
        let enabledAppearance = heldAvailability ?? isEnabled
        let opacity = amount * (enabledAppearance || p.highContrast || face != presentation ? 1 : 0.4)
        let fill, ink: NSColor
        switch face {
        case .locked: (fill, ink) = (p.action, p.sendForeground)
        case .save: (fill, ink) = (p.primary, p.primaryForeground)
        case .stop: (fill, ink) = (p.ink, p.stock)
        default: (fill, ink) = (p.send, p.sendForeground)
        }
        let shape = NSBezierPath(ovalIn: bounds.insetBy(dx: (bounds.width - side) / 2, dy: (bounds.height - side) / 2))
        let hot = isEnabled ? rollover : 0
        let light = 1 + hot * (p.dark ? 0.30 : -0.15)
        if hot > 0, let color = fill.usingColorSpace(.sRGB) {
            NSColor(srgbRed: min(1, color.redComponent * light), green: min(1, color.greenComponent * light),
                    blue: min(1, color.blueComponent * light), alpha: opacity).setFill()
        } else {
            fill.withAlphaComponent(opacity).setFill()
        }
        shape.fill()
        if p.highContrast {
            p.ink.withAlphaComponent(opacity).setStroke()
            shape.lineWidth = DesktopStroke.contrast
            shape.stroke()
        }
        let size = glyph.size.width * scale
        let rect = NSRect(x: bounds.midX - size / 2, y: bounds.midY - size / 2, width: size, height: size)
        glyph.tinted(ink).draw(in: rect, from: .zero, operation: .sourceOver, fraction: opacity,
                               respectFlipped: true, hints: nil)
    }
}

final class AttachmentAction: Action {
    var heldAvailability: Bool? { didSet { needsDisplay = true } }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        let active = isEnabled && isHighlighted
        let amount = active ? 1 : rollover
        if amount > 0 {
            p.action.withAlphaComponent(p.action.alphaComponent * amount).setFill()
            NSBezierPath(ovalIn: bounds).fill()
        }
        let tint = (heldAvailability ?? isEnabled) ? p.ink : p.faint
        image?.tinted(tint).draw(in: NSRect(x: bounds.midX - 9, y: bounds.midY - 9, width: 18, height: 18), from: .zero,
                                 operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
}
