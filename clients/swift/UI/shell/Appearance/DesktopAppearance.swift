import AppKit
import CoreText
import OmpClient

struct DesktopAssetError: LocalizedError {
    let resource: String
    init(_ resource: String) { self.resource = resource }
    var errorDescription: String? { "无法读取外观资源「\(resource)」" }
}

private extension NSColor {
    convenience init(hex: String, alpha: CGFloat = 1) throws {
        guard hex.count == 7, hex.first == "#", let n = UInt32(hex.dropFirst(), radix: 16),
              (0...1).contains(alpha) else { throw DesktopAssetError("theme-colors.json") }
        self.init(srgbRed: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255,
                  blue: CGFloat(n & 255) / 255, alpha: alpha)
    }
}

private struct ThemeFile: Decodable {
    struct Swatch: Decodable {
        let srgb: String
        let alpha: CGFloat
    }
    let baseWithoutBackground: [String: [String: Swatch]]
}

struct Palette {
    // Capture the window's accessibility and transparency policy with its colors.
    fileprivate(set) var usesGlass = false
    let ink, secondary, muted, faint, stock, chrome, hover, picked, control, popover: NSColor
    let line, border, accent, glassFocus, primary, sendForeground, statusBar: NSColor
    let error, warning, success, alternate, shine, shadow: NSColor
    let scrim = NSColor(srgbRed: 12/255, green: 17/255, blue: 25/255, alpha: 0.26)
    let prism: [NSColor]

    fileprivate init(_ file: ThemeFile, dark: Bool) throws {
        let base = file.baseWithoutBackground[dark ? "dark" : "light"]
        func swatch(_ name: String) throws -> NSColor {
            guard let color = base?[name] else { throw DesktopAssetError("theme-colors.json · \(name)") }
            return try NSColor(hex: color.srgb, alpha: color.alpha)
        }
        shine = NSColor.white.withAlphaComponent(dark ? 0.21 : 0.94)
        shadow = try NSColor(hex: dark ? "#060708" : "#2e3338")
        error = try NSColor(hex: dark ? "#efa9a2" : "#a23935")
        warning = try NSColor(hex: dark ? "#e4c084" : "#80521b")
        success = try NSColor(hex: dark ? "#93d2ae" : "#286247")
        ink = try swatch("ink")
        secondary = try swatch("secondary")
        muted = try swatch("muted")
        faint = try swatch("faint")
        stock = try swatch("stock")
        chrome = try swatch("chrome")
        hover = try swatch("hover")
        picked = try swatch("picked")
        control = try swatch("control")
        popover = try swatch("popover")
        line = try swatch("line")
        border = try swatch("border")
        accent = try swatch("active")
        alternate = try swatch("cyan")
        glassFocus = try swatch("glass_focus")
        primary = try swatch("primary")
        sendForeground = try swatch("send_fg")
        statusBar = try NSColor(hex: dark ? "#111213" : "#ecedee")
        prism = try [swatch("pink"), swatch("violet"), swatch("cyan")]
    }
}

@MainActor
protocol AppearancePreferences: AnyObject {
    func data(forKey key: String) -> Data?
    func set(_ value: Any?, forKey key: String)
    func reloadOptions() throws -> DesktopOptions?
}

extension AppearancePreferences {
    func reloadOptions() throws -> DesktopOptions? { nil }
}

@MainActor
final class DesktopAppearance {
    private typealias Settings = DesktopTheme
    private static let key = Settings.preferenceKey
    private let defaults: any AppearancePreferences
    private let lightPalette, darkPalette: Palette
    private let lightCat, darkCat: NSImage
    private let fonts: [String: CTFontDescriptor]
    private var settings: Settings { options.theme }
    private var pending: (owner: UUID, value: DesktopOptions)?
    private var systemObservation: NSKeyValueObservation?
    private(set) var savedOptions = DesktopOptions()
    private(set) var options = DesktopOptions()
    let wordmark, trayIcon, appIcon: NSImage
    let directory: URL
    let clock = ArtClock()
    lazy var renderer = ArtRenderer(directory: directory)
    var onChange: (() -> Void)?

    var isDark: Bool { settings.dark }
    var motion: Bool { settings.motion }
    var reduceTransparency: Bool { settings.reduceTransparency }
    var usesGlass: Bool {
        !reduceTransparency && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
            && !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    }

    var animatesControls: Bool {
        motion && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }
    var palette: Palette {
        var colors = isDark ? darkPalette : lightPalette
        colors.usesGlass = usesGlass
        return colors
    }
    var cat: NSImage { isDark ? darkCat : lightCat }

    init(directory: URL, defaults: any AppearancePreferences) throws {
        self.directory = directory
        self.defaults = defaults
        func image(_ name: String, template: Bool = false) throws -> NSImage {
            guard let icon = NSImage(contentsOf: directory.appendingPathComponent(name)),
                  icon.isValid else { throw DesktopAssetError(name) }
            if template {
                icon.isTemplate = true
                icon.size = NSSize(width: 18, height: 18)
            }
            return icon
        }
        trayIcon = try image("catboy-tray-48.png", template: true)
        appIcon = try image("catboy-app.png")
        lightCat = try image("catboy-light.svg")
        darkCat = try image("catboy-dark.svg")
        // The ink and drops occupy the lower band of the 540 × 320 welcome SVG.
        let band = NSRect(x: 132, y: 26, width: 274, height: 81)
        wordmark = NSImage(size: band.size, flipped: false) { [lightCat] rect in
            NSBezierPath(rect: rect).addClip()
            lightCat.draw(in: rect, from: band, operation: .sourceOver, fraction: 1)
            return true
        }
        wordmark.isTemplate = true

        var descriptors: [String: CTFontDescriptor] = [:]
        for name in ["Geist.ttf", "IoskeleyMono.ttf", "TsangerJinKai02-W04.ttf", "TsangerJinKai02-W05.ttf"] {
            let url = directory.appendingPathComponent(name)
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            guard let faces = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor]
            else { throw DesktopAssetError(name) }
            for face in faces {
                let font = CTFontCreateWithFontDescriptor(face, 13, nil)
                descriptors[CTFontCopyPostScriptName(font) as String] = face
            }
        }
        for name in ["Geist-Regular", "Geist-Medium", "Geist-SemiBold", "Geist-Bold", "Ioskeley-Mono",
                     "TsangerJinKai02-W04", "TsangerJinKai02-W05"]
            where descriptors[name] == nil { throw DesktopAssetError(name) }
        fonts = descriptors

        let data = try Data(contentsOf: directory.appendingPathComponent("theme-colors.json"))
        let file = try JSONDecoder().decode(ThemeFile.self, from: data)
        lightPalette = try Palette(file, dark: false)
        darkPalette = try Palette(file, dark: true)
        refreshPreferences()
        clock.motion = animatesControls
        systemObservation = NSApp?.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in self?.display() }
        }
    }

    var systemDark: Bool {
        NSApp?.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    }

    func refreshPreferences() {
        let previous = savedOptions
        do {
            if let fresh = try defaults.reloadOptions() { savedOptions = fresh }
            else if let data = defaults.data(forKey: Self.key) {
                savedOptions.theme = try JSONDecoder().decode(Settings.self, from: data)
            }
        } catch { return }
        if savedOptions.theme.version < Settings.currentVersion {
            savedOptions.theme.version = Settings.currentVersion
            savedOptions.theme.motion = true
            defaults.set(try? JSONEncoder().encode(savedOptions.theme), forKey: Self.key)
        }
        display(force: previous != savedOptions)
    }

    func previewOptions(_ value: DesktopOptions, owner: UUID) {
        pending = (owner, value)
        display()
    }

    func endPreview(owner: UUID) {
        guard pending?.owner == owner else { return }
        pending = nil
        display()
    }

    private func display(force: Bool = false) {
        var next = pending?.value ?? savedOptions
        next.theme = next.theme.resolved(systemDark: systemDark)
        guard force || next != options else { return }
        options = next
        clock.motion = animatesControls
        clock.appearanceChanged()
        onChange?()
    }

    var composerRole: GlassTextRole { .input }
    var composerFont: NSFont { chatFont(composerRole) }

    func chatFont(_ role: GlassTextRole) -> NSFont {
        let controls = options.controls
        return font(role, size: controls.customSize.map { CGFloat($0) }, face: controls.font)
    }

    func font(_ role: GlassTextRole, size: CGFloat? = nil, face: DesktopControls.Font = .system) -> NSFont {
        let size = size ?? role.size
        let name = switch face {
        case .system: role.fontName
        case .geist: role.weight == .regular ? "Geist-Regular" : "Geist-Medium"
        case .ioskeleyMono: GlassTextRole.code.fontName
        }
        guard var descriptor = fonts[name] else { preconditionFailure("unregistered font \(name)") }
        if face != .system || role == .code,
           let fallback = fonts[(role.weight == .regular ? GlassTextRole.body : .bodyStrong).fontName] {
            let attributes = [kCTFontCascadeListAttribute: [fallback]]
            descriptor = CTFontDescriptorCreateCopyWithAttributes(descriptor, attributes as CFDictionary)
        }
        return CTFontCreateWithFontDescriptor(descriptor, size, nil) as NSFont
    }

    func setTheme(_ mode: DesktopTheme.Mode) { change { $0.mode = mode } }
    func toggleTheme() { setTheme(isDark ? .light : .dark) }
    func toggleMotion() { change { $0.motion.toggle() } }
    func toggleTransparency() { change { $0.reduceTransparency.toggle() } }

    private func change(_ update: (inout Settings) -> Void) {
        var theme = savedOptions.theme
        update(&theme)
        defaults.set(try? JSONEncoder().encode(theme), forKey: Self.key)
        refreshPreferences()
    }
}
