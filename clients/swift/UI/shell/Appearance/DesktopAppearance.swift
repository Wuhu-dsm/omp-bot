import AppKit
import CoreText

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
    let shader: ArtShader
    let spell, target: String
    let point: CGPoint
    let radius: CGFloat
    let glow: ArtVector
    var reflectionX: CGFloat? = nil

    static let gallery = [
        Landmark(shader: .toussaint, spell: "暮色蝠群", target: "鲍克兰宫殿",
                 point: CGPoint(x: 0.79, y: 0.35), radius: 0.16, glow: ArtVector(1.56, 4.92, 7.32, 0)),
        Landmark(shader: .wulin, spell: "七星连斩", target: "客栈红灯",
                 point: CGPoint(x: 0.824, y: 0.405), radius: 0.092, glow: ArtVector(0.16, 1.65, 2.83, 0)),
        Landmark(shader: .lujia, spell: "湖面流金", target: "木船旁的水面",
                 point: CGPoint(x: 1192.0 / 1586, y: 625.0 / 992), radius: 0.057,
                 glow: ArtVector(0.32, 1.55, 2.8, 0), reflectionX: 417.0 / 1586)
    ]
}

@MainActor
protocol AppearancePreferences: AnyObject {
    func data(forKey key: String) -> Data?
    func set(_ value: Any?, forKey key: String)
}

@MainActor
final class DesktopAppearance {
    private struct Settings: Codable {
        static let currentVersion = 1
        var version = Settings.currentVersion
        var dark = false
        var scenery = false
        var lightScene, darkScene: String?
        var motion = true
        var reduceTransparency = false

        init() {}

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            version = try values.decodeIfPresent(Int.self, forKey: .version) ?? 0
            dark = try values.decodeIfPresent(Bool.self, forKey: .dark) ?? false
            scenery = try values.decodeIfPresent(Bool.self, forKey: .scenery) ?? false
            lightScene = try? values.decode(String.self, forKey: .lightScene)
            darkScene = try? values.decode(String.self, forKey: .darkScene)
            motion = try values.decodeIfPresent(Bool.self, forKey: .motion) ?? true
            reduceTransparency = try values.decodeIfPresent(Bool.self, forKey: .reduceTransparency) ?? false
        }
    }

    private static let key = "desktop.appearance"
    private let defaults: any AppearancePreferences
    private let lightPalette, darkPalette: Palette
    private let lightCat, darkCat: NSImage
    private let fonts: [String: CTFontDescriptor]
    private var settings: Settings
    private var displayedID: String?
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
    var sceneID: String? { hasScenery ? (isDark ? settings.darkScene : settings.lightScene) : nil }
    var currentScene: Landscape? { scenes.first { $0.id == sceneID } }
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
        guard Set(ids).count == ids.count, ids == Landmark.gallery.map({ $0.shader.rawValue }) else {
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
        guard let light = scenes.first(where: { !$0.isDark }), let dark = scenes.first(where: \.isDark) else {
            throw DesktopAssetError("theme-colors.json")
        }
        var restored = defaults.data(forKey: Self.key).flatMap {
            try? JSONDecoder().decode(Settings.self, from: $0)
        } ?? Settings()
        if !scenes.contains(where: { !$0.isDark && $0.id == restored.lightScene }) { restored.lightScene = light.id }
        if !scenes.contains(where: { $0.isDark && $0.id == restored.darkScene }) { restored.darkScene = dark.id }
        if restored.version < Settings.currentVersion {
            restored.version = Settings.currentVersion
            restored.motion = true
            defaults.set(try? JSONEncoder().encode(restored), forKey: Self.key)
        }
        settings = restored
        displayedID = sceneID
        clock.motion = animatesControls
    }

    func font(_ role: GlassTextRole, size: CGFloat? = nil, mono: Bool = false) -> NSFont {
        let size = size ?? role.size
        let name = mono ? GlassTextRole.code.fontName : role.fontName
        guard let face = fonts[name] else { preconditionFailure("unregistered font \(name)") }
        if name == GlassTextRole.code.fontName, let fallback = fonts[GlassTextRole.body.fontName] {
            let attributes = [kCTFontCascadeListAttribute: [fallback]]
            let descriptor = CTFontDescriptorCreateCopyWithAttributes(face, attributes as CFDictionary)
            return CTFontCreateWithFontDescriptor(descriptor, size, nil) as NSFont
        }
        return CTFontCreateWithFontDescriptor(face, size, nil) as NSFont
    }

    func preview(_ id: String) -> NSImage? { scenes.first { $0.id == id }?.preview }

    func select(_ id: String?) {
        if let id {
            guard let scene = scenes.first(where: { $0.id == id }) else { return }
            settings.dark = scene.isDark
            if scene.isDark { settings.darkScene = id } else { settings.lightScene = id }
        }
        settings.scenery = id != nil
        changed()
    }

    func restoreScene() { settings.scenery = true; changed() }
    func toggleTheme() { settings.dark.toggle(); changed() }
    func toggleMotion() { settings.motion.toggle(); changed() }
    func toggleTransparency() { settings.reduceTransparency.toggle(); changed() }

    private func changed() {
        // Invalidate the shared effect before any rim, face or background can render.
        if sceneID != displayedID {
            displayedID = sceneID
            clock.reset()
        }
        defaults.set(try? JSONEncoder().encode(settings), forKey: Self.key)
        clock.motion = animatesControls
        clock.appearanceChanged()
        onChange?()
    }
}
