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
    }
    let baseWithoutBackground: [String: [String: Swatch]]
    let landscapes: [Colors]
}

struct Palette {
    let hasScenery: Bool
    let ink, secondary, muted, faint, stock, chrome, hover, picked, control, popover: NSColor
    let line, border, accent, glassFocus, primary, sendForeground, statusBar: NSColor
    let error, warning, success, alternate, shine, shadow: NSColor
    let scrim = NSColor(srgbRed: 12/255, green: 17/255, blue: 25/255, alpha: 0.26)
    let prism: [NSColor]

    fileprivate init(_ file: ThemeFile, dark: Bool, colors: ThemeFile.Colors? = nil) throws {
        hasScenery = colors != nil
        let base = file.baseWithoutBackground[dark ? "dark" : "light"]
        func swatch(_ name: String) throws -> NSColor {
            guard let color = base?[name] else { throw DesktopAssetError("theme-colors.json · \(name)") }
            return try NSColor(hex: color.srgb, alpha: color.alpha)
        }
        shine = try NSColor(hex: dark ? "#ffe4c9" : "#ffffff", alpha: dark ? 0.21 : 0.94)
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
            secondary = ink.blended(withFraction: 0.17, of: chrome) ?? ink
            muted = ink.blended(withFraction: 0.17, of: stock) ?? ink
            faint = ink.blended(withFraction: 0.35, of: stock) ?? ink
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
    let id, spell, target, interaction: String
    let shader: Int
    let point: CGPoint
    let radius: CGFloat
    let duration: TimeInterval

    private init(_ id: String, _ spell: String, _ shader: Int, _ x: CGFloat, _ y: CGFloat,
                 _ radius: CGFloat, _ duration: TimeInterval = 4.8, target: String, interaction: String) {
        self.id = id
        self.spell = spell
        self.target = target
        self.interaction = interaction
        self.shader = shader
        self.point = CGPoint(x: x, y: y)
        self.radius = radius
        self.duration = duration
    }

    static let gallery = [
        Landmark("toussaint", "暮色蝠群", 7, 0.79, 0.35, 0.16, 6.5,
                 target: "鲍克兰宫殿", interaction: "指针掠过湖面会带起细波。轻点葡萄园，看风卷起花瓣。"),
        Landmark("commonwealth", "辐射风暴", 8, 0.786, 0.355, 0.195, 5.3,
                 target: "红火箭", interaction: "靠近车棚，让油泵通电。轻点公路，跟着绿光找出废车的轮廓。"),
        Landmark("wulin", "七星连斩", 9, 0.824, 0.405, 0.092, 2.32,
                 target: "客栈红灯", interaction: "指针掠过石板，雨水会沿指尖荡开。轻点长街试刀，留意灯火上方的红绳。"),
        Landmark("unity", "信仰之跃", 10, 0.802, 0.301, 0.093, 5.3,
                 target: "塔楼木梁", interaction: "轻点屋顶，让蓝色波纹掠过石墙。找找三色旗下的木梁和街边的干草车。"),
        Landmark("neon", "港湾末班车", 0, 0.816, 0.459, 0.162,
                 target: "右岸高塔", interaction: "指针掠过港湾，倒影会随波折射。等列车穿过高架，看岸灯依次亮起。"),
        Landmark("lunar", "卫星过境", 1, 0.697, 0.330, 0.128,
                 target: "地球", interaction: "沿着陨石坑滑动，观察月壤的亮边。卫星会从地球背面绕出。"),
        Landmark("rooftops", "山城灯火", 2, 0.890, 0.529, 0.136,
                 target: "铜穹顶", interaction: "远山雾带沿着河谷缓缓移动。点亮穹顶，观察三道金光掠过窗棂。"),
        Landmark("farm", "雨后彩虹", 3, 0.846, 0.657, 0.117,
                 target: "红谷仓", interaction: "沿溪流移动指针，让两岸的草叶摇摆。等彩虹升起，看看溪面的倒影。"),
        Landmark("wild", "旷野长风", 4, 0.840, 0.464, 0.166,
                 target: "石拱", interaction: "轻点草坡，看草浪从落点散开。石拱里的风会一直吹到湖畔。"),
        Landmark("mushroom", "浮光气泡", 5, 0.896, 0.570, 0.142,
                 target: "大蘑菇", interaction: "轻点浅滩，远处的小岛随水波弹起。看看气泡里弯曲的地平线。"),
        Landmark("frontier", "台地落日", 6, 0.900, 0.579, 0.105,
                 target: "牧场风车", interaction: "滑过河谷，让薄雾染上暖色。太阳落下时，河面会流过一片碎金。")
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
        var motion = true
        var reduceTransparency = false
        var lightScene = "toussaint"
        var darkScene = "unity"
        var lastID: String { dark ? darkScene : lightScene }

        init() {}

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            version = try values.decodeIfPresent(Int.self, forKey: .version) ?? 0
            dark = try values.decodeIfPresent(Bool.self, forKey: .dark) ?? false
            scenery = try values.decodeIfPresent(Bool.self, forKey: .scenery) ?? false
            motion = try values.decodeIfPresent(Bool.self, forKey: .motion) ?? true
            reduceTransparency = try values.decodeIfPresent(Bool.self, forKey: .reduceTransparency) ?? false
            lightScene = try values.decodeIfPresent(String.self, forKey: .lightScene) ?? "toussaint"
            darkScene = try values.decodeIfPresent(String.self, forKey: .darkScene) ?? "unity"
        }
    }

    private static let key = "desktop.appearance"
    private let defaults: any AppearancePreferences
    private let lightPalette, darkPalette: Palette
    private let lightCat, darkCat: NSImage
    private let fonts: [String: CTFontDescriptor]
    private var settings: Settings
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
    var sceneID: String? { hasScenery ? settings.lastID : nil }
    var currentScene: Landscape? { scenes.first { $0.id == sceneID } }
    var palette: Palette { currentScene?.palette ?? (isDark ? darkPalette : lightPalette) }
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
        scenes = try Landmark.gallery.map { landmark in
            let id = landmark.id
            guard let colors = file.landscapes.first(where: { $0.id == id }),
                  ["light", "dark"].contains(colors.mode),
                  FileManager.default.isReadableFile(atPath: directory.appendingPathComponent("\(id).webp").path)
            else { throw DesktopAssetError(id) }
            let dark = colors.mode == "dark"
            return Landscape(id: id, label: colors.label, game: colors.game, isDark: dark,
                             palette: try Palette(file, dark: dark, colors: colors),
                             preview: try image("previews/\(id).webp"), landmark: landmark)
        }
        var restored = defaults.data(forKey: Self.key).flatMap {
            try? JSONDecoder().decode(Settings.self, from: $0)
        } ?? Settings()
        if !scenes.contains(where: { !$0.isDark && $0.id == restored.lightScene }) { restored.lightScene = "toussaint" }
        if !scenes.contains(where: { $0.isDark && $0.id == restored.darkScene }) { restored.darkScene = "unity" }
        if restored.version < Settings.currentVersion {
            restored.version = Settings.currentVersion
            restored.motion = true
            defaults.set(try? JSONEncoder().encode(restored), forKey: Self.key)
        }
        settings = restored
        clock.motion = motion
    }

    func font(_ size: CGFloat, weight: NSFont.Weight = .regular, mono: Bool = false, reading: Bool = false) -> NSFont {
        let style = weight >= .bold ? "Bold" : weight >= .semibold ? "SemiBold" : weight >= .medium ? "Medium" : "Regular"
        let name = mono ? "Ioskeley-Mono" : reading ? "TsangerJinKai02-\(weight >= .medium ? "W05" : "W04")" : "Geist-\(style)"
        guard let face = fonts[name] else { return NSFont.systemFont(ofSize: size, weight: weight) }
        if mono, let fallback = fonts["TsangerJinKai02-W04"] {
            let attributes = [kCTFontCascadeListAttribute: [fallback]]
            let descriptor = CTFontDescriptorCreateCopyWithAttributes(face, attributes as CFDictionary)
            return CTFontCreateWithFontDescriptor(descriptor, size, nil) as NSFont
        }
        return CTFontCreateWithFontDescriptor(face, size, nil) as NSFont
    }

    func font(_ role: GlassTextRole, mono: Bool = false) -> NSFont {
        font(role.size, weight: role.weight, mono: mono || role == .code, reading: role.isReading)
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

    func restoreScene() { select(settings.lastID) }
    func toggleTheme() { settings.dark.toggle(); changed() }
    func toggleMotion() { settings.motion.toggle(); changed() }
    func toggleTransparency() { settings.reduceTransparency.toggle(); changed() }

    private func changed() {
        defaults.set(try? JSONEncoder().encode(settings), forKey: Self.key)
        clock.motion = motion
        clock.appearanceChanged()
        onChange?()
    }
}
