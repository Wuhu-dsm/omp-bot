import SwiftUI
import OmpClient

enum DesktopStroke {
    static let none: CGFloat = 0
    static let hairline: CGFloat = 0.5
    static let separator: CGFloat = 0.5
    static let selection: CGFloat = 1
    static let focus: CGFloat = 1.5
    static let contrast: CGFloat = 1.5
}

enum DesktopMetrics {
    static func narrow(_ width: CGFloat) -> Bool { width < 840 }
    static func titleHeight(_ height: CGFloat) -> CGFloat { height < 560 ? 47 : 60 }
    static let gutter: CGFloat = 10
    static let railWidth: CGFloat = 78
    static let sidebarMin: CGFloat = 242
    static let sidebarMax: CGFloat = 420
    static let rowHeight: CGFloat = 36
    static let sendSize: CGFloat = 32
    static let controlRadius: CGFloat = 12
    static let railRadius: CGFloat = 20
    static let menuRadius: CGFloat = 20
    static let infoWidth: CGFloat = 392
    static let infoInset: CGFloat = 16
    static let infoGap: CGFloat = 10
    static let infoActionHeight: CGFloat = 36
    static let dialogRadius: CGFloat = 24
    static let editorRadius: CGFloat = 32
    static let trayRadius: CGFloat = 26
    static let messageWidth: CGFloat = 720
    static let bubbleMaxWidth: CGFloat = 520
    static let bubbleRadius: CGFloat = 22
    static let bubbleJoin: CGFloat = 6
    static let bubbleHeight: CGFloat = 44
    static let bubblePaddingX: CGFloat = 15
    static let bubblePaddingY: CGFloat = 11
    static let bubbleGap: CGFloat = 4
    static let groupGap: CGFloat = 16
    static let transcriptSideInset: CGFloat = 9

    static func conversationTop(_ height: CGFloat) -> CGFloat {
        if height <= 530 { return 87 }
        if height <= 651 { return 111 }
        if height <= 740 { return 126 }
        return 132
    }
}

enum DesktopMotion {
    static let panelDuration: TimeInterval = 0.32
    static let focusDuration: TimeInterval = 0.26
    static let suggestionsDuration: TimeInterval = 0.15
    static let popoverDuration: TimeInterval = 0.30
    static let inputDuration: TimeInterval = 0.18
    static let hoverDuration: TimeInterval = 0.12
    static let selectionDuration: TimeInterval = 0.24
    static let enterDuration: TimeInterval = 0.18
    static let typingDelay: TimeInterval = 0.18
    static let sendOut: TimeInterval = 0.09
    static let sendIn: TimeInterval = 0.32
    static let sendDelay: TimeInterval = 0.035
    static let selection = Animation.timingCurve(0.15, 1, 0.4, 1, duration: selectionDuration)
    static let hover = Animation.easeOut(duration: hoverDuration)
}

extension NSHostingView {
    func matchContainer() {
        sizingOptions = []
        if #available(macOS 13.3, *) { safeAreaRegions = [] }
    }
}

@MainActor
func styleInsetField(_ field: NSTextField, in theme: DesktopAppearance, placeholder: String) {
    let p = theme.palette
    field.appearance = NSAppearance(named: p.dark ? .darkAqua : .aqua)
    field.isBezeled = false
    field.drawsBackground = false
    field.wantsLayer = true
    field.focusRingType = .exterior
    field.layer?.cornerCurve = .continuous
    field.layer?.cornerRadius = DesktopMetrics.controlRadius
    field.layer?.backgroundColor = nil
    field.layer?.borderColor = p.border.cgColor
    field.layer?.borderWidth = p.highContrast ? DesktopStroke.contrast : DesktopStroke.none
    field.font = theme.font(.body)
    field.textColor = p.ink
    field.placeholderAttributedString = NSAttributedString(string: placeholder, attributes: [
        .font: theme.font(.body), .foregroundColor: p.muted
    ])
}

extension View {
    /// Delegate enter, exit and overlapping targets to the window. No shared
    /// cursor stack to unbalance when a row is removed under the pointer.
    func buttonPointer(_ available: Bool = true) -> some View {
        modifier(ButtonPointer(available: available))
    }
}

private struct ButtonPointer: ViewModifier {
    let available: Bool
    @Environment(\.isEnabled) private var enabled

    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.pointerStyle(enabled && available ? .link : nil)
        } else {
            content.background {
                if enabled && available {
                    CursorRegion().allowsHitTesting(false).accessibilityHidden(true)
                }
            }
        }
    }
}

/// On 13 and 14 the cursor rect is clipped by the native scroll viewport.
private struct CursorRegion: NSViewRepresentable {
    final class Region: NSView {
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func resetCursorRects() {
            if !visibleRect.isEmpty { addCursorRect(visibleRect, cursor: .pointingHand) }
        }
    }

    func makeNSView(context: Context) -> Region { Region(frame: .zero) }
    func updateNSView(_ view: Region, context: Context) {}
}

struct DesktopPress: ButtonStyle {
    let motion: Bool
    var radius: CGFloat = DesktopMetrics.controlRadius
    var palette: Palette?

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .modifier(DesktopFeedback(motion: motion, radius: radius, pressed: configuration.isPressed,
                                      palette: palette))
    }
}

struct DesktopFeedback: ViewModifier {
    let motion: Bool
    let radius: CGFloat
    var pressed = false
    var palette: Palette?
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.controlActiveState) private var windowState
    private var hovering = State(initialValue: false)

    init(motion: Bool, radius: CGFloat, pressed: Bool = false, palette: Palette? = nil) {
        self.motion = motion
        self.radius = radius
        self.pressed = pressed
        self.palette = palette
    }

    func body(content: Content) -> some View {
        let active = enabled && windowState != .inactive
        let highlighted = active && hovering.wrappedValue
        let down = active && pressed
        let animate = active && motion && !reduceMotion
        let tile = RoundedRectangle(cornerRadius: radius, style: .continuous)
        let hover = palette.map { Color(nsColor: $0.hover) } ?? Color.primary.opacity(0.06)
        let hold = Color(nsColor: Palette.press)
        content
            .overlay {
                tile.fill(down ? hold : highlighted ? hover : .clear)
                    .overlay {
                        if contrast == .increased && (down || highlighted) {
                            tile.strokeBorder(Color.primary, lineWidth: DesktopStroke.contrast)
                        }
                    }
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .animation(animate ? DesktopMotion.hover : nil, value: highlighted)
            .buttonPointer()
            .onHover { hovering.wrappedValue = active && $0 }
            .onDisappear { hovering.wrappedValue = false }
    }
}

extension Palette {
    static var press: NSColor { .black.withAlphaComponent(0.10) }

    /// The secondary button sits on the composer. Resolve its translucent
    /// neutral fill before applying brightness, including on the light theme.
    func buttonFill(_ kind: DesktopButtonStyle.Kind, hover: CGFloat, down: Bool,
                    surface: NSColor? = nil) -> NSColor {
        let base: NSColor
        switch kind {
        case .primary: base = primary
        case .secondary:
            base = (surface ?? composer).blended(withFraction: action.alphaComponent,
                                                 of: action.withAlphaComponent(1)) ?? action
        case .close: base = tile
        }
        guard (down || hover > 0), let color = base.usingColorSpace(.sRGB) else { return base }
        let factor: CGFloat
        if kind == .primary {
            factor = down ? (dark ? 0.95 : 0.90) : 1 + hover * (dark ? 0.10 : -0.05)
        } else {
            factor = down ? (dark ? 0.90 : 0.965) : 1 + hover * (dark ? 0.15 : -0.025)
        }
        return NSColor(srgbRed: min(1, color.redComponent * factor),
                       green: min(1, color.greenComponent * factor),
                       blue: min(1, color.blueComponent * factor), alpha: color.alphaComponent)
    }
}

struct DesktopButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, close }
    let palette: Palette
    let motion: Bool
    let kind: Kind
    let fullWidth: Bool
    let height: CGFloat?
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.controlActiveState) private var window
    private var hover = State(initialValue: false)

    init(palette: Palette, motion: Bool, kind: Kind, fullWidth: Bool = false, height: CGFloat? = nil) {
        self.palette = palette
        self.motion = motion
        self.kind = kind
        self.fullWidth = fullWidth
        self.height = height
    }

    func makeBody(configuration: Configuration) -> some View {
        let close = kind == .close
        let active = enabled && window != .inactive
        let over = active && hover.wrappedValue
        let strongDisabled = palette.highContrast && !enabled
        let down = active && configuration.isPressed
        let wide = fullWidth && !close
        let fill = strongDisabled ? palette.control :
            palette.buttonFill(kind, hover: over ? 1 : 0, down: down, surface: wide ? palette.dialog : nil)
        let ink = kind == .primary && !strongDisabled ? palette.primaryForeground : palette.ink
        let size: CGFloat = close ? 28 : height ?? (wide ? DesktopMetrics.infoActionHeight : 32)
        let rounded = wide && height == nil
        let shape = RoundedRectangle(cornerRadius: rounded ? 16 : size / 2, style: rounded ? .continuous : .circular)
        configuration.label
            .font(.desktop(.bodyStrong))
            .foregroundStyle(Color(nsColor: ink))
            .lineLimit(1)
            .padding(.horizontal, close ? 0 : 12)
            .frame(minWidth: close ? size : 100, maxWidth: wide ? .infinity : close ? size : nil)
            .frame(height: size)
            .background(Color(nsColor: fill), in: shape)
            .overlay {
                if palette.highContrast {
                    shape.strokeBorder(Color(nsColor: palette.ink),
                        style: StrokeStyle(lineWidth: DesktopStroke.contrast, dash: enabled ? [] : [3, 3]))
                        .allowsHitTesting(false)
                }
            }
            .contentShape(shape)
            .opacity(enabled || palette.highContrast ? 1 : 0.5)
            .animation(active && motion && !reduced ? DesktopMotion.hover : nil, value: over)
            .buttonPointer()
            .onHover { hover.wrappedValue = $0 }
            .onDisappear { hover.wrappedValue = false }
    }
}

struct DesktopSegments<Value: Hashable>: View {
    let options: [(value: Value, title: String)]
    @Binding var selection: Value
    let palette: Palette
    let motion: Bool
    @Namespace private var slider
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(options: [(value: Value, title: String)], selection: Binding<Value>, palette: Palette, motion: Bool) {
        self.options = options
        _selection = selection
        self.palette = palette
        self.motion = motion
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.value) { option in
                let selected = selection == option.value
                Button { selection = option.value } label: {
                    Text(option.title)
                        .font(.desktop(.labelStrong))
                        .foregroundStyle(Color(nsColor: selected ? palette.ink : palette.secondary))
                        .lineLimit(1)
                        .padding(.horizontal, 9)
                        .frame(minWidth: 44)
                        .frame(height: 28)
                        .background {
                            if selected {
                                DesktopSurface(palette: palette, role: .thumb, radius: 14)
                                    .matchedGeometryEffect(id: "selected", in: slider)
                            }
                        }
                }
                .buttonStyle(DesktopPress(motion: motion, radius: 14, palette: palette))
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Color(nsColor: palette.track), in: Capsule())
        .animation(motion && !reduceMotion ? DesktopMotion.selection : nil, value: selection)
        .accessibilityElement(children: .contain)
    }
}

struct ProviderMark: View {
    let id: String
    let size: CGFloat
    @ObservedObject var look: DesktopAppearance
    var mark: LoginDirectory.Mark?
    private static let cache = NSCache<NSString, NSImage>()

    var image: NSImage? {
        let key = mark.map { String($0.icon.dropFirst("provider:".count)) } ?? id
        guard key.wholeMatch(of: /[a-z0-9][a-z0-9._-]{0,63}/) != nil else { return nil }
        let url = look.directory.appendingPathComponent("providers").appendingPathComponent("provider-" + key + ".svg")
        let ink = look.palette.ink
        let components = [ink.redComponent, ink.greenComponent, ink.blueComponent]
        let color = "#" + components.map { String(format: "%02x", Int(($0 * 255).rounded())) }.joined()
        let cacheKey = (url.absoluteString + color) as NSString
        if let icon = Self.cache.object(forKey: cacheKey) { return icon }
        guard let svg = try? String(contentsOf: url, encoding: .utf8),
              let icon = NSImage(data: Data(svg.replacingOccurrences(of: "currentColor", with: color).utf8)),
              icon.isValid else { return nil }
        Self.cache.setObject(icon, forKey: cacheKey)
        return icon
    }

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image).renderingMode(.original).resizable().scaledToFit()
            } else if let mark {
                Text(mark.text).lineLimit(1).minimumScaleFactor(0.65)
                    .font(.desktop(.labelStrong, size: max(DesktopTextRole.caption.size, size * 0.74)))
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

/// Model, attachment and prompt labels share the same surface and keep their own metrics.
struct DesktopBadge: View {
    enum Style { case standard, inline, model, information }
    static let inlineHeight: CGFloat = 20
    let title: String
    let symbol: String
    let palette: Palette
    var style: Style = .standard
    var inline: Bool { style == .inline }
    var provider: String?
    var look: DesktopAppearance?
    var dropsDown = false
    var modified = false
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let height: CGFloat = inline ? Self.inlineHeight : style == .standard ? 27 : 25
        let passive = style == .information
        let ink = passive && contrast != .increased ? palette.secondary : palette.ink
        let role: DesktopTextRole = passive ? .caption : style == .standard ? .labelStrong : .captionStrong
        HStack(spacing: inline ? 4 : 6) {
            if let provider, let look { ProviderMark(id: provider, size: 14, look: look) }
            else {
                Image(systemName: symbol).symbolRenderingMode(.monochrome)
                    .font(.system(size: inline ? 12 : 13, weight: .medium))
                    .accessibilityHidden(true)
            }
            Text(title).lineLimit(1).truncationMode(.middle)
            if modified { Circle().fill(Color(nsColor: palette.accent)).frame(width: 5, height: 5) }
            if dropsDown { Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)) }
        }
        .font(.desktop(role))
        .foregroundStyle(Color(nsColor: ink))
        .padding(.horizontal, inline ? 7 : 10)
        .frame(height: height)
        .background {
            DesktopSurface(palette: palette, role: .badge, radius: height / 2)
        }
        .accessibilityElement(children: .combine)
        .help(title)
    }
}
