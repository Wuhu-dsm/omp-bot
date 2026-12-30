import SwiftUI

/// One continuous outline through the title, navigation and footer.
/// Only the exposed edge is stroked. The other three edges sit outside the window.
struct NavigationOutline: Shape {
    let rail: CGFloat

    func path(in rect: CGRect) -> Path {
        let x = rect.minX + rail, y = rect.maxY - GlassMetrics.footer
        let r = GlassMetrics.railRadius
        let top = rect.minY
        var p = Path()
        p.move(to: CGPoint(x: rect.minX - 1, y: top))
        p.addLine(to: CGPoint(x: x - r, y: top))
        p.addCurve(to: CGPoint(x: x, y: top + r),
                   control1: CGPoint(x: x - r * 0.3, y: top),
                   control2: CGPoint(x: x, y: top + r * 0.3))
        p.addLine(to: CGPoint(x: x, y: y - r))
        p.addCurve(to: CGPoint(x: x + r, y: y),
                   control1: CGPoint(x: x, y: y - r * 0.3),
                   control2: CGPoint(x: x + r * 0.3, y: y))
        p.addLine(to: CGPoint(x: rect.maxX + 1, y: y))
        p.addLine(to: CGPoint(x: rect.maxX + 1, y: rect.maxY + 1))
        p.addLine(to: CGPoint(x: rect.minX - 1, y: rect.maxY + 1))
        p.closeSubpath()
        return p
    }
}

struct NavigationGlass: View {
    var rail: CGFloat
    let palette: Palette
    let glass: Bool
    let dark: Bool

    @MainActor init(_ look: DesktopAppearance, rail: CGFloat) {
        self.rail = rail
        palette = look.palette
        glass = look.usesGlass
        dark = look.isDark
    }

    var shape: NavigationOutline { NavigationOutline(rail: rail) }

    var washColors: [NSColor] {
        let tint = palette.chrome, foot = palette.statusBar
        guard glass else { return [tint, dark ? foot : tint] }
        return [tint.withAlphaComponent(dark ? 0.34 : 0.39), foot.withAlphaComponent(dark ? 0.26 : 0.32)]
    }

    var body: some View {
        let wash = LinearGradient(colors: washColors.map { Color(nsColor: $0) },
                                  startPoint: .top, endPoint: .bottom)
        ZStack {
            if glass { shape.systemGlass() }
            shape.fill(wash)
            if !glass && !palette.hasScenery {
                shape.fill(LinearGradient(colors: dark ? [.white.opacity(0.075), .clear,
                                                          Color(nsColor: palette.alternate).opacity(0.04)] :
                                              [.white.opacity(0.12), .clear], startPoint: dark ? .topLeading : .top,
                                          endPoint: dark ? .bottomLeading : .bottom))
            }
            if !glass {
                shape.stroke(LinearGradient(colors: [Color(nsColor: palette.shine).opacity(dark ? 0.42 : 0.32), .clear,
                                                     Color(nsColor: palette.line).opacity(dark ? 0.42 : 0.16)],
                                            startPoint: .top, endPoint: .bottom), lineWidth: GlassStroke.hairline)
            }
        }
        .shadow(color: Color(nsColor: palette.shadow).opacity(glass ? 0.16 : dark ? 0.24 : 0.055),
                radius: glass || dark ? 12 : 8, x: 3)
        .environment(\.colorScheme, dark ? .dark : .light)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

final class NavigationGlassHost: NSHostingView<NavigationGlass> {
    convenience init(_ look: DesktopAppearance) {
        self.init(rootView: NavigationGlass(look, rail: 252))
        matchContainer()
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func apply(_ look: DesktopAppearance) { rootView = NavigationGlass(look, rail: rootView.rail) }

    /// Slide a single backing instead of re-creating the material on every spring tick.
    func position(in size: CGSize, rail: CGFloat, visible: CGFloat) {
        if rail != rootView.rail { rootView.rail = rail }
        let turn = GlassMetrics.railRadius
        let offset = visible - rail - max(0, turn - visible)
        place(offset, 0, size.width + rail + turn, size.height)
    }
}
