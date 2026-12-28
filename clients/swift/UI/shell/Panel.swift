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
    private let blur = NSVisualEffectView()
    private let shade = Wash()
    private let seam = CALayer()
    private let halo = CALayer()
    private var inside = false
    var focused = false { didSet { if oldValue != focused { outline() } } }
    var floating = false { didSet { if oldValue != floating { apply() } } }
    private var rail: Bool { kind == .left || kind == .right }
    private var radius: CGFloat {
        switch kind {
        case .left, .right: floating ? 14 : 0
        case .tray: 26
        case .editor: theme.hasScenery ? 23 : 24
        case .notice: 18
        }
    }

    init(_ theme: DesktopAppearance, _ kind: Kind = .editor) {
        self.theme = theme
        self.kind = kind
        super.init(frame: .zero)
        wantsLayer = true
        blur.blendingMode = .withinWindow
        blur.material = .hudWindow
        blur.state = .active
        for view in [blur, shade] as [NSView] {
            view.wantsLayer = true
            view.autoresizingMask = [.width, .height]
            view.layer?.masksToBounds = true
            view.layer?.cornerCurve = .continuous
            if kind == .left { view.layer?.maskedCorners = [.layerMaxXMinYCorner, .layerMaxXMaxYCorner] }
            addSubview(view)
        }
        if rail { shade.layer?.addSublayer(seam) }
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
                fade.duration = 0.2
                line.add(fade, forKey: "focus")
            }
            line.borderColor = color.cgColor
        }
    }

    func apply() {
        let p = theme.palette
        let glass = theme.usesGlass
        blur.isHidden = !glass
        let gradient = shade.gradient
        let fill = rail || kind == .tray ? p.chrome : theme.hasScenery ? p.stock : p.control
        let tint: CGFloat = rail ? (theme.isDark ? 0.42 : 0.34) : kind == .tray ? 0.40 : kind == .editor ? 0.53 : 0.84
        gradient.backgroundColor = (glass ? fill.withAlphaComponent(tint) : fill).cgColor
        gradient.colors = glass && rail ? [p.stock.withAlphaComponent(0.19).cgColor,
                                          p.stock.withAlphaComponent(0).cgColor] : nil
        gradient.startPoint = CGPoint(x: 0.15, y: 0)
        gradient.endPoint = CGPoint(x: 0.85, y: 0.60)
        gradient.cornerRadius = radius
        blur.layer?.cornerRadius = radius
        if rail {
            seam.backgroundColor = (glass ? p.shine.withAlphaComponent(p.shine.alphaComponent * 0.36) : p.line).cgColor
        } else {
            gradient.borderWidth = 1
            gradient.borderColor = (kind == .tray && glass ? p.shine : p.line).cgColor
            halo.cornerRadius = radius + 3
            outline()
        }
        let lifted = kind == .tray || kind == .notice || floating
        layer?.shadowColor = p.shadow.cgColor
        layer?.shadowOpacity = rail && !floating ? 0 : lifted ? (theme.isDark ? 0.31 : 0.11) : (theme.isDark ? 0.2 : 0.07)
        layer?.shadowRadius = lifted ? 19 : 4
        layer?.shadowOffset = .init(width: floating ? 4 : 0, height: lifted ? 10 : 2)
        needsLayout = true
    }

    override func layout() {
        super.layout()
        blur.frame = bounds
        shade.frame = bounds
        if rail {
            seam.frame = CGRect(x: kind == .left ? bounds.width - 1 : 0, y: 0, width: 1, height: bounds.height)
        } else if kind == .editor {
            halo.frame = bounds.insetBy(dx: -3, dy: -3)
        }
        if !rail || floating {
            layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
        }
    }
}
