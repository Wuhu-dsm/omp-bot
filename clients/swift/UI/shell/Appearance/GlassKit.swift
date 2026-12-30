import SwiftUI
import OmpClient

enum GlassTextRole: CaseIterable {
    case panelTitle, title, body, bodyStrong, input, label, labelStrong, caption, captionStrong, micro, code
    case emphasis
    case readingBody, readingStrong, readingTitle1, readingTitle2, readingTitle3, readingTitle4, readingTitle5, readingTitle6
    case readingMetric, readingCompactMetric

    var size: CGFloat {
        switch self {
        case .panelTitle: 20
        case .title: 17
        case .input: 15
        case .body, .bodyStrong: 14
        case .label, .labelStrong, .code: 13
        case .caption, .captionStrong: 12
        case .micro: 11
        case .readingMetric: 27
        case .readingCompactMetric: 23
        case .emphasis: 20
        case .readingBody, .readingStrong, .readingTitle6: 16
        case .readingTitle1: 28
        case .readingTitle2: 24
        case .readingTitle3: 21
        case .readingTitle4: 19
        case .readingTitle5: 17
        }
    }

    var weight: NSFont.Weight {
        switch self {
        case .panelTitle, .title, .emphasis: .medium
        case .bodyStrong, .labelStrong, .captionStrong, .readingStrong,
             .readingTitle1, .readingTitle2, .readingTitle3, .readingTitle4, .readingTitle5, .readingTitle6,
             .readingMetric, .readingCompactMetric: .medium
        default: .regular
        }
    }

    var lineHeight: CGFloat {
        switch self {
        case .readingBody, .readingStrong, .readingTitle6: 25
        case .readingTitle1: 34
        case .readingTitle2: 30
        case .readingTitle3: 27
        case .readingTitle4: 25
        case .readingTitle5: 22
        case .readingMetric: 32
        case .readingCompactMetric: 28
        case .panelTitle, .emphasis: 26
        case .title: 23
        case .body, .bodyStrong: 22
        case .input: 23
        case .label, .labelStrong: 18
        case .caption, .captionStrong: 16
        case .micro: 14
        case .code: 20
        }
    }

    var fontName: String {
        if self == .code { return "Ioskeley-Mono" }
        return weight == .regular ? "TsangerJinKai02-W04" : "TsangerJinKai02-W05"
    }
}

extension Font {
    static func glass(_ role: GlassTextRole, size: CGFloat? = nil) -> Font {
        .custom(role.fontName, size: size ?? role.size)
    }
}

enum GlassStroke {
    static let none: CGFloat = 0
    static let hairline: CGFloat = 0.5
    static let separator: CGFloat = 0.5
    static let selection: CGFloat = 0.75
    static let focus: CGFloat = 1.5
    static let contrast: CGFloat = 1.5
}

/// Geometry shared by the AppKit container and SwiftUI surfaces, in points.
enum GlassMetrics {
    static let footer: CGFloat = 30
    static let gutter: CGFloat = 10
    static let controlRadius: CGFloat = 12
    static let railRadius: CGFloat = 20
    static let bubbleRadius: CGFloat = 21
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
    static let hover = Animation.easeOut(duration: hoverDuration)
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
            .animation(animate ? GlassMotion.hover : nil, value: active)
            .onHover { hover.wrappedValue = $0 }
            .onDisappear { hover.wrappedValue = false }
    }
}

// Keep the light grain of the scene behind the glass.
extension Palette {
    var glassWash: [NSColor] { [0.195, 0.16].map { chrome.withAlphaComponent($0) } }
}

enum GlassRole {
    case panel, control

    // Only attenuate the second glint on a control. Text and icons stay opaque.
    var opacity: Double { self == .panel ? 1 : 0.48 }
}

extension Shape {
    @ViewBuilder func systemGlass(_ role: GlassRole = .control) -> some View {
        if #available(macOS 26, *) {
            fill(.clear).glassEffect(.clear, in: self)
                .opacity(role.opacity)
        } else {
            fill(.thinMaterial)
        }
    }
}

/// One material for cards and panels. Density belongs to the content, not the glass.
struct GlassSurface: View {
    let glass: Bool
    let dark: Bool
    let radius: CGFloat
    let solid: NSColor
    let border: NSColor
    var role = GlassRole.control
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        let rim = LinearGradient(colors: [Color(nsColor: border).opacity(dark ? 0.08 : 0.18),
                                          Color(nsColor: border).opacity(0.16),
                                          Color(nsColor: border).opacity(dark ? 0.20 : 0.08)],
                                 startPoint: .top, endPoint: .bottom)
        ZStack {
            if !glass {
                shape.fill(Color(nsColor: solid))
                if contrast == .increased {
                    shape.strokeBorder(Color.primary, lineWidth: GlassStroke.contrast)
                } else {
                    shape.strokeBorder(rim, lineWidth: GlassStroke.hairline)
                }
            } else {
                shape.systemGlass(role)
                if #unavailable(macOS 26) {
                    shape.strokeBorder(rim, lineWidth: GlassStroke.hairline)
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
    field.layer?.backgroundColor = nil
    let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    field.layer?.borderColor = (contrast ? p.ink : p.line).cgColor
    field.layer?.borderWidth = contrast ? GlassStroke.contrast : GlassStroke.none
    field.font = theme.font(.body)
    field.textColor = p.ink
    field.placeholderAttributedString = NSAttributedString(string: placeholder, attributes: [.font: theme.font(.body), .foregroundColor: p.muted])
}

/// Only the backing is hosted here. The AppKit text, focus and scroll views stay mounted.
final class GlassHost: NSHostingView<GlassSurface> {
    convenience init(_ theme: DesktopAppearance, radius: CGFloat) {
        self.init(rootView: GlassSurface(theme, radius: radius))
        matchContainer()
    }

    func apply(_ theme: DesktopAppearance) {
        rootView = GlassSurface(theme, radius: rootView.radius)
    }

    // TextKit positions many independent fragments beneath selectable text.
    static func textSurface(radius: CGFloat, opacity: CGFloat) -> NSView {
        let surface: NSView
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView()
            glass.style = .clear
            glass.cornerRadius = radius
            surface = glass
        } else {
            let material = NSVisualEffectView()
            material.blendingMode = .withinWindow
            material.material = .underWindowBackground
            material.state = .active
            material.wantsLayer = true
            material.layer?.cornerRadius = radius
            material.layer?.masksToBounds = true
            surface = material
        }
        surface.alphaValue = opacity
        surface.wantsLayer = true
        surface.setAccessibilityElement(false)
        return surface
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

extension GlassSurface {
    @MainActor init(_ theme: DesktopAppearance, radius: CGFloat, role: GlassRole = .control) {
        self.init(glass: theme.usesGlass, dark: theme.isDark, radius: radius,
                  solid: theme.palette.control, border: theme.palette.border, role: role)
    }
}

/// Solid and accessibility fallback for inset cards and labels.
private struct InsetFinish<Tile: InsettableShape>: View {
    let tile: Tile
    let palette: Palette
    let badge: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        let dark = scheme == .dark
        if contrast == .increased || reduceTransparency || (palette.hasScenery && !palette.usesGlass) {
            tile.fill(Color(nsColor: palette.control))
                .overlay {
                    if contrast == .increased {
                        tile.strokeBorder(Color(nsColor: palette.ink), lineWidth: GlassStroke.contrast)
                    }
                }
        } else if dark && palette.hasScenery {
            tile.fill(badge ? Color(nsColor: palette.control).opacity(0.40) : Color(nsColor: palette.hover))
        } else {
            let light = Color.white.opacity(dark ? 0.065 : palette.hasScenery ? 0.22 : 0.36)
            let base = Color(nsColor: palette.control).opacity(palette.hasScenery ? 0.34 : 1)
            let tint = Color(nsColor: palette.accent).opacity(badge ? palette.hasScenery ? 0.035 : 0.025 :
                palette.hasScenery ? 0.085 : 0.035)
            tile.fill(base)
                .overlay(tile.fill(LinearGradient(colors: [light, tint], startPoint: .top, endPoint: .bottom)))
                .shadow(color: Color(nsColor: palette.shadow).opacity(badge ? 0 : dark ? 0.22 : 0.075),
                        radius: 2, y: 1)
        }
    }
}

struct GlassInset: View {
    let palette: Palette

    var body: some View {
        let tile = RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous)
        if palette.usesGlass {
            tile.systemGlass().allowsHitTesting(false).accessibilityHidden(true)
        } else {
            InsetFinish(tile: tile, palette: palette, badge: false)
        }
    }
}

/// Move one highlight between rows. Idle rows share the list's backing.
struct GlassSelection: View {
    let palette: Palette
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    private var dark: Bool { scheme == .dark }
    private var ink: Color { Color(nsColor: palette.ink) }
    private var accent: Color { contrast == .increased ? ink : Color(nsColor: palette.accent) }
    private var tile: RoundedRectangle { RoundedRectangle(cornerRadius: GlassMetrics.controlRadius, style: .continuous) }
    var body: some View {
        let fill = LinearGradient(colors: [accent.opacity(dark ? 0.22 : 0.15), accent.opacity(0.055)],
                                  startPoint: .topLeading, endPoint: .bottomTrailing)
        if palette.usesGlass {
            tile.systemGlass()
                .overlay(tile.fill(accent.opacity(dark ? 0.10 : 0.08)))
        } else {
            tile.fill(fill).overlay {
                tile.strokeBorder(contrast == .increased ? ink : accent.opacity(0.24),
                                  lineWidth: contrast == .increased ? GlassStroke.contrast : GlassStroke.selection)
            }
        }
    }
}

struct ProviderMark: View {
    let id: String
    let size: CGFloat
    let look: DesktopAppearance
    var mark: LoginDirectory.Mark?
    private static let cache = NSCache<NSURL, NSImage>()

    private var image: NSImage? {
        let key = mark.map { String($0.icon.dropFirst("provider:".count)) } ?? id
        guard key.wholeMatch(of: /[a-z0-9][a-z0-9._-]{0,63}/) != nil else { return nil }
        let url = look.directory.appendingPathComponent("providers").appendingPathComponent(key + ".svg")
        if let icon = Self.cache.object(forKey: url as NSURL) { return icon }
        guard let icon = NSImage(contentsOf: url), icon.isValid else { return nil }
        icon.isTemplate = true
        Self.cache.setObject(icon, forKey: url as NSURL)
        return icon
    }

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image).renderingMode(.template).resizable().scaledToFit()
            } else if let mark {
                Text(mark.text).lineLimit(1).minimumScaleFactor(0.65)
                    .font(.glass(.labelStrong, size: max(GlassTextRole.caption.size, size * 0.74)))
                    .frame(width: size, height: size)
                    .background(Color(nsColor: look.palette.hover), in: Circle())
            } else {
                Image(systemName: "server.rack").resizable().scaledToFit()
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(Color(nsColor: look.palette.ink))
        .accessibilityLabel(id)
    }
}

/// Model, attachment and prompt labels share the same material and keep their own metrics.
struct GlassBadge: View {
    enum Style { case standard, inline, model, information }
    static let inlineHeight: CGFloat = 20
    let title: String
    let symbol: String
    let palette: Palette
    var style: Style = .standard
    var inline: Bool { style == .inline }
    let glass: Bool
    var provider: String?
    var look: DesktopAppearance?
    var dropsDown = false
    var modified = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        let passive = style == .information
        let ink = passive && contrast != .increased ? palette.secondary : palette.ink
        let role: GlassTextRole = passive ? .caption : style == .standard ? .labelStrong : .captionStrong
        HStack(spacing: inline ? 4 : 6) {
            if let provider, let look { ProviderMark(id: provider, size: 14, look: look) }
            else { Image(systemName: symbol).symbolRenderingMode(.monochrome).foregroundStyle(Color(nsColor: passive ? ink : palette.accent)) }
            Text(title).lineLimit(1).truncationMode(.middle)
            if modified { Circle().fill(Color(nsColor: palette.accent)).frame(width: 5, height: 5) }
            if dropsDown { Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)) }
        }
        .font(.glass(role))
        .foregroundStyle(Color(nsColor: ink))
        .padding(.horizontal, inline ? 7 : 10)
        .frame(height: inline ? Self.inlineHeight : style == .standard ? 27 : 25)
        .background {
            if glass && !reduceTransparency && contrast != .increased {
                Capsule().systemGlass()
            } else if passive && contrast != .increased {
                Capsule().fill(Color(nsColor: palette.control))
            } else if inline {
                GlassSurface(glass: false, dark: scheme == .dark, radius: Self.inlineHeight / 2,
                             solid: palette.control, border: palette.border)
            } else {
                InsetFinish(tile: Capsule(), palette: palette, badge: true)
            }
        }
        .accessibilityElement(children: .combine)
        .help(title)
    }
}
