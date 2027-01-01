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
    var radius: CGFloat = DesktopMetrics.controlRadius {
        didSet { needsDisplay = true; noteFocusRingMaskChanged() }
    }
    override var faceRadius: CGFloat { radius }
    var leading = false
    var perform: (() -> Void)?
    private var gap: CGFloat { title.isEmpty || image == nil ? 0 : leading ? 9 : 6 }
    private var inset: CGFloat { title.isEmpty ? 0 : style == .subtle ? 11 : 8 }
    private var decoration: CGFloat { inset * 2 + (image?.size.width ?? 0) + gap }

    init(_ theme: DesktopAppearance, _ label: String, icon: String? = nil,
         text: String = "", style: Look = .plain, role: DesktopTextRole = .label) {
        self.style = style
        super.init(theme)
        title = text
        if style == .primary || style == .subtle || style == .send {
            radius = DesktopMetrics.sendSize / 2
        }
        if let icon { image = symbol(icon, 13) }
        font = theme.font(style == .primary || style == .subtle ? .bodyStrong : role)
        setButtonType(.momentaryChange)
        focusRingType = .exterior
        target = self
        action = #selector(fire)
        setAccessibilityRole(.button)
        setAccessibilityElement(true)
        identify(label)
    }

    required init?(coder: NSCoder) { nil }

    func identify(_ name: String) {
        setAccessibilityLabel(name)
        toolTip = name
    }

    var canDispatch: Bool {
        guard isEnabled else { return false }
        if let chrome = (window?.contentView as? Workspace)?.backdrop,
           chrome.coveredByPanel && isDescendant(of: chrome) { return false }
        return true
    }

    @objc private func fire() {
        guard canDispatch else { return }
        perform?()
    }

    // Borderless NSButtons can dispatch the action yet report failure to VoiceOver.
    // Use the same target as the keyboard and pointer, and dispatch exactly once.
    override func accessibilityPerformPress() -> Bool {
        guard canDispatch, isAccessibilityElement(), !isHiddenOrHasHiddenAncestor else { return false }
        return sendAction(action, to: target)
    }

    func colors(_ p: Palette) -> (ink: NSColor, fill: NSColor) {
        if !isEnabled {
            let filled = style == .primary || style == .subtle || style == .send
            return (p.highContrast ? p.ink : p.muted, filled ? p.action : .clear)
        }
        switch style {
        case .plain: return (rollover > 0.4 ? p.ink : p.secondary, .clear)
        case .feature: return (p.accent, .clear)
        case .subtle: return (p.ink, p.buttonFill(.secondary, hover: rollover, down: isHighlighted))
        case .picked: return (p.ink, p.picked)
        case .line: return (p.secondary, .clear)
        case .accent: return (p.accent, p.accent.withAlphaComponent(0.12))
        case .danger: return (p.error, p.error.withAlphaComponent(0.08))
        case .primary: return (p.primaryForeground, p.buttonFill(.primary, hover: rollover, down: isHighlighted))
        case .send: return (p.sendForeground, p.send)
        }
    }

    override func drawFace(_ dirtyRect: NSRect) {
        let p = theme.palette
        let (color, background) = colors(p)
        let shape = NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius)
        background.setFill()
        shape.fill()
        if isEnabled && style != .primary && style != .subtle && (isHighlighted || rollover > 0) {
            let tint = isHighlighted ? Palette.press : p.hover.withAlphaComponent(p.hover.alphaComponent * rollover)
            tint.setFill()
            shape.fill()
        }
        if p.highContrast && (style != .plain || background.alphaComponent > 0 || isHighlighted || rollover > 0) {
            let w = DesktopStroke.contrast
            let outline = NSBezierPath(roundedRect: bounds.insetBy(dx: w / 2, dy: w / 2),
                                       xRadius: radius, yRadius: radius)
            outline.lineWidth = w
            if !isEnabled { outline.setLineDash([3, 3], count: 2, phase: 0) }
            p.ink.setStroke()
            outline.stroke()
        }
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
            let icon = image.isTemplate ? image.tinted(color) : image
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
