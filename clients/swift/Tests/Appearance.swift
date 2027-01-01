import AppKit
import OmpClient
import SwiftUI

extension UserDefaults: AppearancePreferences {}

private struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

private func require(_ value: Bool, _ detail: String) throws {
    if !value { throw Failure(detail) }
}

private func hex(_ color: NSColor) -> String {
    let rgb = color.rgba * 255
    return String(format: "#%02x%02x%02x", Int(rgb.x.rounded()), Int(rgb.y.rounded()), Int(rgb.z.rounded()))
}

private func luminance(_ color: NSColor) -> Double {
    let rgb = color.rgba
    func linear(_ component: Float) -> Double {
        let value = Double(component)
        return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(rgb.x) + 0.7152 * linear(rgb.y) + 0.0722 * linear(rgb.z)
}

func contrast(_ foreground: NSColor, _ background: NSColor) -> Double {
    let high = max(luminance(foreground), luminance(background)), low = min(luminance(foreground), luminance(background))
    return (high + 0.05) / (low + 0.05)
}

@MainActor
enum AppearanceTests {
    static func run(_ action: String, directory: URL) async throws -> [String] {
        let domain = "appearance.\(UUID())"
        let prefs = UserDefaults(suiteName: domain)!
        defer { prefs.removePersistentDomain(forName: domain) }
        let look = try DesktopAppearance(directory: directory, defaults: prefs)
        switch action {
        case "appearance-assets": return try assets(look, prefs)
        case "appearance-preferences": return try preferences(look, prefs)
        case "appearance-cat": return try await cat(look)
        default: throw Failure("unexpected case")
        }
    }

    static func advance(_ look: DesktopAppearance, _ seconds: Double) {
        let start = look.clock.time
        look.clock.advance(to: start, focused: true)
        let frames = Int(ceil(seconds * 30))
        for frame in 1...frames {
            look.clock.advance(to: start + seconds * Double(frame) / Double(frames), focused: true)
        }
    }

    static func assets(_ look: DesktopAppearance, _ prefs: UserDefaults) throws -> [String] {
        guard let renderer = look.renderer else { throw Failure("no Metal device") }
        for (image, width) in [(look.trayIcon, 18), (look.appIcon, 256)] {
            let data = Pixels(try renderer.texture(image))
            let opaque = data.count(CGRect(x: 0, y: 0, width: width, height: width)) { data.bytes[$0 + 3] > 100 }
            try require(data.width == width && data.height == width && image.isTemplate == (width == 18), "icon dimensions")
            try require(data.bytes[3] == 0 && opaque > width * width / 10, "missing or opaque icon \(width)")
        }
        let mark = Pixels(try renderer.texture(look.wordmark))
        try require(look.wordmark.isTemplate && mark.width == 274 && mark.height == 81 && mark.bytes[3] == 0,
                    "wordmark template or transparent margin")
        for x in [0, 46, 92, 138, 184, 230] {
            let ink = mark.count(CGRect(x: x, y: 0, width: 44, height: 81)) { mark.bytes[$0 + 3] > 100 }
            try require(ink > 200, "missing wordmark ink near \(x)")
        }
        let fallback = CTFontCreateForString(look.font(.label), "景" as CFString, CFRange(location: 0, length: 1))
        var character: UniChar = 0x666f, glyph: CGGlyph = 0
        try require(CTFontGetGlyphsForCharacters(fallback, &character, &glyph, 1) && glyph != 0, "CJK font")
        let fonts = ["Geist-Regular", "Geist-SemiBold"].compactMap { NSFont(name: $0, size: 13)?.fontName }
            + [look.font(.code).fontName]
        for role in GlassTextRole.allCases {
            let font = look.font(role)
            try require(font.fontName == role.fontName && font.pointSize == role.size, "AppKit type role \(role)")
            try require(NSFont(name: role.fontName, size: role.size)?.fontName == role.fontName,
                        "SwiftUI cannot resolve type role \(role)")
            if role != .code {
                let expected = role.weight == .regular ? "TsangerJinKai02-W04" : "TsangerJinKai02-W05"
                for sample in ["景", "A", "8"] {
                    let face = CTFontCreateForString(font, sample as CFString, CFRange(location: 0, length: 1))
                    try require(CTFontCopyPostScriptName(face) as String == expected, "mixed UI face \(role) / \(sample)")
                }
            }
            if role != .micro { try require(role.size >= 12, "undersized ordinary type role \(role)") }
        }
        try require(look.font(.label).fontName == "TsangerJinKai02-W04" &&
                    look.font(.labelStrong).fontName == "TsangerJinKai02-W05" &&
                    look.font(.code).fontName == "Ioskeley-Mono", "type role family or emphasis")
        try require(look.font(.readingBody).fontName == "TsangerJinKai02-W04" &&
                    look.font(.readingStrong).fontName == "TsangerJinKai02-W05" &&
                    look.font(.readingTitle1).fontName == "TsangerJinKai02-W05" &&
                    look.font(.readingBody).pointSize == 16 && GlassTextRole.readingBody.lineHeight == 25 &&
                    GlassTextRole.readingTitle1.lineHeight == 34 && GlassTextRole.code.lineHeight == 20 &&
                    look.font(.input).fontName == "TsangerJinKai02-W04" && GlassTextRole.input.lineHeight == 23 &&
                    look.font(.panelTitle).fontName == "TsangerJinKai02-W05" && GlassTextRole.panelTitle.lineHeight == 26 &&
                    look.font(.captionStrong).fontName == "TsangerJinKai02-W05" && GlassTextRole.captionStrong.lineHeight == 16,
                    "Kami reading roles or line heights")
        let mixed = CTFontCreateForString(look.font(.readingBody), "Read 阅读 2026" as CFString,
                                          CFRange(location: 0, length: 2)) as NSFont
        let codeCJK = CTFontCreateForString(look.font(.code), "景" as CFString, CFRange(location: 0, length: 1)) as NSFont
        try require(mixed.fontName == "TsangerJinKai02-W04" && codeCJK.fontName == "TsangerJinKai02-W04",
                    "mixed reading or code CJK silently fell back")
        try require(look.motion, "fresh appearance must enable motion")
        let files = try FileManager.default.subpathsOfDirectory(atPath: look.directory.path)
        try require(files.filter { $0.hasSuffix(".wgsl") } == ["catboy.wgsl"], "unexpected shader inventory")
        try require(!files.contains { $0.hasSuffix(".webp") || $0 == "previews" || $0 == "scenery" },
                    "retired artwork in desktop resources")
        let decoder = JSONDecoder()
        let codexKey = try decoder.decode(LoginDirectory.Mark.self, from: Data(#"{"icon":"provider:openai-codex","text":"OC"}"#.utf8))
        let codex = ProviderMark(id: "display-owner", size: 24, look: look, mark: codexKey)
        let openAI = ProviderMark(id: "openai", size: 24, look: look)
        let unknownKey = try decoder.decode(LoginDirectory.Mark.self, from: Data(#"{"icon":"provider:missing","text":"M"}"#.utf8))
        let unknown = ProviderMark(id: "missing", size: 24, look: look, mark: unknownKey)
        func providerPixels(_ mark: ProviderMark) throws -> Pixels {
            let drawing = ImageRenderer(content: mark)
            drawing.scale = 2
            guard let image = drawing.nsImage else { throw Failure("provider badge did not render") }
            return Pixels(try renderer.texture(image))
        }
        try require(codex.image != nil && openAI.image != nil && unknown.image == nil, "wrong provider asset lookup")
        let lightCodex = try providerPixels(codex)
        let lightOpenAI = try providerPixels(openAI)
        let codexColor = lightCodex.count(CGRect(x: 0, y: 0, width: lightCodex.width, height: lightCodex.height)) { i in
            lightCodex.bytes[i + 3] > 200 && abs(Int(lightCodex.bytes[i]) - Int(lightCodex.bytes[i + 2])) > 25
        }
        try require(codexColor > 100, "Codex provider art lost its color")
        let light = look.palette
        try require(luminance(light.popover) > luminance(light.chrome) &&
                    luminance(light.chrome) > luminance(light.stock) &&
                    luminance(light.stock) > luminance(light.statusBar) &&
                    luminance(light.stock) > luminance(light.control), "plain light surface hierarchy")
        try require(hex(light.shadow) == "#2e3338", "plain light shadow remains warm")
        look.toggleTheme()
        let dark = look.palette
        let darkCodex = try providerPixels(codex)
        let darkOpenAI = try providerPixels(openAI)
        try require(lightCodex.bytes == darkCodex.bytes && lightOpenAI.bytes != darkOpenAI.bytes,
                    "provider art ignored fixed or theme foreground colors")
        for palette in [light, dark] {
            try require(palette.stock.alphaComponent == 1 && palette.statusBar.alphaComponent == 1, "transparent base")
            try require(contrast(palette.ink, palette.stock) >= 7, "primary contrast on \(hex(palette.stock))")
            for color in [palette.secondary, palette.muted] {
                try require(contrast(color, palette.stock) >= 4.5, "text contrast \(hex(color)) on \(hex(palette.stock))")
            }
            try require(contrast(palette.faint, palette.stock) >= 3, "faint contrast on \(hex(palette.stock))")
        }
        do {
            _ = try DesktopAppearance(directory: look.directory.appendingPathComponent("missing"), defaults: prefs)
            throw Failure("accepted incomplete assets")
        } catch is DesktopAssetError {}
        return fonts + [look.font(.readingBody).fontName, look.font(.readingStrong).fontName,
                        hex(light.stock), hex(light.statusBar), hex(dark.stock), hex(dark.statusBar)]
    }

    static func preferences(_ look: DesktopAppearance, _ defaults: UserDefaults) throws -> [String] {
        let key = DesktopTheme.preferenceKey
        func read(_ old: String) throws -> DesktopAppearance {
            defaults.set(Data(old.utf8), forKey: key)
            return try DesktopAppearance(directory: look.directory, defaults: defaults)
        }
        let migrated = try read(#"{"dark":false,"scenery":false,"motion":false,"reduceTransparency":false}"#)
        try require(migrated.motion, "legacy motion preference did not migrate to enabled")
        migrated.toggleMotion()
        let persisted = try DesktopAppearance(directory: look.directory, defaults: defaults)
        try require(!persisted.motion, "explicit motion opt-out did not survive versioned reload")

        var restored = [String]()
        for dark in [false, true] {
            let old = #"{"version":1,"dark":\#(dark),"scenery":true,"motion":false,"reduceTransparency":true,"lightScene":"toussaint","darkScene":"lujia"}"#
            let current = try read(old)
            try require(current.isDark == dark, "lost explicit dark=\(dark)")
            try require(!current.motion && current.reduceTransparency, "lost accessibility preferences")
            try require(!current.usesGlass && !current.palette.usesGlass, "transparency override ignored")
            current.toggleTheme()
            guard let data = defaults.data(forKey: key),
                  let saved = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw Failure("missing saved theme")
            }
            for field in ["scenery", "lightScene", "darkScene"] {
                try require(saved[field] == nil, "obsolete preference written: \(field)")
            }
            let reloaded = try DesktopAppearance(directory: look.directory, defaults: defaults)
            try require(reloaded.isDark != dark, "theme toggle did not persist")
            try require(!reloaded.motion && reloaded.reduceTransparency, "theme toggle overwrote accessibility")
            restored.append(hex(reloaded.palette.stock))
        }
        let system = try read(#"{"version":1,"followsSystem":true,"scenery":true}"#)
        try require(system.isDark == system.systemDark, "ignored system appearance")
        system.toggleTransparency()
        try require(system.savedOptions.theme.followsSystem == true, "lost system mode on unrelated edit")
        let dark = system.isDark
        system.setTheme(dark ? .dark : .light)
        let explicit = try DesktopAppearance(directory: look.directory, defaults: defaults)
        try require(explicit.savedOptions.theme.followsSystem != true && explicit.isDark == dark,
                    "explicit selection of current color still follows system")
        return restored
    }

    static func cat(_ look: DesktopAppearance) async throws -> [String] {
        var ticks = [TimeInterval]()
        var clock: WindowFrameClock? = WindowFrameClock()
        clock?.start(in: nil) { now, interval in ticks.append(interval > 0 ? now : 0) }
        clock?.start(in: nil) { _, _ in ticks.append(-1) }
        for _ in 0..<100 where ticks.count < 2 { try await Task.sleep(for: .milliseconds(10)) }
        try require(ticks.count >= 2 && ticks[0] > 0 && ticks[1] > ticks[0], "missing or repeated frame subscription")
        clock?.stop()
        let stopped = ticks
        try await Task.sleep(for: .milliseconds(55))
        try require(ticks == stopped && clock?.isRunning == false, "frame after stop")
        clock?.start(in: nil) { _, _ in ticks.append(-1) }
        let released = { [weak clock] in clock == nil }
        clock = nil
        try await Task.sleep(for: .milliseconds(55))
        try require(released() && ticks == stopped, "clock kept alive by the run loop")

        let face = CatboyView(look), still = CatboyView(look)
        for view in [face, still] { view.setFrameSize(NSSize(width: 540, height: 320)) }
        var eyes: [String] = []
        for dark in [false, true] {
            if dark { look.toggleTheme() }
            try await face.ready()
            try await still.ready()
            let awake = try Pixels.capture(face)
            // Keep the canvas below the wordmark transparent.
            for x in [136, 225, 314] {
                let letters = awake.count(CGRect(x: x, y: 216, width: 89, height: 76)) { awake.bytes[$0 + 3] > 225 }
                try require(letters > 500, "missing wordmark near \(x), dark=\(dark)")
            }
            let residue = awake.count(CGRect(x: 130, y: 296, width: 280, height: 24)) { awake.bytes[$0 + 3] != 0 }
            try require(residue == 0, "wash or reflection below wordmark: \(residue) pixels, dark=\(dark)")
            advance(look, 0.7)
            let ear = CGRect(x: 155, y: 4, width: 47, height: 55)
            try require(try Pixels.capture(face).difference(awake, ear) > 15, "no breathing")
            advance(look, 0.44)
            let blink = try Pixels.capture(face)
            for x in [220, 318] {
                try require(awake.ink(x: x, dark: dark) > 800 && blink.ink(x: x, dark: dark) < 270, "eye \(dark) \(x)")
                eyes.append("\(dark ? "dark" : "light") \(x)")
            }
            face.track(CGPoint(x: 181, y: 86))
            try require(face.tracking, "did not follow the pointer")
            advance(look, 0.36)
            let hovered = try Pixels.capture(face)
            try require(try hovered.difference(Pixels.capture(still), CGRect(x: 140, y: 0, width: 130, height: 200),
                                              threshold: 3) > 500, "no pointer light")
            advance(look, 0.24)
            try require(!face.tracking, "stationary hover still requests every refresh")
            face.track(nil)
            try require(face.tracking, "missed the return transition")
            advance(look, 1)
            try require(try Pixels.capture(face).difference(Pixels.capture(still)) < 8, "hover did not settle")
            advance(look, 2.06)
        }
        try require(face.accessibilityRole() == .button && face.accessibilityPerformPress() && look.clock.pat == 0,
                    "cat did not respond to accessible press")
        let paused = try Pixels.capture(face)
        look.clock.advance(to: 90, focused: false)
        look.clock.advance(to: 180, focused: true)
        try require(try Pixels.capture(face).bytes == paused.bytes, "lost focus advanced the animation")
        look.toggleMotion()
        try require(face.accessibilityRole() == .image && !face.accessibilityPerformPress() && !look.motion,
                    "paused cat advertises an unavailable action or restores motion")
        advance(look, 1)
        try require(try Pixels.capture(face).bytes == paused.bytes, "paused animation moved")
        return eyes
    }
}
