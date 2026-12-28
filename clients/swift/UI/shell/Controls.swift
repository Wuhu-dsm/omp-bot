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

final class Action: NSButton {
    enum Look { case plain, primary, subtle, line, picked, danger, accent }
    let theme: DesktopAppearance
    var style: Look { didSet { needsDisplay = true } }
    var radius: CGFloat = 7
    var leading = false
    var perform: (() -> Void)?
    private var hover: NSTrackingArea?
    private var inside = false
    var pointer: NSCursor { isEnabled ? .pointingHand : .arrow }

    init(_ theme: DesktopAppearance, _ label: String, icon: String? = nil,
         text: String = "", style: Look = .plain, size: CGFloat = 13) {
        self.theme = theme
        self.style = style
        super.init(frame: .zero)
        title = text
        if let icon { image = symbol(icon) }
        font = theme.font(size, weight: style == .primary ? .medium : .regular)
        isBordered = false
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

    override var isEnabled: Bool {
        didSet {
            if oldValue != isEnabled {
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

    override func mouseEntered(with event: NSEvent) { inside = true; needsDisplay = true }
    override func mouseExited(with event: NSEvent) { inside = false; needsDisplay = true }

    override func draw(_ dirtyRect: NSRect) {
        let p = theme.palette
        let active = isEnabled && (inside || isHighlighted)
        let shape = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
        let tint: NSColor
        let background: NSColor
        switch style {
        case .plain: tint = active ? p.ink : p.secondary; background = .clear
        case .subtle: tint = p.ink; background = p.control
        case .picked: tint = p.ink; background = p.picked
        case .line: tint = p.secondary; background = .clear
        case .accent: tint = p.accent; background = p.accent.withAlphaComponent(0.12)
        case .danger: tint = p.error; background = p.error.withAlphaComponent(0.08)
        case .primary:
            tint = isEnabled ? p.sendForeground : p.faint
            background = isEnabled ? p.primary : p.hover
        }
        background.setFill()
        shape.fill()
        if active {
            (isHighlighted ? p.picked : p.hover).setFill()
            shape.fill()
        }
        if style == .line || style == .accent {
            p.border.setStroke()
            shape.stroke()
        }
        let color = isEnabled || style == .primary ? tint : p.faint
        let para = NSMutableParagraphStyle()
        para.lineBreakMode = .byTruncatingTail
        let body = NSAttributedString(string: title, attributes: [.font: font ?? theme.font(13),
            .foregroundColor: color, .paragraphStyle: para])
        let width = image?.size.width ?? 0
        let gap: CGFloat = title.isEmpty || image == nil ? 0 : 7
        let inset: CGFloat = title.isEmpty ? 0 : 9
        let available = max(0, bounds.width - inset * 2 - width - gap)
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

private extension NSImage {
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

final class Panel: Plane {
    private let blur = NSVisualEffectView()
    private let shade = Plane()
    private let theme: DesktopAppearance
    private let radius: CGFloat
    let sidebar: Bool
    var focused = false { didSet { if oldValue != focused { apply() } } }

    init(_ theme: DesktopAppearance, radius: CGFloat = 22, sidebar: Bool = false) {
        self.theme = theme
        self.radius = radius
        self.sidebar = sidebar
        super.init(frame: .zero)
        wantsLayer = true
        blur.blendingMode = .withinWindow
        blur.material = .sidebar
        blur.state = .active
        for surface in [blur as NSView, shade] {
            surface.wantsLayer = true
            surface.layer?.cornerRadius = radius
            surface.layer?.masksToBounds = true
            surface.autoresizingMask = [.width, .height]
            addSubview(surface)
        }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        let p = theme.palette
        let glass = theme.hasScenery && !theme.reduceTransparency && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        blur.isHidden = !glass
        let fill = sidebar ? p.chrome : p.control
        shade.layer?.backgroundColor = (glass ? fill.withAlphaComponent(sidebar ? 0.52 : 0.86) : fill).cgColor
        guard !sidebar else { return }
        shade.layer?.borderColor = (focused ? p.glassFocus : p.border).cgColor
        shade.layer?.borderWidth = 1
        layer?.cornerRadius = radius
        layer?.shadowColor = NSColor.black.cgColor
        layer?.shadowOpacity = theme.isDark ? 0.20 : 0.07
        layer?.shadowRadius = 8
        layer?.shadowOffset = CGSize(width: 0, height: -3)
    }
}
