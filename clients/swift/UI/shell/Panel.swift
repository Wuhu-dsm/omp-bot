import AppKit

final class Wash: Plane {
    let gradient = CAGradientLayer()

    override func makeBackingLayer() -> CALayer { gradient }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

final class Panel: Plane {
    enum Kind {
        case right, tray, editor, notice
        var isEditor: Bool { self == .tray || self == .editor }
        var radius: CGFloat {
            switch self {
            case .right: GlassMetrics.railRadius
            case .editor: GlassMetrics.editorRadius
            case .tray: GlassMetrics.trayRadius
            case .notice: 18
            }
        }
    }
    private let theme: DesktopAppearance
    private var kind: Kind
    private let material: GlassHost
    private let shade = Wash()
    private let innerEdge = CALayer()
    private var nightScene: Bool { theme.hasScenery && theme.isDark }
    private var highContrast: Bool { NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast }
    private var inside = false
    var focused = false { didSet { if oldValue != focused { outline() } } }
    var embedded = false { didSet { if oldValue != embedded { apply() } } }
    private var rail: Bool { kind == .right }
    private var radius: CGFloat { kind.radius }

    init(_ theme: DesktopAppearance, _ kind: Kind = .editor) {
        self.theme = theme
        self.kind = kind
        material = GlassHost(theme, radius: kind.radius)
        super.init(frame: .zero)
        wantsLayer = true
        shade.wantsLayer = true
        shade.gradient.masksToBounds = true
        shade.gradient.cornerCurve = .continuous
        innerEdge.cornerCurve = .continuous
        innerEdge.borderWidth = GlassStroke.hairline
        shade.gradient.addSublayer(innerEdge)
        install(material, shade)
        if kind.isEditor {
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
        guard !embedded, let layer else { return }
        let p = theme.palette
        let glow = kind.isEditor && focused
        let shadow = glow ? p.shadow.blended(withFraction: 0.72, of: p.accent) ?? p.accent : p.shadow
        let rim = theme.usesGlass ? p.shine.withAlphaComponent(theme.isDark ? 0.095 : 0.24) : p.line
        let border: NSColor
        if highContrast { border = glow ? p.ink : p.secondary }
        else if glow || inside { border = p.accent.withAlphaComponent(glow ? 0.23 : 0.14) }
        else { border = rim }
        let depth: Float = nightScene ? 0.24 : theme.isDark ? 0.34 : theme.usesGlass ? 0.16 : 0.14
        let opacity: Float = glow ? (theme.isDark ? 0.30 : 0.23) : kind.isEditor ? depth * 0.5 : depth
        for (target, key, value) in [(layer, "shadowColor", shadow.cgColor), (shade.gradient, "borderColor", border.cgColor)] {
            if theme.animatesControls, let from = target.presentation()?.value(forKey: key) {
                let fade = CABasicAnimation(keyPath: key)
                fade.fromValue = from
                fade.toValue = value
                fade.duration = GlassMotion.hoverDuration
                target.add(fade, forKey: "focus")
            }
        }
        layer.shadowColor = shadow.cgColor
        layer.shadowOpacity = opacity
        layer.shadowOffset = .init(width: 0, height: glow ? 2 : kind.isEditor ? 3 : 5)
        shade.gradient.borderWidth = highContrast ? (glow ? 2 : GlassStroke.contrast) : GlassStroke.none
        shade.gradient.borderColor = border.cgColor
        // Clear glass supplies its own rim. Reserve the inset line for focus and hover.
        let clear = theme.usesGlass
        innerEdge.borderWidth = highContrast || ((clear || kind.isEditor) && !glow && !inside) ? 0 :
            glow ? (clear ? GlassStroke.selection : GlassStroke.focus) : GlassStroke.hairline
        innerEdge.borderColor = (glow ? p.accent.withAlphaComponent(theme.isDark ? 0.42 : 0.30) :
            p.shine.withAlphaComponent(theme.isDark ? 0.10 : 0.30)).cgColor
    }

    func setWelcome(_ welcome: Bool) {
        let next: Kind = welcome ? .tray : .editor
        guard kind.isEditor, kind != next else { return }
        kind = next
        apply()
    }

    func apply() {
        // Update the rim, wash and backdrop together, including on first layout.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let p = theme.palette
        let glass = theme.usesGlass
        shade.gradient.cornerRadius = radius
        innerEdge.cornerRadius = radius - 1
        material.isHidden = !glass || embedded
        shade.isHidden = embedded
        if embedded {
            layer?.shadowOpacity = 0
            shade.gradient.borderWidth = 0
            return
        }
        if !material.isHidden { material.rootView = GlassSurface(theme, radius: radius) }
        let gradient = shade.gradient
        let fill = rail ? p.chrome : kind == .tray ? p.popover : !theme.hasScenery && !theme.isDark ? p.popover :
            kind == .editor && theme.hasScenery ? p.stock : p.control
        let tint: CGFloat
        switch kind {
        case .right: tint = theme.isDark ? 0.14 : 0.12
        case .tray, .editor: tint = theme.isDark ? 0.12 : 0.10
        case .notice: tint = theme.isDark ? 0.18 : 0.15
        }
        // Keep the backing fully opaque without scenery or when transparency is reduced.
        gradient.backgroundColor = (glass ? fill.withAlphaComponent(tint) : fill).cgColor
        gradient.startPoint = CGPoint(x: 0.15, y: 0)
        gradient.endPoint = CGPoint(x: 0.85, y: nightScene ? 0.60 : 1)
        let plain = !theme.hasScenery && !highContrast && !theme.reduceTransparency &&
            !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        if plain {
            gradient.colors = [NSColor.white.withAlphaComponent(theme.isDark ? 0.078 : 0.48).cgColor,
                               NSColor.white.withAlphaComponent(theme.isDark ? 0.016 : 0.095).cgColor,
                               p.shadow.withAlphaComponent(theme.isDark ? 0.13 : 0.035).cgColor]
        } else if glass && kind.isEditor {
            // Water and sky can sit directly behind the draft and the trailing action labels.
            gradient.colors = [p.stock.withAlphaComponent(theme.isDark ? 0.23 : 0.16).cgColor,
                               p.stock.withAlphaComponent(theme.isDark ? 0.42 : 0.25).cgColor]
        } else if glass {
            gradient.colors = [p.shine.withAlphaComponent(nightScene ? 0.045 : 0.08).cgColor,
                               p.stock.withAlphaComponent(nightScene ? 0.17 : 0.14).cgColor]
        } else {
            gradient.colors = nil
        }
        innerEdge.isHidden = highContrast
        layer?.shadowRadius = nightScene ? 13 : rail ? 16 : 12
        outline()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        material.frame = bounds
        shade.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        innerEdge.frame = bounds.insetBy(dx: 1, dy: 1)
        layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
    }
}
