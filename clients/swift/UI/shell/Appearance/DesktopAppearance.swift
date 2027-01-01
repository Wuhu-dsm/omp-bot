import AppKit
import Combine
import OmpClient

struct DesktopAssetError: LocalizedError {
    let resource: String
    init(_ resource: String) { self.resource = resource }
    var errorDescription: String? { "无法读取外观资源「\(resource)」" }
}

private extension NSColor {
    convenience init(hex: String, alpha: CGFloat = 1) throws {
        guard hex.count == 7, hex.first == "#", hex.dropFirst().allSatisfy({ $0.isHexDigit }),
              let n = UInt32(hex.dropFirst(), radix: 16),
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
    let dark: Bool
    fileprivate(set) var highContrast = false
    fileprivate(set) var allowsMenuBlur = false
    let ink, stock, chrome, panel, popover, menuTint, profile, control, userBubble: NSColor
    let dialog, tile, action, row, picked, thumb, track, hover: NSColor
    let focus, accent, statusBlue, primary, primaryForeground: NSColor
    let error, warning, success, alternate, shadow, scrim: NSColor
    fileprivate(set) var secondary, muted, faint, tertiary, section, line, border, composer: NSColor
    fileprivate let solidComposer: NSColor

    var send: NSColor { userBubble }
    var sendForeground: NSColor { ink }
    var agentBubble: NSColor { control }
    var statusBar: NSColor { chrome }
    var code: NSColor { panel }

    fileprivate init(_ file: ThemeFile, dark: Bool) throws {
        let base = file.baseWithoutBackground[dark ? "dark" : "light"]
        func swatch(_ name: String) throws -> NSColor {
            guard let color = base?[name] else { throw DesktopAssetError("theme-colors.json · \(name)") }
            return try NSColor(hex: color.srgb, alpha: color.alpha)
        }
        self.dark = dark
        ink = try swatch("ink")
        secondary = try swatch("secondary")
        muted = try swatch("muted")
        faint = try swatch("faint")
        tertiary = try swatch("tertiary")
        section = try swatch("section")
        stock = try swatch("stock")
        chrome = try swatch("chrome")
        panel = try swatch("panel")
        popover = try swatch("popover")
        menuTint = try swatch("menuTint")
        profile = try swatch("profile")
        control = try swatch("control")
        userBubble = try swatch("userBubble")
        composer = try swatch("composer")
        solidComposer = try swatch("solidComposer")
        dialog = try swatch("dialog")
        tile = try swatch("tile")
        action = try swatch("action")
        row = try swatch("row")
        picked = try swatch("picked")
        thumb = try swatch("thumb")
        track = try swatch("track")
        hover = try swatch("hover")
        line = try swatch("line")
        border = try swatch("border")
        focus = try swatch("focus")
        accent = try swatch("accent")
        statusBlue = try swatch("statusBlue")
        primary = try swatch("primary")
        primaryForeground = try swatch("primaryForeground")
        error = try swatch("error")
        warning = try swatch("warning")
        success = try swatch("success")
        alternate = try swatch("alternate")
        shadow = try swatch("shadow")
        scrim = try swatch("scrim")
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
final class DesktopAppearance: ObservableObject {
    private typealias Settings = DesktopTheme
    private static let key = Settings.preferenceKey
    private let defaults: any AppearancePreferences
    private let lightPalette, darkPalette: Palette
    private static let coatKey = "desktop.niangao.coat"
    private var settings: Settings { options.theme }
    private var pending: (owner: UUID, value: DesktopOptions)?
    private var systemObservation: NSKeyValueObservation?
    private(set) var savedOptions = DesktopOptions()
    private(set) var options = DesktopOptions()
    let trayIcon, appIcon: NSImage
    let niangao: NianGaoAssets
    let directory: URL
    @Published private var selectedCoat: NianGaoCoat = .milk
    var coat: NianGaoCoat {
        get { selectedCoat }
        set {
            guard selectedCoat != newValue else { return }
            defaults.set(Data(newValue.rawValue.utf8), forKey: Self.coatKey)
            refreshPreferences()
        }
    }
    var onChange: (() -> Void)?

    var isDark: Bool { settings.dark }
    var motion: Bool { settings.motion }
    var reduceTransparency: Bool { settings.reduceTransparency }
    var allowsMenuBlur: Bool {
        !reduceTransparency && !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
            && !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    }

    var animatesControls: Bool {
        motion && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }
    var palette: Palette {
        var colors = isDark ? darkPalette : lightPalette
        colors.highContrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
        colors.allowsMenuBlur = allowsMenuBlur
        if !colors.allowsMenuBlur { colors.composer = colors.solidComposer }
        if colors.highContrast {
            colors.secondary = colors.ink
            colors.muted = colors.ink
            colors.tertiary = colors.ink
            colors.section = colors.ink
            colors.line = colors.faint
            colors.border = colors.ink
            colors.faint = colors.ink
        }
        return colors
    }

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
        niangao = try NianGaoAssets(directory: directory)
        let data = try Data(contentsOf: directory.appendingPathComponent("theme-colors.json"))
        let file = try JSONDecoder().decode(ThemeFile.self, from: data)
        lightPalette = try Palette(file, dark: false)
        darkPalette = try Palette(file, dark: true)
        refreshPreferences()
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
        let savedCoat = defaults.data(forKey: Self.coatKey).flatMap {
            NianGaoCoat(rawValue: String(decoding: $0, as: UTF8.self))
        } ?? .milk
        if savedCoat != selectedCoat { selectedCoat = savedCoat }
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
        objectWillChange.send()
        options = next
        onChange?()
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
