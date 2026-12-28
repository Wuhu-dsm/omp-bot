import AppKit

extension NSView {
    func place(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
        let rect = NSRect(x: x.rounded(), y: y.rounded(), width: max(0, width.rounded()), height: max(0, height.rounded()))
        if frame != rect { frame = rect }
    }

    func install(_ children: NSView...) {
        for child in children { addSubview(child) }
    }
}

class Plane: NSView {
    override var isFlipped: Bool { true }
    var passesClicks = false

    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        return passesClicks && hit === self ? nil : hit
    }
}

@MainActor
func caption(_ text: String = "") -> NSTextField {
    let label = NSTextField(labelWithString: text)
    label.lineBreakMode = .byTruncatingTail
    label.maximumNumberOfLines = 1
    label.isSelectable = false
    return label
}

@MainActor
func symbol(_ name: String, _ size: CGFloat = 14) -> NSImage? {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: size, weight: .regular))
}

class Action: MotionButton {
    enum Look { case plain, feature, primary, subtle, line, picked, danger, accent }
    var style: Look { didSet { needsDisplay = true } }
    var radius: CGFloat = 8
    var chevron = false
    var leading = false
    var perform: (() -> Void)?
    private var gap: CGFloat { title.isEmpty || image == nil ? 0 : leading ? 9 : 6 }
    private var inset: CGFloat { title.isEmpty ? 0 : style == .subtle ? 11 : 8 }
    private var decoration: CGFloat { inset * 2 + (image?.size.width ?? 0) + gap + (chevron ? 14 : 0) }
    var idealWidth: CGFloat {
        decoration + ceil((title as NSString).size(withAttributes: [.font: font ?? theme.font(13)]).width)
    }

    init(_ theme: DesktopAppearance, _ label: String, icon: String? = nil,
         text: String = "", style: Look = .plain, size: CGFloat = 13) {
        self.style = style
        super.init(theme)
        title = text
        if let icon { image = symbol(icon, 13) }
        font = theme.font(size, weight: style == .primary ? .medium : .regular)
        setButtonType(.momentaryChange)
        focusRingType = .exterior
        target = self
        action = #selector(fire)
        identify(label)
    }

    required init?(coder: NSCoder) { nil }

    func identify(_ name: String) {
        setAccessibilityLabel(name)
        toolTip = name
    }

    @objc private func fire() { if isEnabled { perform?() } }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        let hot = isEnabled ? rollover : 0
        let down = isEnabled && isHighlighted
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
        let tint: NSColor
        let background: NSColor
        switch style {
        case .plain: tint = hot > 0.4 ? p.ink : p.secondary; background = .clear
        case .feature: tint = p.accent; background = .clear
        case .subtle:
            tint = p.ink
            background = theme.usesGlass ? p.stock.withAlphaComponent(0.87 + hot * 0.13) : p.control
        case .picked: tint = p.accent; background = p.picked
        case .line: tint = p.secondary; background = .clear
        case .accent: tint = p.accent; background = p.accent.withAlphaComponent(0.12)
        case .danger: tint = p.error; background = p.error.withAlphaComponent(0.08)
        case .primary:
            tint = p.sendForeground
            background = p.primary.withAlphaComponent(isEnabled ? 1 : 0.69)
        }
        background.setFill()
        shape.fill()
        if style == .primary {
            let top = NSColor.white.withAlphaComponent(0.27 + 0.14 * hot)
            let y: CGFloat = isFlipped ? 0 : bounds.height
            NSGraphicsContext.saveGraphicsState()
            shape.addClip()
            NSGradient(starting: top, ending: .clear)?.draw(from: .init(x: 0, y: y),
                to: .init(x: 0, y: y + (isFlipped ? 4 : -4)), options: [])
            NSGraphicsContext.restoreGraphicsState()
        }
        if down || hot > 0 {
            let effect = style == .primary ? NSColor.white.withAlphaComponent(0.12) : p.hover
            (down ? p.picked : effect.withAlphaComponent(effect.alphaComponent * hot)).setFill()
            shape.fill()
        }
        if style == .subtle || style == .line || style == .accent {
            (style == .subtle && hot < 0.5 && theme.usesGlass ? p.shine : p.border).setStroke()
            shape.stroke()
        }
        let color = isEnabled || style == .primary || style == .line ? tint : p.muted
        let para = NSMutableParagraphStyle()
        para.lineBreakMode = .byTruncatingTail
        let body = NSAttributedString(string: title, attributes: [.font: font ?? theme.font(13),
            .foregroundColor: color, .paragraphStyle: para])
        let width = image?.size.width ?? 0
        let available = max(0, bounds.width - decoration)
        let len = min(available, ceil(body.size().width))
        let x = leading ? inset : max(inset, ((bounds.width - width - gap - len) / 2).rounded())
        if let image {
            let rect = NSRect(x: x, y: ((bounds.height - image.size.height) / 2).rounded(),
                              width: width, height: image.size.height)
            let icon = image.isTemplate ? image.tinted(style == .subtle ? p.accent : color) : image
            icon.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
        if chevron, let end = symbol("chevron.right", 9)?.tinted(color) {
            end.draw(in: NSRect(x: bounds.width - 18, y: (bounds.height - end.size.height) / 2,
                                width: end.size.width, height: end.size.height))
        }
        if !title.isEmpty {
            body.draw(in: NSRect(x: x + width + gap, y: ((bounds.height - ceil(body.size().height)) / 2).rounded(),
                                 width: len, height: ceil(body.size().height) + 1))
        }
    }
}

extension NSImage {
    func tinted(_ color: NSColor) -> NSImage {
        let source = self
        return NSImage(size: size, flipped: false) { rect in
            source.draw(in: rect)
            color.setFill()
            rect.fill(using: .sourceAtop)
            return true
        }
    }
}
