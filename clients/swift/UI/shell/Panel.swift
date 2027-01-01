import AppKit

class DesktopOverlay: Plane {
    override func viewWillMove(toSuperview next: NSView?) {
        if let workspace = superview as? Workspace {
            workspace.backdrop.coveredByPanel = workspace.subviews.contains {
                $0 !== self && $0 is DesktopOverlay && !$0.isHidden
            }
        }
        (next as? Workspace)?.backdrop.coveredByPanel = true
        super.viewWillMove(toSuperview: next)
    }
}

final class Panel: Plane {
    enum Kind {
        case right, profile, tray, editor, approval, notice, menu, suggestions, info, finder, dialog, settings, card
        case tool, compactTool, command

        var isEditor: Bool { self == .tray || self == .editor }
        var isTool: Bool { self == .tool || self == .compactTool }
        var role: DesktopSurfaceRole {
            switch self {
            case .right, .finder: .canvas
            case .profile: .composer
            case .tray, .editor, .approval: .composer
            case .notice: .popup
            case .menu, .tool, .compactTool: .menu
            case .suggestions: .suggestions
            case .dialog, .info, .command: .dialog
            case .settings: .settings
            case .card: .tile
            }
        }
        var radius: CGFloat {
            switch self {
            case .notice, .approval, .finder: DesktopMetrics.dialogRadius
            case .tray: DesktopMetrics.trayRadius
            case .profile: 17
            case .info, .command: 32
            case .tool: 25
            case .compactTool: 20
            default: role.radius
            }
        }
    }

    private let theme: DesktopAppearance
    private var kind: Kind
    private let backing: DesktopHost
    // AppKit owns the NSView backing layers, including their shadows.
    // Keep both cast shadows on independent layers behind the single fill.
    let ambient = CALayer()
    let contact = CALayer()
    private var separator: CALayer?
    var radius: CGFloat { kind.radius }
    var focused = false { didSet { if oldValue != focused { apply() } } }
    var embedded = false { didSet { if oldValue != embedded { apply() } } }

    init(_ theme: DesktopAppearance, _ kind: Kind = .editor) {
        self.theme = theme
        self.kind = kind
        backing = DesktopHost(theme, role: kind.role, radius: kind.radius)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerCurve = .continuous
        for cast in [ambient, contact] {
            cast.zPosition = -1
            layer?.addSublayer(cast)
        }
        addSubview(backing)
        if kind == .right {
            let rule = CALayer()
            backing.layer?.addSublayer(rule)
            separator = rule
        }
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func setWelcome(_ welcome: Bool) {
        if kind.isEditor { present(welcome ? .tray : .editor) }
    }

    func present(_ next: Kind) {
        guard kind != next else { return }
        kind = next
        apply()
    }

    /// Animate the presentation only. The anchors, focus and hit regions stay put.
    func reveal(fromBelow: Bool, origin: CGFloat = 0.16) {
        guard let layer, theme.animatesControls, !bounds.isEmpty, !isHidden else { return }
        let tool = kind.isTool
        let modal = kind == .command
        let scale: CGFloat = tool ? 0.975 : modal ? 0.98 : 0.95
        let duration = tool ? 0.265 : modal ? 0.25 : DesktopMotion.popoverDuration
        let edge: CGFloat = fromBelow ? 1 : 0
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.toValue = 1
        let pop = CABasicAnimation(keyPath: "transform")
        var start = CATransform3DMakeScale(scale, scale, 1)
        start.m41 = ((tool ? origin : 0.5) - layer.anchorPoint.x) * bounds.width * (1 - scale)
        start.m42 = ((tool ? edge : 0.5) - layer.anchorPoint.y) * bounds.height * (1 - scale)
        start.m42 += (fromBelow ? 1 : -1) * (tool || modal ? 7 : 8)
        pop.fromValue = NSValue(caTransform3D: start)
        pop.toValue = NSValue(caTransform3D: CATransform3DIdentity)
        let group = CAAnimationGroup()
        fade.duration = duration
        pop.duration = duration
        group.animations = [fade, pop]
        group.duration = duration
        group.timingFunction = tool || modal ? CAMediaTimingFunction(controlPoints: 0.2, 0.79, 0.22, 1)
            : CAMediaTimingFunction(controlPoints: 0.15, 1, 0.4, 1)
        layer.add(group, forKey: "popover")
    }

    func apply() {
        guard let layer else { return }
        let palette = theme.palette
        let showFocus = kind.isEditor && focused
        let modal = kind == .settings || kind == .dialog || kind == .finder
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }

        backing.isHidden = embedded
        layer.cornerRadius = radius
        // Assigning a nonzero radius re-enables clipping on NSViewBackingLayer.
        // The rounded body clips its own fill. The shadow carrier must not clip.
        if #available(macOS 14, *) { clipsToBounds = false }
        layer.masksToBounds = false
        contact.shadowOpacity = 0
        if embedded {
            ambient.shadowOpacity = 0
            layer.borderWidth = DesktopStroke.none
            return
        }

        backing.apply(theme, outlines: false, role: kind.role, radius: radius, tool: kind.isTool)
        if kind == .profile {
            backing.layer?.backgroundColor = (palette.dark ? palette.panel : palette.profile).cgColor
        }
        layer.borderColor = palette.ink.cgColor
        layer.borderWidth = palette.highContrast ? (showFocus ? 3 : DesktopStroke.contrast) : DesktopStroke.none
        separator?.backgroundColor = palette.line.cgColor
        separator?.isHidden = kind != .right
        ambient.shadowColor = palette.shadow.cgColor
        if palette.highContrast || kind == .card || kind == .right {
            ambient.shadowOpacity = 0
        } else if kind == .profile {
            DesktopShadow(radius: 18, offset: 4, opacity: palette.dark ? 0.27 : 0.08)
                .apply(to: ambient, palette: palette)
            DesktopShadow(radius: 11, offset: 8, opacity: palette.dark ? 0.18 : 0.14)
                .apply(to: contact, palette: palette)
        } else if kind.isTool || kind == .command {
            let pair = DesktopShadow.command(modal: kind == .command, dark: palette.dark)
            pair.ambient.apply(to: ambient, palette: palette)
            pair.contact.apply(to: contact, palette: palette)
        } else if kind.isEditor || kind == .suggestions || kind == .info || kind == .menu || kind == .approval {
            let outer = kind == .menu ? DesktopShadow.menuSoft : .soft
            let inner = kind == .menu ? DesktopShadow.menuContact : .contact
            outer.apply(to: ambient, palette: palette)
            inner.apply(to: contact, palette: palette)
        } else {
            ambient.shadowOpacity = modal ? 0.22 : 0.16
            ambient.shadowOffset = .init(width: 0, height: modal ? 6 : 2)
            ambient.shadowRadius = modal ? 16 : 9
        }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        backing.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        separator?.frame = NSRect(x: 0, y: 0, width: 1, height: bounds.height)
        let path = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
        for cast in [ambient, contact] {
            cast.frame = bounds
            cast.shadowPath = path
        }
    }
}
