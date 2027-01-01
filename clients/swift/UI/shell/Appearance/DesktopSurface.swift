import SwiftUI

struct DesktopShadow {
    let radius, offset: CGFloat
    let opacity: Float
    static let contact = Self(radius: 4, offset: 2, opacity: 20 / 255)
    static let soft = Self(radius: 8, offset: 2, opacity: 10 / 255)
    static let menuContact = Self(radius: 8, offset: 6, opacity: 41 / 255)
    static let menuSoft = Self(radius: 16, offset: 8, opacity: 31 / 255)

    static func command(modal: Bool, dark: Bool) -> (ambient: Self, contact: Self) {
        switch (modal, dark) {
        case (true, false): (menuSoft, Self(radius: 8, offset: 6, opacity: 36 / 255))
        case (true, true): (Self(radius: 25, offset: 20, opacity: 1 / 3), Self(radius: 10, offset: 5, opacity: 4 / 15))
        case (false, false): (Self(radius: 16, offset: 11, opacity: 32 / 255), Self(radius: 6, offset: 3, opacity: 16 / 255))
        case (false, true): (Self(radius: 19, offset: 12, opacity: 0.4), Self(radius: 5, offset: 2, opacity: 2 / 15))
        }
    }

    @MainActor func apply(to layer: CALayer?, palette: Palette) {
        layer?.shadowColor = palette.shadow.cgColor
        layer?.shadowRadius = radius
        // The shadow sits in a flipped Plane, with positive y toward the footer.
        layer?.shadowOffset = CGSize(width: 0, height: offset)
        layer?.shadowOpacity = palette.highContrast ? 0 : opacity
    }
}

extension View {
    private func desktopShadow(_ shadow: DesktopShadow, palette: Palette) -> some View {
        let color = Color(nsColor: palette.shadow).opacity(palette.highContrast ? 0 : Double(shadow.opacity))
        return self.shadow(color: color, radius: shadow.radius, y: shadow.offset)
    }

    func desktopTrayShadow(palette: Palette) -> some View {
        desktopShadow(.contact, palette: palette).desktopShadow(.soft, palette: palette)
    }
}

enum DesktopSurfaceRole: CaseIterable {
    case canvas, sidebar, panel, popup, control, row, selection, thumb
    case userBubble, agentBubble, code, composer, menu, suggestions, dialog, settings, tile, badge

    var radius: CGFloat {
        switch self {
        case .canvas, .sidebar: 0
        case .userBubble, .agentBubble: DesktopMetrics.bubbleRadius
        case .panel: DesktopMetrics.railRadius
        case .menu, .popup: DesktopMetrics.menuRadius
        case .composer: DesktopMetrics.editorRadius
        case .dialog: DesktopMetrics.dialogRadius
        case .settings: 32
        case .tile, .suggestions: 16
        case .thumb: 14
        case .badge, .row, .selection, .control, .code: DesktopMetrics.controlRadius
        }
    }
}

extension Palette {
    func fill(_ role: DesktopSurfaceRole) -> NSColor {
        switch role {
        case .canvas: stock
        case .sidebar: chrome
        case .panel: panel
        case .popup, .menu: popover
        case .suggestions: dark ? panel : popover
        case .control: control
        case .row: row
        case .selection: picked
        case .thumb: thumb
        case .userBubble: userBubble
        case .agentBubble: agentBubble
        case .code: code
        case .composer: composer
        case .dialog, .settings: dialog
        case .tile: tile
        case .badge: action
        }
    }
}

// A menu is the only surface that may sample its surroundings.
private final class MenuBackground: NSVisualEffectView {
    private let tint = NSView(frame: .zero)

    init() {
        super.init(frame: .zero)
        blendingMode = .withinWindow
        material = .menu
        state = .active
        wantsLayer = true
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        tint.wantsLayer = true
        tint.autoresizingMask = [.width, .height]
        addSubview(tint)
        setAccessibilityElement(false)
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ palette: Palette, tool: Bool = false) {
        let fill = palette.dark ? palette.dialog : palette.popover
        tint.layer?.backgroundColor = (tool ? fill.withAlphaComponent(palette.dark ? 0.97 : 0.96) : palette.menuTint).cgColor
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

private struct MenuBackdrop: NSViewRepresentable {
    let palette: Palette
    func makeNSView(context: Context) -> MenuBackground { MenuBackground() }
    func updateNSView(_ nsView: MenuBackground, context: Context) {
        nsView.appearance = NSAppearance(named: context.environment.colorScheme == .dark ? .darkAqua : .aqua)
        nsView.apply(palette)
    }
}

struct DesktopSurface: View {
    let palette: Palette
    let role: DesktopSurfaceRole
    let radius: CGFloat
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    init(palette: Palette, role: DesktopSurfaceRole = .control, radius: CGFloat? = nil) {
        self.palette = palette
        self.role = role
        self.radius = radius ?? role.radius
    }

    @MainActor init(_ theme: DesktopAppearance, role: DesktopSurfaceRole = .control, radius: CGFloat? = nil) {
        self.init(palette: theme.palette, role: role, radius: radius)
    }

    var body: some View {
        let high = palette.highContrast || contrast == .increased
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        ZStack {
            if role == .menu && palette.allowsMenuBlur && !reduceTransparency && !high {
                MenuBackdrop(palette: palette).clipShape(shape)
            } else {
                shape.fill(Color(nsColor: palette.fill(role)))
            }
            if high {
                shape.strokeBorder(Color(nsColor: palette.ink), lineWidth: DesktopStroke.contrast)
            }
        }
        .environment(\.colorScheme, palette.dark ? .dark : .light)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

struct DesktopInset: View {
    let palette: Palette
    var body: some View { DesktopSurface(palette: palette, role: .control) }
}

struct DesktopSelection: View {
    let palette: Palette
    var body: some View { DesktopSurface(palette: palette, role: .selection) }
}

// A backing, never a second content host. Editors and selection remain mounted.
final class DesktopHost: NSView {
    private(set) var role: DesktopSurfaceRole
    private(set) var radius: CGFloat
    private var menuView: MenuBackground?

    init(_ theme: DesktopAppearance, role: DesktopSurfaceRole = .control, radius: CGFloat? = nil) {
        self.role = role
        self.radius = radius ?? role.radius
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerCurve = .continuous
        layer?.cornerRadius = self.radius
        setAccessibilityElement(false)
        apply(theme)
    }

    required init?(coder: NSCoder) { nil }

    func apply(_ theme: DesktopAppearance, outlines: Bool = true,
               role nextRole: DesktopSurfaceRole? = nil, radius nextRadius: CGFloat? = nil, tool: Bool = false) {
        if let nextRole { role = nextRole }
        if let nextRadius { radius = nextRadius }
        let palette = theme.palette
        appearance = NSAppearance(named: palette.dark ? .darkAqua : .aqua)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        layer?.cornerRadius = radius
        if role == .menu && palette.allowsMenuBlur {
            if menuView == nil {
                let backdrop = MenuBackground()
                backdrop.layer?.cornerRadius = radius
                backdrop.frame = bounds
                backdrop.autoresizingMask = [.width, .height]
                addSubview(backdrop)
                menuView = backdrop
            }
            menuView?.layer?.cornerRadius = radius
            menuView?.apply(palette, tool: tool)
            layer?.backgroundColor = nil
        } else {
            menuView?.removeFromSuperview()
            menuView = nil
            layer?.backgroundColor = (tool && palette.dark ? palette.dialog : palette.fill(role)).cgColor
        }
        layer?.borderColor = palette.ink.cgColor
        layer?.borderWidth = outlines && palette.highContrast ? DesktopStroke.contrast : DesktopStroke.none
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
