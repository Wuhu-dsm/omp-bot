import AppKit

/// Hide workspace labels underneath clear panels without disturbing focus or selection.
class GlassOverlay: Plane {
    func revealWorkspaceBackground(behind panels: Panel...) {
        guard let workspace = superview as? Workspace else { return }
        let chrome = workspace.backdrop
        let visible = workspace.look.usesGlass && alphaValue == 1
            ? panels.filter { !$0.isHidden && !$0.bounds.isEmpty } : []
        guard let layer = chrome.layer, !visible.isEmpty else {
            clearCutout(in: workspace)
            return
        }
        let path = CGMutablePath()
        path.addRect(layer.bounds)
        for panel in visible {
            let area = chrome.convertToLayer(chrome.convert(panel.bounds, from: panel))
            path.addRoundedRect(in: area, cornerWidth: panel.radius, cornerHeight: panel.radius)
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let mask = (layer.mask as? CAShapeLayer) ?? CAShapeLayer()
        mask.frame = layer.bounds
        mask.fillRule = .evenOdd
        mask.path = path
        if layer.mask !== mask { layer.mask = mask }
    }

    private func clearCutout(in workspace: Workspace) {
        workspace.backdrop.layer?.mask = nil
    }

    override func viewWillMove(toSuperview next: NSView?) {
        if let workspace = superview as? Workspace {
            clearCutout(in: workspace)
            workspace.backdrop.coveredByPanel = false
        }
        (next as? Workspace)?.backdrop.coveredByPanel = true
        super.viewWillMove(toSuperview: next)
    }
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
    private var highContrast: Bool { NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast }
    private var inside = false
    var focused = false { didSet { if oldValue != focused { outline() } } }
    var embedded = false { didSet { if oldValue != embedded { apply() } } }
    private var rail: Bool { kind == .right }
    fileprivate var radius: CGFloat { kind.radius }

    init(_ theme: DesktopAppearance, _ kind: Kind = .editor) {
        self.theme = theme
        self.kind = kind
        material = GlassHost(theme, radius: kind.radius)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerCurve = .continuous
        install(material)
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
        let shadow = glow ? p.accent : p.shadow
        let edge = highContrast ? p.ink : p.glassFocus.withAlphaComponent(theme.isDark ? 0.49 : 0.48)
        let depth: Float = theme.isDark ? 0.32 : 0.13
        layer.borderWidth = highContrast ? (glow ? 3 : GlassStroke.contrast) : glow ? GlassStroke.editorFocus : GlassStroke.none
        layer.borderColor = edge.cgColor
        layer.shadowColor = shadow.cgColor
        layer.shadowOpacity = glow ? 0.32 : inside ? depth : depth * (kind.isEditor ? 0.65 : 1)
        layer.shadowOffset = .init(width: 0, height: glow ? 0 : 2)
        layer.shadowRadius = glow ? 8 : rail ? 8 : 6
    }

    func setWelcome(_ welcome: Bool) {
        let next: Kind = welcome ? .tray : .editor
        guard kind.isEditor, kind != next else { return }
        kind = next
        apply()
    }

    func apply() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        layer?.cornerRadius = radius
        material.isHidden = embedded
        if embedded {
            layer?.shadowOpacity = 0
            layer?.borderWidth = 0
            return
        }
        let p = theme.palette
        material.rootView = GlassSurface(glass: theme.usesGlass, dark: theme.isDark, radius: radius,
                                         solid: rail ? p.chrome : p.popover, border: p.border, role: .panel)
        outline()
        needsLayout = true
    }

    override func layout() {
        super.layout()
        material.frame = bounds
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        // A filled shadow path shows through clear glass, especially with focus tint.
        let contour = CGPath(roundedRect: bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
        layer?.shadowPath = theme.usesGlass
            ? contour.copy(strokingWithWidth: 5, lineCap: .round, lineJoin: .round, miterLimit: 1)
            : contour
    }
}
