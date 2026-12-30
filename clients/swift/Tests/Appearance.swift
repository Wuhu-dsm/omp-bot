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
private struct Pixels {
    let width: Int
    let height: Int
    let bytes: [UInt8]

    init(_ texture: MTLTexture) {
        width = texture.width
        height = texture.height
        var bgra = [UInt8](repeating: 0, count: width * height * 4)
        texture.getBytes(&bgra, bytesPerRow: width * 4, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
        bytes = bgra
    }

    func count(_ rect: CGRect, _ matches: (Int) -> Bool) -> Int {
        var result = 0
        for y in Int(rect.minY)..<Int(rect.maxY) {
            for x in Int(rect.minX)..<Int(rect.maxX) where matches(4 * (y * width + x)) { result += 1 }
        }
        return result
    }

    func difference(_ other: Pixels, _ rect: CGRect? = nil, threshold: Int = 8) -> Int {
        count(rect ?? CGRect(x: 0, y: 0, width: width, height: height)) { i in
            for n in i..<(i + 4) where abs(Int(bytes[n]) - Int(other.bytes[n])) >= threshold { return true }
            return false
        }
    }

    func ink(x: Int, dark: Bool) -> Int {
        count(CGRect(x: x - 18, y: 106, width: 36, height: 36)) { i in
            Int(bytes[i]) + Int(bytes[i + 1]) + Int(bytes[i + 2]) < (dark ? 170 : 285) && bytes[i + 3] > 225
        }
    }

    static func capture(_ view: ArtView, frame: ArtFrame? = nil) throws -> Pixels {
        guard let device = view.look.renderer?.device else { throw Failure("Metal unavailable") }
        let format = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm,
            width: Int(view.bounds.width), height: Int(view.bounds.height), mipmapped: false)
        format.storageMode = .shared
        format.usage = .renderTarget
        guard let target = device.makeTexture(descriptor: format) else { throw Failure("render target") }
        let buffer = try view.render(frame ?? view.frameData(), to: target)
        buffer.commit()
        buffer.waitUntilCompleted()
        if let error = buffer.error { throw error }
        try require(buffer.status == .completed, "incomplete Metal command")
        return Pixels(target)
    }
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
        try require(tiles.count == 3 && tiles.last?.selected == true, "expected two landscapes and a plain choice")
        for panel in [picker, ScenePicker(look, includePlain: false)] {
            try require(panel.items.count == (panel === picker ? 3 : 2) && panel.bounds.height < 180 &&
                        panel.items.allSatisfy { panel.bounds.contains($0.frame) && $0.frame.minY == 40 } &&
                        panel.bounds.maxX - panel.items.last!.frame.maxX < 20, "unused picker space or clipping")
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
                try require(image.size.width > 130 && look.isDark == scene.isDark, "mode \(scene.id)")
                try require(look.palette.statusBar.alphaComponent == 1 && look.palette.statusBar == look.palette.chrome,
                            "chrome \(scene.id)")
                choices.append("\(tile.title) \(hex(look.palette.accent))")
            } else {
                choices.append(tile.title)
            }
        }
        try require(thumbnails.count == 2 && !look.hasScenery, "thumbnail reuse or no-background failed")
        let keyboard = ScenePicker(look)
        keyboard.keyDown(with: key(124))
        keyboard.keyDown(with: key(36))
        try require(look.sceneID == "toussaint", "picker keyboard wrap")
        let cancelled = ScenePicker(look)
        cancelled.keyDown(with: key(53))
        let next = ScenePicker(look)
        next.items[1].performClick(nil)
        try require(look.sceneID == "wulin", "new picker did not select")
        keyboard.items[0].performClick(nil)
        try require(look.sceneID == "wulin", "replayed dismissed selection")
        cancelled.items[2].performClick(nil)
        try require(look.sceneID == "wulin", "replayed cancelled selection")
        look.select("wulin")
        look.select("../unknown")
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
        let defaults = UserDefaults(suiteName: domain)!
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

    static func landmarks(_ look: DesktopAppearance) async throws -> [String] {
        let scenery = SceneryView(look)
        var events: [Bool] = []
        scenery.onImmersiveChange = { events.append($0) }
        var results: [String] = []
        let points: [(Double, Double)] = [(506, 126), (527, 146)]
        try require(look.scenes.count == points.count, "untested landmark")
        for (scene, pixel) in zip(look.scenes, points) {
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
            let reference = CGPoint(x: pixel.0 / 640, y: pixel.1 / 360)
            let narrow = crop.viewPoint(reference)
            try require(scenery.bounds.contains(narrow), "landmark cropped at minimum size \(scene.id)")
            scenery.click(at: narrow)
            try require(look.clock.egg == 0, "landmark did not trigger \(scene.id)")
            try require(hypot(look.clock.impact.x - reference.x, look.clock.impact.y - reference.y) < 0.003,
                        "landmark position \(scene.id)")
            advance(look, 0.35)
            scenery.setFrameSize(NSSize(width: 640, height: 360))
            let hit = CGPoint(x: pixel.0, y: pixel.1)
            scenery.click(at: hit)
            try require(look.clock.egg == 0, "wide hit after resize \(scene.id)")
            advance(look, scene.id == "wulin" ? 0.85 : 2.2)
            let effect = try Pixels.capture(scenery)
            let withoutEgg = scenery.frameData(revealingEgg: false)
            let difference = try effect.difference(Pixels.capture(scenery, frame: withoutEgg), threshold: 4)
            try require(difference > 50, "missing effect \(scene.id) \(difference)")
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
        for n in 1...2 {
            try require(scenery.handleKey(key(18, "\(n)")), "direct key")
            selected.append(look.sceneID ?? "missing")
        }
        for n in ["0", "3", "4", "9"] {
            try require(!scenery.handleKey(key(18, n)) && look.sceneID == "wulin", "unexpected key \(n)")
        }
        var immersiveChanges: [Bool] = []
        scenery.onImmersiveChange = { immersiveChanges.append($0) }
        scenery.triggerEgg()
        try require(immersiveChanges.isEmpty, "hidden before artwork ready")
        try require(scenery.handleKey(key(124)) && look.sceneID == "toussaint", "next")
        try await scenery.ready()
        try require(immersiveChanges.isEmpty && look.clock.egg > 10, "late effect crossed scene")
        try require(scenery.handleKey(key(123)) && look.sceneID == "wulin", "previous")
        for flag: NSEvent.ModifierFlags in [.option, .command, .control] {
            try require(!scenery.handleKey(key(14, "e", flags: flag)), "modified key fired")
        }
        try require(!scenery.handleKey(key(14, "e", held: true)) && look.clock.egg > 0, "repeat fired")
        try require(scenery.handleKey(key(3, "f")) && scenery.immersive, "F")
        try require(scenery.handleKey(key(53)) && !scenery.immersive, "Esc")
        try require(scenery.handleKey(key(49, " ")) && !look.motion, "Space")
        look.select("toussaint")
        try await rim.ready()
        try await scenery.ready()
        try require(scenery.prior == nil, "paused scene blended")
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
        for id in ["wulin", "toussaint"] {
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
