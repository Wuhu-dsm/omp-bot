import SwiftUI

/// Geometry shared by the AppKit container and SwiftUI surfaces, in points.
enum GlassMetrics {
    static let footer: CGFloat = 30
    static let gutter: CGFloat = 10
    static let controlRadius: CGFloat = 12
    static let railRadius: CGFloat = 20
    static let editorRadius: CGFloat = 23
    static let trayRadius: CGFloat = 26
}

enum GlassMotion {
    static let compression: CGFloat = 0.035
    static let pressResponse: TimeInterval = 0.22
    static let pressDamping: Double = 0.76
    static let press = Animation.spring(response: pressResponse, dampingFraction: pressDamping)
    static let selection = Animation.spring(response: 0.32, dampingFraction: 0.86)
    static let panelDuration: TimeInterval = 0.30
    static let inputDuration: TimeInterval = 0.21
    static let hoverDuration: TimeInterval = 0.14
}

/// Quiet controls on a shared pane. A highlight replaces a second pane of glass.
struct GlassPress: ButtonStyle {
    let motion: Bool
    let radius: CGFloat
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var hover = State(initialValue: false)

    init(motion: Bool, radius: CGFloat = GlassMetrics.controlRadius) {
        self.motion = motion
        self.radius = radius
    }

    func makeBody(configuration: Configuration) -> some View {
        let pressed = enabled && configuration.isPressed
        let animate = motion && !reduceMotion
        configuration.label
            .contentShape(Rectangle())
            .background(RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(.primary.opacity(pressed ? 0.14 : hover.wrappedValue && enabled ? 0.075 : 0)))
            .scaleEffect(animate && pressed ? 1 - GlassMotion.compression : 1)
            .animation(animate ? GlassMotion.press : nil, value: pressed)
            .animation(animate ? .easeOut(duration: GlassMotion.hoverDuration) : nil, value: hover.wrappedValue)
            .onHover { hover.wrappedValue = $0 }
    }
}

extension Shape {
    @ViewBuilder func systemGlass() -> some View {
        if #available(macOS 26, *) { fill(.clear).glassEffect(.regular, in: self) }
        else { fill(.thinMaterial) }
    }
}

/// One system material per floating group. Child controls only paint their local states.
struct GlassSurface: View {
    let glass: Bool
    let dark: Bool
    let radius: CGFloat
    let solid: NSColor
    let border: NSColor

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        ZStack {
            if !glass {
                shape.fill(Color(nsColor: solid))
                    .overlay(shape.strokeBorder(Color(nsColor: border), lineWidth: 1))
            } else {
                shape.systemGlass()
                if #unavailable(macOS 26) {
                    shape.strokeBorder(Color(nsColor: border), lineWidth: 0.5)
                }
            }
        }
        .environment(\.colorScheme, dark ? .dark : .light)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

extension NSHostingView {
    /// The surrounding window owns placement, including the full-size title bar.
    func matchContainer() {
        sizingOptions = []
        if #available(macOS 13.3, *) { safeAreaRegions = [] }
    }
}

/// Only the backing is hosted here. The AppKit text, focus and scroll views stay mounted.
final class GlassHost: NSHostingView<GlassSurface> {
    convenience init(_ theme: DesktopAppearance, radius: CGFloat) {
        self.init(rootView: GlassSurface(theme, radius: radius))
        matchContainer()
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

extension GlassSurface {
    @MainActor init(_ theme: DesktopAppearance, radius: CGFloat) {
        self.init(glass: theme.usesGlass, dark: theme.isDark, radius: radius,
                  solid: theme.palette.control, border: theme.palette.border)
    }
}

/// Tint for actions inside a panel. Reuse the parent's refraction and depth.
struct GlassInset: View {
    let palette: Palette
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let tile = RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
        tile.fill(Color(nsColor: palette.hover))
            .overlay(tile.strokeBorder(Color(nsColor: contrast == .increased ? palette.ink : palette.line),
                                       lineWidth: contrast == .increased ? 1.5 : 0.7))
    }
}

/// Read-only model / capability indicator. It must not look like a second glass button.
struct GlassBadge: View {
    let title: String
    let symbol: String
    let palette: Palette

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).foregroundStyle(Color(nsColor: palette.accent))
            Text(title).lineLimit(1).truncationMode(.middle)
        }
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Color(nsColor: palette.ink))
        .padding(.horizontal, 10).frame(height: 27)
        .background(Capsule().fill(Color(nsColor: palette.control).opacity(0.40)))
        .overlay(Capsule().strokeBorder(Color(nsColor: palette.line), lineWidth: 0.8))
        .accessibilityElement(children: .combine)
        .help(title)
    }
}
