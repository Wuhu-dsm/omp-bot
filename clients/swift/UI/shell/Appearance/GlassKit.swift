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

    init(motion: Bool, radius: CGFloat = GlassMetrics.controlRadius) {
        self.motion = motion
        self.radius = radius
    }

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .modifier(GlassFeedback(motion: motion, radius: radius, pressed: configuration.isPressed))
    }
}

/// Every control owns its hover. The overlay stays visible over opaque inset backgrounds.
struct GlassFeedback: ViewModifier {
    let motion: Bool
    let radius: CGFloat
    var pressed = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast
    private var hover = State(initialValue: false)

    func body(content: Content) -> some View {
        let down = enabled && pressed
        let active = enabled && hover.wrappedValue
        let animate = enabled && motion && !reduceMotion
        let tint = down ? 0.16 : active ? 0.085 : 0
        content
            .overlay {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(Color.primary.opacity(contrast == .increased ? tint * 1.45 : tint))
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
            .scaleEffect(animate && down ? 1 - GlassMotion.compression : 1)
            .animation(animate ? GlassMotion.press : nil, value: down)
            .animation(animate ? .easeOut(duration: GlassMotion.hoverDuration) : nil, value: active)
            .onHover { hover.wrappedValue = $0 }
            .onDisappear { hover.wrappedValue = false }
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
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        ZStack {
            if !glass {
                shape.fill(Color(nsColor: solid))
                    .overlay(shape.strokeBorder(contrast == .increased ? Color.primary : Color(nsColor: border).opacity(0.6),
                                                lineWidth: contrast == .increased ? 1.5 : 0.5))
            } else {
                shape.systemGlass()
                if #unavailable(macOS 26) {
                    shape.strokeBorder(Color(nsColor: border).opacity(0.6), lineWidth: 0.5)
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

@MainActor
func styleInsetField(_ field: NSTextField, in theme: DesktopAppearance, placeholder: String) {
    let p = theme.palette
    field.appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
    field.isBezeled = false
    field.drawsBackground = false
    field.wantsLayer = true
    field.layer?.cornerCurve = .continuous
    field.layer?.cornerRadius = GlassMetrics.controlRadius
    field.layer?.backgroundColor = p.hover.cgColor
    field.layer?.borderColor = p.line.cgColor
    field.layer?.borderWidth = 0.5
    field.textColor = p.ink
    field.placeholderAttributedString = NSAttributedString(string: placeholder, attributes: [.foregroundColor: p.muted])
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

/// Local highlights, not a second material. Keep read-only badges flatter than actions.
private struct InsetFinish<Tile: InsettableShape>: View {
    let tile: Tile
    let palette: Palette
    let badge: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        let dark = scheme == .dark
        if contrast == .increased || reduceTransparency {
            tile.fill(Color(nsColor: palette.control))
                .overlay(tile.strokeBorder(Color(nsColor: contrast == .increased ? palette.ink : palette.border),
                                           lineWidth: contrast == .increased ? 1.5 : 0.5))
        } else if dark && palette.hasScenery {
            tile.fill(badge ? Color(nsColor: palette.control).opacity(0.40) : Color(nsColor: palette.hover))
                .overlay(tile.strokeBorder(Color(nsColor: palette.line), lineWidth: 0.5))
        } else {
            let light = Color.white.opacity(dark ? 0.065 : palette.hasScenery ? 0.22 : 0.52)
            let base = Color(nsColor: palette.control).opacity(palette.hasScenery ? 0.34 : 1)
            let tint = Color(nsColor: palette.accent).opacity(badge ? 0.035 : 0.085)
            tile.fill(base)
                .overlay(tile.fill(LinearGradient(colors: [light, tint], startPoint: .top, endPoint: .bottom)))
                .overlay(tile.strokeBorder(Color(nsColor: palette.line).opacity(0.65), lineWidth: 0.5))
                .shadow(color: Color(nsColor: palette.shadow).opacity(badge ? 0 : dark ? 0.22 : 0.075),
                        radius: 2, y: 1)
        }
    }
}

struct GlassInset: View {
    let palette: Palette

    var body: some View {
        InsetFinish(tile: RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous),
                    palette: palette, badge: false)
    }
}

/// Inline placeholders use the shared glass surface. Model indicators remain a quiet inset.
struct GlassBadge: View {
    static let inlineHeight: CGFloat = 20
    let title: String
    let symbol: String
    let palette: Palette
    var inline = false
    var glass = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        HStack(spacing: inline ? 4 : 6) {
            Image(systemName: symbol).foregroundStyle(Color(nsColor: palette.accent))
            Text(title).lineLimit(1).truncationMode(.middle)
        }
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Color(nsColor: palette.ink))
        .padding(.horizontal, inline ? 7 : 10).frame(height: inline ? Self.inlineHeight : 27)
        .background {
            if inline {
                GlassSurface(glass: glass && !reduceTransparency && contrast != .increased,
                             dark: scheme == .dark, radius: 10, solid: palette.control, border: palette.border)
            } else {
                InsetFinish(tile: Capsule(), palette: palette, badge: true)
            }
        }
        .accessibilityElement(children: .combine)
        .help(title)
    }
}
