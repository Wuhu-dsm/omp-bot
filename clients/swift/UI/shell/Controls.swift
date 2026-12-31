import AppKit

final class WorkspaceChrome: Plane {
    var coveredByPanel = false

    // AppKit flattens this view into its parent. Exclude the children while
    // an overlay owns the window, including the keyboard navigation order.
    override func accessibilityChildren() -> [Any]? {
        coveredByPanel ? [] : super.accessibilityChildren()
    }

    override func accessibilityChildrenInNavigationOrder() -> [any NSAccessibilityElementProtocol]? {
        coveredByPanel ? [] : super.accessibilityChildrenInNavigationOrder()
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        coveredByPanel ? nil : super.hitTest(point)
    }
}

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

extension NSTextField {
    func placeLine(x: CGFloat, centerY: CGFloat, width: CGFloat) {
        let height = ceil(intrinsicContentSize.height)
        place(x, centerY - height / 2, width, height)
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
func symbol(_ name: String, _ size: CGFloat = 14, weight: NSFont.Weight = .regular) -> NSImage? {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: size, weight: weight))
}

class Action: MotionButton {
    // These controls paint to their entire bounds, with no AppKit bezel margins.
    override var alignmentRectInsets: NSEdgeInsets { .init() }
    enum Look { case plain, feature, primary, send, subtle, line, picked, danger, accent }
    var style: Look { didSet { needsDisplay = true } }
    var radius: CGFloat = 8
    var leading = false
    var perform: (() -> Void)?
    private var gap: CGFloat { title.isEmpty || image == nil ? 0 : leading ? 9 : 6 }
    private var inset: CGFloat { title.isEmpty ? 0 : style == .subtle ? 11 : 8 }
    private var decoration: CGFloat { inset * 2 + (image?.size.width ?? 0) + gap }

    init(_ theme: DesktopAppearance, _ label: String, icon: String? = nil,
         text: String = "", style: Look = .plain, role: GlassTextRole = .label) {
        self.style = style
        super.init(theme)
        title = text
        if let icon { image = symbol(icon, 13) }
        font = theme.font(style == .primary ? .labelStrong : role)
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

    @objc private func fire() {
        guard isEnabled else { return }
        if let chrome = (window?.contentView as? Workspace)?.backdrop,
           chrome.coveredByPanel && isDescendant(of: chrome) { return }
        perform?()
    }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        let hot = isEnabled ? rollover : 0
        let down = isEnabled && isHighlighted
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
        let tint: NSColor
        let background: NSColor
        let prominent = style == .primary || (style == .send && isEnabled)
        switch style {
        case .plain: tint = hot > 0.4 ? p.ink : p.secondary; background = .clear
        case .feature: tint = p.accent; background = .clear
        case .subtle:
            tint = p.ink
            background = theme.usesGlass ? p.hover : p.control
        case .picked: tint = p.accent; background = p.picked
        case .line: tint = p.secondary; background = .clear
        case .accent: tint = p.accent; background = p.accent.withAlphaComponent(0.12)
        case .danger: tint = p.error; background = p.error.withAlphaComponent(0.08)
        case .send where !isEnabled:
            tint = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? p.ink : p.secondary
            background = p.control.blended(withFraction: 0.08, of: p.ink) ?? p.control
        case .primary, .send:
            tint = p.sendForeground
            background = p.primary.withAlphaComponent(isEnabled ? 1 : 0.69)
        }
        background.setFill()
        shape.fill()
        if prominent {
            let top = NSColor.white.withAlphaComponent(0.27 + 0.14 * hot)
            let y: CGFloat = isFlipped ? 0 : bounds.height
            NSGraphicsContext.saveGraphicsState()
            shape.addClip()
            NSGradient(starting: top, ending: .clear)?.draw(from: .init(x: 0, y: y),
                to: .init(x: 0, y: y + (isFlipped ? 4 : -4)), options: [])
            NSGraphicsContext.restoreGraphicsState()
        }
        if down || hot > 0 {
            let effect = prominent ? p.sendForeground.withAlphaComponent(0.12) : p.hover
            let pressed = prominent ? p.sendForeground.withAlphaComponent(0.18) : p.picked
            (down ? pressed : effect.withAlphaComponent(effect.alphaComponent * hot)).setFill()
            shape.fill()
        }
        if (style == .subtle || style == .line || style == .accent) &&
            NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
            p.ink.setStroke()
            shape.stroke()
        }
        let color = isEnabled || style == .primary || style == .send || style == .line ? tint : p.muted
        let para = NSMutableParagraphStyle()
        para.lineBreakMode = .byTruncatingTail
        let body = NSAttributedString(string: title, attributes: [.font: font ?? theme.font(.label),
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
