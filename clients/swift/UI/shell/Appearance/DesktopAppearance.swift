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
    struct Colors: Decodable {
        let id, label, mode, stock, chrome, ink, accent, secondaryAccent, primaryButton, sendFg: String
        let game: String?
        let welcomePrism: [String]
        let warmLeading: Bool?
    }
    let baseWithoutBackground: [String: [String: Swatch]]
    let landscapes: [Colors]
}

struct Palette {
    // Capture the window's accessibility and transparency policy with its colors.
    fileprivate(set) var usesGlass = false
    let hasScenery, warmLeading: Bool
    let ink, secondary, muted, faint, stock, chrome, hover, picked, control, popover: NSColor
    let line, border, accent, glassFocus, primary, sendForeground, statusBar: NSColor
    let error, warning, success, alternate, shine, shadow: NSColor
    let scrim = NSColor(srgbRed: 12/255, green: 17/255, blue: 25/255, alpha: 0.26)
    let prism: [NSColor]

    fileprivate init(_ file: ThemeFile, dark: Bool, colors: ThemeFile.Colors? = nil) throws {
        hasScenery = colors != nil
        warmLeading = colors?.warmLeading ?? false
        let base = file.baseWithoutBackground[dark ? "dark" : "light"]
        func swatch(_ name: String) throws -> NSColor {
            guard let color = base?[name] else { throw DesktopAssetError("theme-colors.json · \(name)") }
            return try NSColor(hex: color.srgb, alpha: color.alpha)
        }
        let reflection = dark ? (warmLeading ? colors?.welcomePrism.first : colors?.secondaryAccent) : nil
        shine = try NSColor(hex: reflection ?? (dark ? "#ffe4c9" : "#ffffff"), alpha: dark ? 0.21 : 0.94)
        shadow = try NSColor(hex: dark ? "#05080f" : colors == nil ? "#2e3338" : "#301f22")
        error = try NSColor(hex: dark ? "#ffaaa0" : "#aa352d")
        warning = try NSColor(hex: dark ? "#f5c779" : "#885309")
        success = try NSColor(hex: dark ? "#83e1b1" : "#226746")
        if let colors {
            ink = try NSColor(hex: colors.ink)
            stock = try NSColor(hex: colors.stock)
            chrome = try NSColor(hex: colors.chrome)
            accent = try NSColor(hex: colors.accent)
            alternate = try NSColor(hex: colors.secondaryAccent)
            secondary = ink.blended(withFraction: 0.08, of: chrome) ?? ink
            muted = ink.blended(withFraction: 0.10, of: stock) ?? ink
            faint = ink.blended(withFraction: 0.23, of: stock) ?? ink
            hover = accent.withAlphaComponent(0.09)
            picked = accent.withAlphaComponent(0.15)
            line = ink.withAlphaComponent(0.13)
            border = ink.withAlphaComponent(0.21)
            glassFocus = accent
            control = chrome
            popover = stock
            statusBar = chrome
            primary = try NSColor(hex: colors.primaryButton)
            sendForeground = try NSColor(hex: colors.sendFg)
            guard colors.welcomePrism.count == 3 else { throw DesktopAssetError(colors.id) }
            prism = try colors.welcomePrism.map { try NSColor(hex: $0) }
        } else {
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
            statusBar = try NSColor(hex: dark ? "#17191e" : "#e9e7e2")
            prism = try [swatch("pink"), swatch("violet"), swatch("cyan")]
        }
    }
}

struct Landscape {
    let id, label: String
    let game: String?
    let isDark: Bool
    let palette: Palette
    let preview: NSImage
    let landmark: Landmark
    var spell: String { landmark.spell }
}

struct Landmark {
    let scene: DesktopTheme.Scene
    var shader: ArtShader { .scenery(scene) }
    let spell, target: String
    let point: CGPoint
    let radius: CGFloat
    let glow: ArtVector
    var reflectionX: CGFloat? = nil

    static let gallery = [
        Landmark(scene: .toussaint, spell: "暮色蝠群", target: "鲍克兰宫殿",
                 point: CGPoint(x: 0.79, y: 0.35), radius: 0.16, glow: ArtVector(1.56, 4.92, 7.32, 0)),
        Landmark(scene: .wulin, spell: "七星连斩", target: "客栈红灯",
                 point: CGPoint(x: 0.824, y: 0.405), radius: 0.092, glow: ArtVector(0.16, 1.65, 2.83, 0)),
        Landmark(scene: .lujia, spell: "湖面流金", target: "木船旁的水面",
                 point: CGPoint(x: 1192.0 / 1586, y: 625.0 / 992), radius: 0.057,
                 glow: ArtVector(0.32, 1.55, 2.8, 0), reflectionX: 417.0 / 1586)
    ]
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
    let scenes: [Landscape]
    let directory: URL
    let clock = ArtClock()
    lazy var renderer = ArtRenderer(directory: directory)
    var onChange: (() -> Void)?

    var isDark: Bool { settings.dark }
    var motion: Bool { settings.motion }
    var reduceTransparency: Bool { settings.reduceTransparency }
    var hasScenery: Bool { settings.scenery }
    var usesGlass: Bool {
        hasScenery && !reduceTransparency && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
            && !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    }

    var animatesControls: Bool {
        motion && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }
    var currentScene: Landscape? {
        guard hasScenery else { return nil }
        let choice = isDark ? settings.darkScene : settings.lightScene
        return scenes.first { $0.isDark == isDark && $0.landmark.scene == choice }
            ?? scenes.first { $0.isDark == isDark }
    }
    var sceneID: String? { currentScene?.id }
    var palette: Palette {
        var colors = currentScene?.palette ?? (isDark ? darkPalette : lightPalette)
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
        let ids = file.landscapes.map(\.id)
        guard Set(ids).count == ids.count, ids == Landmark.gallery.map({ $0.scene.rawValue }) else {
            throw DesktopAssetError("theme-colors.json")
        }
        scenes = try zip(Landmark.gallery, file.landscapes).map { landmark, colors in
            let id = colors.id
            guard ["light", "dark"].contains(colors.mode),
                  FileManager.default.isReadableFile(atPath: directory.appendingPathComponent("\(id).webp").path)
            else { throw DesktopAssetError(id) }
            let dark = colors.mode == "dark"
            return Landscape(id: id, label: colors.label, game: colors.game, isDark: dark,
                             palette: try Palette(file, dark: dark, colors: colors),
                             preview: try image("previews/\(id).webp"), landmark: landmark)
        }
        guard scenes.contains(where: { !$0.isDark }), scenes.contains(where: \.isDark) else {
            throw DesktopAssetError("theme-colors.json")
        }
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
        let previous = sceneID
        options = next
        if previous != sceneID { clock.reset() }
        clock.motion = animatesControls
        clock.appearanceChanged()
        onChange?()
    }

    var composerRole: GlassTextRole { hasScenery ? .input : .body }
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

    func preview(_ id: String) -> NSImage? { scenes.first { $0.id == id }?.preview }

    func choose(_ scene: Landscape, in theme: inout DesktopTheme) {
        if scene.isDark != isDark { theme.mode = scene.isDark ? .dark : .light }
        if scene.isDark { theme.darkScene = scene.landmark.scene }
        else { theme.lightScene = scene.landmark.scene }
        theme.scenery = true
    }

    func select(_ id: String?) {
        guard let id else { change { $0.scenery = false }; return }
        guard let scene = scenes.first(where: { $0.id == id }) else { return }
        change { choose(scene, in: &$0) }
    }

    func restoreScene() { change { $0.scenery = true } }
    func toggleTheme() { change { $0.mode = isDark ? .light : .dark } }
    func toggleMotion() { change { $0.motion.toggle() } }
    func toggleTransparency() { change { $0.reduceTransparency.toggle() } }

    private func change(_ update: (inout Settings) -> Void) {
        var theme = savedOptions.theme
        update(&theme)
        defaults.set(try? JSONEncoder().encode(theme), forKey: Self.key)
        refreshPreferences()
    }
}
