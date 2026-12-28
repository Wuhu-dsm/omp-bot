import AppKit

final class Wash: Plane {
    let gradient = CAGradientLayer()

    override func makeBackingLayer() -> CALayer { gradient }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

final class Panel: Plane {
    enum Kind { case left, right, tray, editor, notice }
    private let theme: DesktopAppearance
    private let kind: Kind
    private let material: GlassHost
    private let shade = Wash()
    private let halo = CALayer()
    private var inside = false
    var focused = false { didSet { if oldValue != focused { outline() } } }
    var embedded = false { didSet { if oldValue != embedded { apply() } } }
    private var rail: Bool { kind == .left || kind == .right }
    private let radius: CGFloat

    init(_ theme: DesktopAppearance, _ kind: Kind = .editor) {
        self.theme = theme
        self.kind = kind
        switch kind {
        case .left, .right: radius = GlassMetrics.railRadius
        case .editor: radius = GlassMetrics.editorRadius
        case .tray: radius = GlassMetrics.trayRadius
        case .notice: radius = 18
        }
        material = GlassHost(theme, radius: radius)
        super.init(frame: .zero)
        wantsLayer = true
        shade.wantsLayer = true
        shade.gradient.masksToBounds = true
        shade.gradient.cornerCurve = .continuous
        shade.gradient.cornerRadius = radius
        install(material, shade)
        if kind == .editor {
            halo.borderWidth = 3
            halo.cornerCurve = .continuous
            layer?.addSublayer(halo)
            let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseEnteredAndExited],
                                      owner: self)
            addTrackingArea(area)
        }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    override func mouseEntered(with event: NSEvent) { inside = true; outline() }
    override func mouseExited(with event: NSEvent) { inside = false; outline() }

    private func outline() {
        guard kind == .editor else { return }
        let p = theme.palette
        let border = focused ? p.glassFocus : inside ? p.accent.withAlphaComponent(0.52) : p.border
        for (line, color) in [(shade.gradient as CALayer, border), (halo, focused ? p.hover : .clear)] {
            if theme.animatesControls, let from = line.presentation()?.borderColor {
                let fade = CABasicAnimation(keyPath: "borderColor")
                fade.fromValue = from
                fade.toValue = color.cgColor
                fade.duration = GlassMotion.hoverDuration
                line.add(fade, forKey: "focus")
            }
            line.borderColor = color.cgColor
        }
    }

    func apply() {
        let p = theme.palette
        let glass = theme.usesGlass
        // The welcome editor is an inset of the tray. Never refract glass through glass.
        material.isHidden = !glass || embedded
        if !material.isHidden { material.rootView = GlassSurface(theme, radius: radius) }
        let gradient = shade.gradient
        let fill = rail || kind == .tray ? p.chrome : theme.hasScenery ? p.stock : p.control
        let tint: CGFloat
        switch kind {
        case .left, .right: tint = theme.isDark ? 0.31 : 0.23
        case .tray: tint = 0.26
        case .editor: tint = embedded ? 0.57 : 0.41
        case .notice: tint = 0.82
        }
        gradient.backgroundColor = (glass ? fill.withAlphaComponent(tint) : fill).cgColor
        gradient.colors = glass && rail ? [p.stock.withAlphaComponent(0.17).cgColor,
                                          p.stock.withAlphaComponent(0).cgColor] : nil
        gradient.startPoint = CGPoint(x: 0.15, y: 0)
        gradient.endPoint = CGPoint(x: 0.85, y: 0.60)
        gradient.borderWidth = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? 1.5 : 1
        let rim = p.shine.withAlphaComponent(p.shine.alphaComponent * (rail ? 0.52 : 0.7))
        gradient.borderColor = (glass ? rim : p.border).cgColor
        halo.cornerRadius = radius + 3
        outline()
        let lifted = !embedded
        layer?.shadowColor = p.shadow.cgColor
        layer?.shadowOpacity = lifted ? (theme.isDark ? 0.24 : 0.12) : 0.06
        layer?.shadowRadius = lifted ? 13 : 3
        layer?.shadowOffset = .init(width: 0, height: lifted ? 5 : 1)
        needsLayout = true
    }

    override func layout() {
        super.layout()
        material.frame = bounds
        shade.frame = bounds
        if kind == .editor { halo.frame = bounds.insetBy(dx: -3, dy: -3) }
        layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
    }
}
