import AppKit
import Metal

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

private func contrast(_ foreground: NSColor, _ background: NSColor) -> Double {
    let high = max(luminance(foreground), luminance(background)), low = min(luminance(foreground), luminance(background))
    return (high + 0.05) / (low + 0.05)
}

@MainActor
private final class ReadingScene: SceneryView {
    var frames: [ArtVector] = []
    override func redraw() {
        frames.append(frameData().params[4])
        super.redraw()
    }
}

@main @MainActor
private struct AppearanceTests {
    static func main() async {
        _ = NSApplication.shared
        let domain = "appearance.\(UUID())"
        let prefs = UserDefaults(suiteName: domain)!
        do {
            let directory = URL(fileURLWithPath: CommandLine.arguments[1])
            let look = try DesktopAppearance(directory: directory, defaults: prefs)
            let result: [String]
            switch CommandLine.arguments[2] {
            case "assets": result = try assets(look, prefs)
            case "gallery": result = try gallery(look, domain)
            case "cat": result = try await cat(look)
            case "landmarks": result = try await landmarks(look)
            case "commands": result = try await commands(look)
            default: throw Failure("unexpected case")
            }
            prefs.removePersistentDomain(forName: domain)
            print(String(decoding: try JSONEncoder().encode(result), as: UTF8.self))
        } catch {
            prefs.removePersistentDomain(forName: domain)
            FileHandle.standardError.write(Data("\(error)\n".utf8))
            exit(1)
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

    static func key(_ code: UInt16, _ text: String = "", flags: NSEvent.ModifierFlags = [], held: Bool = false) -> NSEvent {
        NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: 0,
                         context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: held, keyCode: code)!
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
        let legacyDomain = "legacy.\(UUID())"
        let legacy = UserDefaults(suiteName: legacyDomain)!
        defer { legacy.removePersistentDomain(forName: legacyDomain) }
        let old = #"{"dark":false,"scenery":false,"motion":false,"reduceTransparency":false,"lightScene":"toussaint","darkScene":"unity"}"#
        legacy.set(Data(old.utf8), forKey: "desktop.appearance")
        let migrated = try DesktopAppearance(directory: look.directory, defaults: legacy)
        try require(migrated.motion, "legacy motion preference did not migrate to enabled")
        migrated.toggleMotion()
        let persisted = try DesktopAppearance(directory: look.directory, defaults: legacy)
        try require(!persisted.motion, "explicit motion opt-out did not survive versioned reload")
        let light = look.palette
        try require(contrast(light.ink, light.stock) >= 7 && contrast(light.secondary, light.stock) >= 4.5 &&
                    contrast(light.muted, light.stock) >= 4.5 && contrast(light.faint, light.stock) >= 3,
                    "plain light text contrast")
        try require(luminance(light.popover) > luminance(light.chrome) &&
                    luminance(light.chrome) > luminance(light.stock) &&
                    luminance(light.stock) > luminance(light.statusBar) &&
                    luminance(light.stock) > luminance(light.control), "plain light surface hierarchy")
        try require(hex(light.shadow) == "#2e3338", "plain light shadow remains warm")
        look.toggleTheme()
        let dark = look.palette
        try require(!look.hasScenery && light.statusBar.alphaComponent == 1 && dark.statusBar.alphaComponent == 1, "plain")
        do {
            _ = try DesktopAppearance(directory: look.directory.appendingPathComponent("previews"), defaults: prefs)
            throw Failure("accepted incomplete assets")
        } catch is DesktopAssetError {}
        return fonts + [look.font(.readingBody).fontName, look.font(.readingStrong).fontName,
                        hex(light.stock), hex(light.statusBar), hex(dark.stock), hex(dark.statusBar)]
    }

    static func tileBitmap(_ tile: SceneTile, _ renderer: ArtRenderer) throws -> Pixels {
        let image = NSImage(size: tile.bounds.size)
        image.lockFocusFlipped(true)
        tile.draw(tile.bounds)
        image.unlockFocus()
        return try Pixels(renderer.texture(image))
    }

    static func gallery(_ look: DesktopAppearance, _ domain: String) throws -> [String] {
        var choices: [String] = []
        let picker = ScenePicker(look)
        let tiles = picker.items
        try require(tiles.map { $0.scene?.id } == ["toussaint", "wulin", "lujia", nil] && tiles.last?.selected == true,
                    "expected three ordered landscapes and a plain choice")
        for panel in [picker, ScenePicker(look, includePlain: false)] {
            try require(panel.items.count == (panel === picker ? 4 : 3) && panel.bounds.height < 180 &&
                        panel.items.allSatisfy { panel.bounds.contains($0.frame) && $0.frame.minY == 40 } &&
                        panel.bounds.maxX - panel.items.last!.frame.maxX < 20, "unused picker space or clipping")
        }
        for tile in tiles {
            let width = (tile.title as NSString).size(withAttributes: [.font: look.font(.captionStrong)]).width
            try require(tile.accessibilityLabel() == tile.title && width + 6 < tile.bounds.width - 21,
                        "name missing or collides with mode icon \(tile.title)")
        }
        guard let renderer = look.renderer else { throw Failure("no renderer") }
        let picked = SceneTile(look: look, scene: look.scenes[0], selected: true)
        picked.frame = tiles[0].frame
        let normal = try tileBitmap(tiles[0], renderer)
        let ring = try tileBitmap(picked, renderer)
        try require(ring.difference(normal, CGRect(x: 16, y: 0, width: 104, height: 12)) > 120, "selection ring clipped")
        var thumbnails = Set<Data>()
        for index in tiles.indices {
            let gallery = ScenePicker(look)
            let tile = gallery.items[index]
            try require(tile.sendAction(tile.action, to: tile.target), "button target \(index)")
            let after = ScenePicker(look)
            try require(after.items.filter(\.selected).count == 1 && after.items[index].selected, "selection \(index)")
            if let scene = look.currentScene {
                guard let image = look.preview(scene.id), let data = image.tiffRepresentation else {
                    throw Failure("missing preview \(scene.id)")
                }
                thumbnails.insert(data)
                try require(image.size == CGSize(width: 768, height: 432) && look.sceneID == tile.scene?.id,
                            "preview framing or selection \(scene.id)")
                try require(image.size.width > 130 && look.isDark == scene.isDark, "mode \(scene.id)")
                try require(look.palette.statusBar.alphaComponent == 1 && look.palette.statusBar == look.palette.chrome,
                            "chrome \(scene.id)")
                choices.append("\(tile.title) \(hex(look.palette.accent))")
            } else {
                choices.append(tile.title)
            }
        }
        try require(thumbnails.count == 3 && !look.hasScenery, "thumbnail reuse or no-background failed")
        let keyboard = ScenePicker(look)
        keyboard.keyDown(with: key(124))
        keyboard.keyDown(with: key(36))
        try require(look.sceneID == "toussaint", "picker keyboard wrap")
        let closed = ScenePicker(look)
        closed.cancel()
        closed.items[2].performClick(nil)
        try require(look.sceneID == "toussaint", "selection after popover closed")
        let cancelled = ScenePicker(look)
        cancelled.keyDown(with: key(53))
        let next = ScenePicker(look)
        next.items[1].performClick(nil)
        try require(look.sceneID == "wulin", "new picker did not select")
        keyboard.items[0].performClick(nil)
        try require(look.sceneID == "wulin", "replayed dismissed selection")
        cancelled.items[2].performClick(nil)
        try require(look.sceneID == "wulin", "replayed cancelled selection")
        let defaults = UserDefaults(suiteName: domain)!
        look.select("lujia")
        try require(look.isDark && look.sceneID == "lujia" && look.palette.warmLeading, "dark to dark")
        look.select("toussaint")
        look.toggleTheme()
        try require(look.sceneID == "lujia", "forgot sunset after light scene")
        look.select(nil)
        let plain = try DesktopAppearance(directory: look.directory, defaults: defaults)
        try require(plain.isDark && !plain.hasScenery && hex(plain.palette.stock) == "#1b1d20",
                    "lost dark plain or leaked scenic palette")
        plain.select("unknown")
        try require(!plain.hasScenery, "invalid selection enabled scenery")
        plain.restoreScene()
        try require(plain.sceneID == "lujia", "forgot hidden sunset on reload")
        let again = try DesktopAppearance(directory: look.directory, defaults: defaults)
        try require(again.sceneID == "lujia", "restored a different dark scene")
        look.select("wulin")
        look.select("../unknown")
        try require(look.sceneID == "wulin" && !look.palette.warmLeading, "unknown scene or stale light")
        look.toggleMotion()
        look.toggleTransparency()
        let restored = try DesktopAppearance(directory: look.directory, defaults: UserDefaults(suiteName: domain)!)
        try require(restored.sceneID == "wulin" && restored.isDark && !restored.motion && restored.reduceTransparency,
                    "preference reload")
        restored.toggleTheme()
        try require(restored.sceneID == "toussaint" && !restored.isDark, "light scene memory")
        restored.select(nil)
        restored.toggleTheme()
        try require(!restored.hasScenery && restored.isDark, "plain mode should stay plain")
        restored.restoreScene()
        try require(restored.sceneID == "wulin", "dark scene memory")
        defaults.set(Data(#"{"version":1,"dark":true,"scenery":true,"motion":false,"lightScene":"lujia","darkScene":"toussaint"}"#.utf8),
                     forKey: "desktop.appearance")
        let invalid = try DesktopAppearance(directory: look.directory, defaults: defaults)
        try require(invalid.sceneID == "wulin" && !invalid.motion, "wrong-mode dark scene")
        invalid.toggleTheme()
        try require(invalid.sceneID == "toussaint", "wrong-mode light scene")
        for dark in [false, true] {
            let old = #"{"version":1,"dark":\#(dark),"scenery":true,"motion":false,"reduceTransparency":true,"lightScene":"farm","darkScene":"unity"}"#
            defaults.set(Data(old.utf8), forKey: "desktop.appearance")
            let fallback = try DesktopAppearance(directory: look.directory, defaults: defaults)
            try require(fallback.sceneID == (dark ? "wulin" : "toussaint") && fallback.isDark == dark &&
                        !fallback.motion && fallback.reduceTransparency, "retired scene or lost preferences")
            fallback.toggleTheme()
            try require(fallback.sceneID == (dark ? "toussaint" : "wulin"), "retired opposite scene")
        }
        return choices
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
            // The original letters stop before row 296. Only a diffuse wash may remain underneath.
            for x in [136, 225, 314] {
                let letters = awake.count(CGRect(x: x, y: 216, width: 89, height: 76)) { awake.bytes[$0 + 3] > 225 }
                try require(letters > 500, "missing wordmark near \(x), dark=\(dark)")
            }
            let echoes = awake.count(CGRect(x: 130, y: 296, width: 280, height: 24)) { i in
                awake.bytes[i + 3] > 48 || abs(Int(awake.bytes[i + 3]) - Int(awake.bytes[i + 7])) > 4
            }
            try require(echoes == 0, "wordmark reflection or hard shadow: \(echoes) pixels, dark=\(dark)")
            let wash = awake.count(CGRect(x: 245, y: 296, width: 50, height: 6)) { awake.bytes[$0 + 3] > 4 }
            try require(wash > 100, "missing ambient wash, dark=\(dark)")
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
        for scene in look.scenes {
            look.select(nil)
            if scene.isDark != look.isDark { look.toggleTheme() }
            try await face.ready()
            let plain = try Pixels.capture(face)
            look.select(scene.id)
            try require(try Pixels.capture(face).difference(plain, CGRect(x: 352, y: 36, width: 46, height: 92),
                                                           threshold: 45) > 340, "missing charm \(scene.id)")
        }
        let sunset = try Pixels.capture(face)
        look.select("wulin")
        try await face.ready()
        let rain = try Pixels.capture(face)
        try require(sunset.difference(rain, CGRect(x: 352, y: 36, width: 46, height: 92), threshold: 30) > 280,
                    "reused rain charm for sunset")
        try require(sunset.difference(rain, CGRect(x: 140, y: 224, width: 260, height: 56), threshold: 2) > 500,
                    "wordmark did not take the current palette")
        var triples = 0
        face.onTripleClick = { triples += 1 }
        [1.0, 1.27, 2.31, 2.49].forEach { face.tap(at: $0) }
        try require(triples == 0, "long gap counted as triple click")
        face.tap(at: 2.65)
        try require(triples == 1, "missing triple click")
        let paused = try Pixels.capture(face)
        look.clock.advance(to: 90, focused: false)
        look.clock.advance(to: 180, focused: true)
        try require(try Pixels.capture(face).bytes == paused.bytes, "lost focus advanced the animation")
        look.toggleMotion()
        advance(look, 1)
        try require(try Pixels.capture(face).bytes == paused.bytes, "paused animation moved")
        return eyes
    }

    static func sunset(_ look: DesktopAppearance) async throws {
        look.select("lujia")
        let scene = SceneryView(look), rim = GlassRimView(look)
        scene.setFrameSize(.init(width: 960, height: 600))
        let tray = CGRect(x: 267, y: 442, width: 605, height: 110)
        scene.surfaces = .init(editor: tray, radius: 26, rail: 202)
        rim.setFrameSize(tray.size)
        rim.align(in: tray, crop: scene.crop)
        try await scene.ready()
        try await rim.ready()
        let start = try Pixels.capture(scene)
        advance(look, 0.8)
        let light = try Pixels.capture(scene), bright = try Pixels.capture(rim)
        advance(look, 2.4)
        let shade = try Pixels.capture(scene), dim = try Pixels.capture(rim)
        try require(look.clock.egg >= ArtClock.inactive, "ambient light started an interaction")
        let lake = CGRect(x: 209, y: 309, width: 249, height: 81)
        let rimBox = CGRect(x: 0, y: 0, width: 180, height: 110)
        let changes = [
            ("water", start.difference(light, lake, threshold: 16), 750),
            ("mist", light.difference(shade, CGRect(x: 310, y: 218, width: 189, height: 78), threshold: 8), 1000),
            ("reeds", light.difference(shade, CGRect(x: 204, y: 424, width: 62, height: 132), threshold: 9), 300),
            ("rail", light.difference(shade, CGRect(x: 155, y: 130, width: 45, height: 195), threshold: 9), 450),
            ("footer", light.difference(shade, CGRect(x: 168, y: 574, width: 240, height: 22), threshold: 6), 180),
            ("glass", bright.difference(dim, rimBox, threshold: 7), 130)
        ]
        FileHandle.standardError.write(Data("夕照自然光像素 \(changes)\n".utf8))
        for (part, count, minimum) in changes {
            try require(count >= minimum, "static sunset \(part) \(count) < \(minimum)")
        }
        for area in [CGRect(x: 551, y: 322, width: 220, height: 43), CGRect(x: 735, y: 0, width: 222, height: 211)] {
            try require(light.difference(shade, area, threshold: 1) == 0, "boat or mountain flashed")
        }
        try require(bright.difference(dim, rimBox.insetBy(dx: 23, dy: 23), threshold: 1) == 0,
                    "light crossed editor text")
        try require(bright.count(rimBox) { i in Int(bright.bytes[i+2]) - Int(bright.bytes[i]) > 9 } > 140,
                    "missing champagne reflection")
        let far = CGRect(x: 425, y: 0, width: 180, height: 110)
        try require(bright.difference(dim, far, threshold: 7) < 90, "reflection lit both sides equally")
        look.clock.advance(to: 30, focused: false)
        look.clock.advance(to: 31, focused: true)
        try require(try Pixels.capture(scene).bytes == shade.bytes, "sunset jumped after focus loss")
        look.toggleMotion()
        advance(look, 1.0)
        try require(try Pixels.capture(scene).bytes == shade.bytes && Pixels.capture(rim).bytes == dim.bytes,
                    "sunset moved while paused")
        look.toggleMotion()
        advance(look, 0.7)
        try require(try Pixels.capture(scene).difference(shade, lake, threshold: 16) > 500, "water did not resume")
    }

    static func landmarks(_ look: DesktopAppearance) async throws -> [String] {
        try await sunset(look)
        let scenery = SceneryView(look)
        var events: [Bool] = []
        scenery.onImmersiveChange = { events.append($0) }
        var results: [String] = []
        let points = [CGPoint(x: 506.0 / 640, y: 126.0 / 360), CGPoint(x: 527.0 / 640, y: 146.0 / 360),
                      CGPoint(x: 1192.0 / 1586, y: 625.0 / 992)]
        try require(look.scenes.count == points.count, "untested landmark")
        for (scene, reference) in zip(look.scenes, points) {
            look.select(scene.id)
            try await scenery.ready()
            try require(look.clock.egg >= ArtClock.inactive && look.clock.pulse >= ArtClock.inactive, "stale impact \(scene.id)")
            scenery.setFrameSize(NSSize(width: 640, height: 480))
            advance(look, 0.5)
            let empty = CGPoint(x: 72, y: 71)
            scenery.click(at: empty)
            advance(look, 0.1)
            let ripple = try Pixels.capture(scenery)
            try require(look.clock.egg >= ArtClock.inactive && look.clock.pulse < 0.15, "empty click triggered egg \(scene.id)")
            look.clock.reset()
            try require(try ripple.difference(Pixels.capture(scenery), threshold: 2) > 5, "no ripple \(scene.id)")
            guard let crop = scenery.crop else { throw Failure("missing crop") }
            let narrow = crop.viewPoint(reference)
            try require(scenery.bounds.contains(narrow), "landmark cropped at minimum size \(scene.id)")
            scenery.click(at: narrow)
            try require(look.clock.egg == 0, "landmark did not trigger \(scene.id)")
            try require(hypot(look.clock.impact.x - reference.x, look.clock.impact.y - reference.y) < 0.003,
                        "landmark position \(scene.id)")
            advance(look, 0.35)
            for (w, h, drawer) in [(640, 480, 224), (1160, 760, 320), (1440, 900, 320)] {
                scenery.setFrameSize(CGSize(width: w, height: h))
                for width in [0, drawer / 2, drawer, 0] {
                    let right = CGFloat(w - width)
                    scenery.workspaceRight = width == 0 ? nil : right
                    guard let crop = scenery.crop, let image = scenery.image else { throw Failure("missing crop") }
                    let frame = scenery.fallbackFrame
                    let art = scene.id == "lujia" ? CGSize(width: 1586, height: 992) : CGSize(width: 1672, height: 941)
                    let hit = CGPoint(x: frame.minX + reference.x * frame.width, y: frame.minY + reference.y * frame.height)
                    try require(image.size == art && abs(frame.width / frame.height - art.width / art.height) < 0.00001,
                                "stretched art \(scene.id)")
                    try require(hit.x > 0 && hit.x < right && scenery.bounds.contains(hit), "landmark behind drawer \(scene.id)")
                    let pixel = crop.viewPoint(reference)
                    try require(abs(pixel.x-hit.x) < 0.1 && abs(pixel.y-hit.y) < 0.1, "mismatched fallback")
                    let actual = try Pixels.capture(scenery)
                    try require(actual.bytes[actual.bytes.count-1] == 255, "unfilled crop")
                    if scene.id == "lujia" {
                        let sun = crop.viewPoint(CGPoint(x: 417.0/1586, y: 353.0/992))
                        if scenery.bounds.contains(sun) {
                            let i = 4*(actual.width*Int(sun.y)+Int(sun.x))
                            try require(actual.bytes[i+2] > 240 && actual.bytes[i+1] > 230, "sun not at projected location")
                        }
                    }
                    look.clock.reset()
                    scenery.click(at: hit)
                    try require(look.clock.egg == 0, "missed \(scene.id) \(w) \(width)")
                    look.clock.reset()
                    scenery.click(at: CGPoint(x: hit.x, y: hit.y - 0.19 * frame.height))
                    try require(look.clock.egg >= ArtClock.inactive, "oversized hit area \(scene.id)")
                }
            }
            scenery.setFrameSize(NSSize(width: 640, height: 360))
            let hit = scene.id == "lujia" ? CGPoint(x: 481, y: 235) :
                CGPoint(x: reference.x * 640, y: reference.y * 360)
            scenery.click(at: hit)
            try require(look.clock.egg == 0, "wide hit after resize \(scene.id)")
            advance(look, scene.id == "wulin" ? 0.85 : 2.2)
            let effect = try Pixels.capture(scenery)
            let withoutEgg = scenery.frameData(revealingEgg: false)
            let difference = try effect.difference(Pixels.capture(scenery, frame: withoutEgg), threshold: 4)
            try require(difference > 50, "missing effect \(scene.id) \(difference)")
            if scene.id == "lujia" {
                let quiet = try Pixels.capture(scenery, frame: withoutEgg)
                for region in [CGRect(x: 0, y: 0, width: 640, height: 176),
                               CGRect(x: 369, y: 197, width: 141, height: 26),
                               CGRect(x: 0, y: 294, width: 640, height: 66)] {
                    try require(effect.difference(quiet, region, threshold: 1) == 0, "glint escaped the water \(region)")
                }
                advance(look, 1.0)
                let settled = try Pixels.capture(scenery)
                try require(try settled.bytes == Pixels.capture(scenery, frame: scenery.frameData(revealingEgg: false)).bytes,
                            "gold lingered after fade")
            }
            let shader = scenery.shader?.rawValue ?? ""
            results.append("\(scene.id) \(shader) \(scene.spell)")
        }
        try require(events.isEmpty, "landmark hid the workspace")
        return results
    }

    static func commands(_ look: DesktopAppearance) async throws -> [String] {
        let scenery = ReadingScene(look), rim = GlassRimView(look)
        scenery.setFrameSize(NSSize(width: 640, height: 360))
        rim.setFrameSize(NSSize(width: 400, height: 90))
        var selected: [String] = []
        for n in 1...3 {
            try require(scenery.handleKey(key(18, "\(n)")), "direct key")
            selected.append(look.sceneID ?? "missing")
        }
        for n in ["0", "4", "9"] {
            try require(!scenery.handleKey(key(18, n)) && look.sceneID == "lujia", "unexpected key \(n)")
        }
        var immersiveChanges: [Bool] = []
        scenery.onImmersiveChange = { immersiveChanges.append($0) }
        scenery.triggerEgg()
        try require(immersiveChanges.isEmpty, "hidden before artwork ready")
        try require(scenery.handleKey(key(124)) && look.sceneID == "toussaint", "next")
        try await scenery.ready()
        try require(immersiveChanges.isEmpty && look.clock.egg > 10, "late effect crossed scene")
        try require(scenery.handleKey(key(123)) && look.sceneID == "lujia", "previous")
        for flag: NSEvent.ModifierFlags in [.option, .command, .control, .shift] {
            try require(!scenery.handleKey(key(14, "e", flags: flag)), "modified key fired")
        }
        try require(!scenery.handleKey(key(14, "e", held: true)) && look.clock.egg > 0, "repeat fired")
        try require(scenery.handleKey(key(3, "f")) && scenery.immersive, "F")
        guard let bar = scenery.subviews.compactMap({ $0 as? ImmersiveControls }).first else {
            throw Failure("immersive controls")
        }
        let label = bar.choice.attributedTitle
        try require(label.string == "陆家村 · 夕照再会" && label.size().width + 8 <= bar.choice.bounds.width &&
                    bar.choice.accessibilityLabel()?.contains(label.string) == true, "clipped immersive choice")
        try require(scenery.handleKey(key(53)) && !scenery.immersive, "Esc")
        try require(scenery.handleKey(key(49, " ")) && !look.motion, "Space")
        look.select("toussaint")
        try await rim.ready()
        try await scenery.ready()
        try require(scenery.shader == .toussaint && look.clock.egg >= ArtClock.inactive, "paused scene retained an old effect")
        scenery.layoutSubtreeIfNeeded()
        guard let canvas = scenery.layer?.sublayers?.compactMap({ $0 as? CAMetalLayer }).first,
              let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 640, pixelsHigh: 360,
                                          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: image) else { throw Failure("startup canvas") }
        // A visible drawable layer has no pixels until the first frame is presented.
        canvas.isHidden = false
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.cgContext.clear(scenery.bounds)
        scenery.draw(scenery.bounds)
        NSGraphicsContext.restoreGraphicsState()
        canvas.isHidden = true
        try require((image.colorAt(x: 320, y: 180)?.alphaComponent ?? 0) > 0.99 &&
                    image.colorAt(x: 160, y: 180) != image.colorAt(x: 480, y: 180),
                    "missing scenic backing before first presentation")
        let samples = [60, 300, 530].map { image.colorAt(x: $0, y: 180) }
        scenery.surfaces = .init(editor: CGRect(x: 200, y: 125, width: 230, height: 110), radius: 26, rail: 120)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        scenery.draw(scenery.bounds)
        NSGraphicsContext.restoreGraphicsState()
        try require(image.colorAt(x: 60, y: 180) != samples[0], "unprotected startup sidebar")
        try require(image.colorAt(x: 300, y: 180) != samples[1], "unprotected startup composer")
        try require(image.colorAt(x: 530, y: 180) == samples[2], "startup tint escaped glass")
        scenery.surfaces = nil
        let plain = try Pixels.capture(scenery)
        scenery.frames.removeAll()
        scenery.workspaceRight = 600
        scenery.readingRect = NSRect(x: 80, y: 8, width: 360, height: 320)
        scenery.workspaceRight = nil
        let readingRect = NSRect(x: 142, y: 8, width: 360, height: 105)
        scenery.readingRect = readingRect
        scenery.layoutSubtreeIfNeeded()
        try require(scenery.frames == [ArtVector(142, 360, 113, 0)], "redundant scenery redraws \(scenery.frames)")
        scenery.readingRect = readingRect
        scenery.layoutSubtreeIfNeeded()
        try require(scenery.frames.count == 1, "unchanged mask redrew scenery")
        let scrim = try Pixels.capture(scenery)
        let near = scrim.difference(plain, CGRect(x: 180, y: 55, width: 280, height: 55), threshold: 20)
        let tail = scrim.difference(plain, CGRect(x: 180, y: 300, width: 280, height: 55), threshold: 20)
        try require(near > 1000 && near > tail * 2, "reading gradient \(near) \(tail)")
        for id in ["wulin", "lujia", "toussaint"] {
            look.select(id)
            try await scenery.ready()
            scenery.readingRect = .zero
            let full = try Pixels.capture(scenery)
            scenery.readingRect = CGRect(x: 142, y: 8, width: 360, height: 320)
            let reading = try Pixels.capture(scenery)
            let edge = CGRect(x: 455, y: 200, width: 44, height: 110)
            let paper = look.palette.stock.rgba * 255
            func distance(_ image: Pixels, _ offset: Int) -> Int {
                abs(Int(image.bytes[offset]) - Int(paper.z)) +
                abs(Int(image.bytes[offset + 1]) - Int(paper.y)) +
                abs(Int(image.bytes[offset + 2]) - Int(paper.x))
            }
            let exposed = full.count(edge) { i in
                let delta = distance(full, i)
                return delta > 36 && distance(reading, i) * 100 > delta * 66
            }
            try require(full.count(edge) { distance(full, $0) > 36 } > 100 && exposed < 24,
                        "unprotected reading edge \(id) \(exposed)")
            try require(reading.difference(full, CGRect(x: 0, y: 10, width: 30, height: 320), threshold: 3) == 0,
                        "scrim reached the far margin \(id)")
            scenery.toggleImmersive()
            let natural = try Pixels.capture(scenery)
            try require(natural.difference(full, threshold: 2) == 0, "scrim in immersive mode")
            scenery.toggleImmersive()
        }
        try await rim.ready()
        for id in ["wulin", "lujia", "wulin"] {
            look.select(id)
            try await rim.ready()
            rim.focused = true
            let edge = try Pixels.capture(rim)
            func warmth(_ x: Int) -> Int {
                var value = 0
                for y in 22..<68 {
                    for col in x..<(x+10) {
                        let i = 4*(edge.width*y+col)
                        value += Int(edge.bytes[i+2])-Int(edge.bytes[i])
                    }
                }
                return value
            }
            let left = warmth(0), right = warmth(390)
            try require(id == "lujia" ? left > 0 && right < 0 : left < 0 && right > 0,
                        "wrong light direction \(id) \(left), \(right)")
            rim.focused = false
            let still = try Pixels.capture(rim)
            try require(still.difference(edge, threshold: 1) > 70 &&
                        still.difference(edge, CGRect(x: 20, y: 20, width: 360, height: 50), threshold: 1) == 0,
                        "focus not confined to edges \(id)")
        }
        look.select("toussaint")
        try await rim.ready()
        try await scenery.ready()
        let unfocused = try Pixels.capture(rim)
        rim.focused = true
        let focused = try Pixels.capture(rim)
        try require(focused.difference(unfocused, threshold: 1) > 100, "focus reflection")
        try require(focused.bytes[(45 * 400 + 200) * 4 + 3] == 0 && rim.hitTest(.zero) == nil, "editor occluded")
        look.toggleTransparency()
        try require(rim.isHidden && rim.shader == nil, "reduced transparency still drawing")
        try require(scenery.handleKey(key(14, "e")) && look.motion && look.clock.egg == 0, "E")
        return selected
    }
}
