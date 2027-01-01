import AppKit
import ImageIO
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
    static func run(_ action: String, directory: URL, root: URL) async throws -> [String] {
        let domain = "appearance.\(UUID())"
        let prefs = UserDefaults(suiteName: domain)!
        defer { prefs.removePersistentDomain(forName: domain) }
        let look = try DesktopAppearance(directory: directory, defaults: prefs)
        switch action {
        case "appearance-assets":
            try await checkMountedMarks(look)
            return try assets(look, prefs)
        case "appearance-preferences":
            let restored = try preferences(look, prefs)
            try checkCoatRefresh(directory, root)
            return restored
        case "appearance-cat": return try await cat(look)
        default: throw Failure("unexpected case")
        }
    }

    static func checkMountedMarks(_ look: DesktopAppearance) async throws {
        let mode = look.options.theme.mode
        let rect = NSRect(x: 0, y: 0, width: 48, height: 24)
        let window = NSWindow(contentRect: rect, styleMask: .borderless, backing: .buffered, defer: false)
        let host = NSHostingView(rootView: HStack(spacing: 0) {
            ProviderMark(id: "openai", size: 24, look: look)
            ProviderMark(id: "loopback", size: 24, look: look)
        }.background(Color.gray))
        window.contentView = host
        defer { window.contentView = nil; look.setTheme(mode) }
        for next in [DesktopTheme.Mode.light, .dark, .light] {
            look.setTheme(next)
            let ink = look.palette.ink
            for x in [0, 24] {
                let area = NSRect(x: CGFloat(x), y: 0, width: 24, height: 24)
                // Capture both marks on their original host so a new view cannot hide stale colors.
                var matches = 0
                for _ in 0..<60 {
                    host.layoutSubtreeIfNeeded()
                    let pixels = try captureSRGB(in: host, rect: area)
                    matches = 0
                    for y in 0..<pixels.pixelsHigh {
                        for i in 0..<pixels.pixelsWide where pixels.sampledSRGB(x: i, y: y)?.matches(ink, tolerance: 0.14) == true {
                            matches += 1
                        }
                    }
                    if matches >= 4 { break }
                    try await Task.sleep(for: .milliseconds(20))
                }
                try require(matches >= 4, "mounted provider mark at \(x) ignored \(next) foreground")
            }
        }
    }

    static func assets(_ look: DesktopAppearance, _ prefs: UserDefaults) throws -> [String] {
        let body = look.font(.readingBody)
        try require(body == NSFont.systemFont(ofSize: 16), "expected system reading text at 16 pt, got \(body.fontName) at \(body.pointSize)")
        for (image, width) in [(look.trayIcon, 48), (look.appIcon, 256)] {
            guard let rep = image.representations.first else { throw Failure("icon missing") }
            try require(rep.pixelsWide == width && rep.pixelsHigh == width && image.isTemplate == (width == 48),
                        "icon dimensions or template \(width)")
            try require(try Pixels(image).hasInk, "missing or opaque icon \(width)")
        }
        try require(look.trayIcon.size == NSSize(width: 18, height: 18), "tray icon must fit 18 pt")
        for icon in NianGaoIcon.allCases {
            let image = icon.image(look, size: 18)
            let data = try Pixels(image)
            try require(image.isTemplate && image.size == NSSize(width: 18, height: 18) &&
                        data.count { data.bytes[$0 + 3] > 64 } > data.width * data.height / 50 &&
                        data.count { data.bytes[$0 + 3] == 0 } > data.width * data.height / 10,
                        "missing or clipped template \(icon)")
        }
        for role in DesktopTextRole.allCases {
            let font = look.font(role)
            let expected = role == .code ? NSFont.monospacedSystemFont(ofSize: role.size, weight: .regular)
                                        : NSFont.systemFont(ofSize: role.size, weight: role.weight)
            try require(font == expected, "unexpected font for \(role): \(font)")
            if role != .micro { try require(font.pointSize >= 12, "undersized ordinary type role \(role)") }
            let fallback = CTFontCreateForString(font, "景" as CFString, CFRange(location: 0, length: 1))
            var character: UniChar = 0x666f, glyph: CGGlyph = 0
            try require(CTFontGetGlyphsForCharacters(fallback, &character, &glyph, 1) && glyph != 0, "CJK font \(role)")
        }
        try require(look.font(.readingStrong) == NSFont.systemFont(ofSize: 16, weight: .medium) &&
                    look.font(.readingTitle1) == NSFont.systemFont(ofSize: 28, weight: .medium) &&
                    look.font(.input) == NSFont.systemFont(ofSize: 15) &&
                    look.font(.code) == NSFont.monospacedSystemFont(ofSize: 14, weight: .regular), "reading type roles")
        try require(DesktopTextRole.readingBody.lineHeight == 22 && DesktopTextRole.readingTitle1.lineHeight == 34 &&
                    DesktopTextRole.code.lineHeight == 21 && DesktopTextRole.input.lineHeight == 24 &&
                    DesktopTextRole.panelTitle.lineHeight == 26 && DesktopTextRole.captionStrong.lineHeight == 16,
                    "reading or control line heights")
        try require(look.motion, "fresh appearance must enable motion")
        let files = try FileManager.default.subpathsOfDirectory(atPath: look.directory.path)
        try require(!files.contains { $0.hasSuffix(".wgsl") || $0.hasSuffix(".ttf") ||
                    $0 == "previews" || $0 == "scenery" || $0.hasPrefix("catboy-") && $0.hasSuffix(".svg") },
                    "retired artwork or bundled type in desktop resources")
        // A valid NSImage can still lose whole subpaths during native drawing.
        // Exercise every provider, including those absent from the loopback account.
        for name in files.sorted() where name.hasPrefix("providers/") && name.hasSuffix(".svg") {
            guard let mark = NSImage(contentsOf: look.directory.appendingPathComponent(name)), mark.isValid
            else { throw Failure("invalid provider vector: \(name)") }
            mark.size = NSSize(width: 24, height: 24)
            let rendered = try Pixels(mark)
            try require(rendered.count { rendered.bytes[$0 + 3] > 0 } > 0, "empty provider vector: \(name)")
        }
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
            return try Pixels(image)
        }
        try require(codex.image != nil && openAI.image != nil && unknown.image == nil, "wrong provider asset lookup")
        let lightCodex = try providerPixels(codex)
        let lightOpenAI = try providerPixels(openAI)
        let codexColor = lightCodex.count { i in
            lightCodex.bytes[i + 3] > 200 && abs(Int(lightCodex.bytes[i]) - Int(lightCodex.bytes[i + 2])) > 25
        }
        try require(codexColor > 100, "Codex provider art lost its color")
        let light = look.palette
        try require(hex(light.userBubble) == "#d6cdcf" && hex(light.agentBubble) == "#e9eaeb",
                    "light conversation colors")
        look.toggleTheme()
        let dark = look.palette
        let darkCodex = try providerPixels(codex)
        let darkOpenAI = try providerPixels(openAI)
        try require(lightCodex.bytes == darkCodex.bytes && lightOpenAI.bytes != darkOpenAI.bytes,
                    "provider art ignored fixed or theme foreground colors")
        try require(hex(dark.userBubble) == "#5c4d50" && hex(dark.agentBubble) == "#1f1f20",
                    "dark conversation colors")
        for palette in [light, dark] {
            try require(palette.send == palette.userBubble && palette.sendForeground == palette.ink &&
                        hex(palette.primary) == "#0064d4" && hex(palette.primaryForeground) == "#ffffff",
                        "send or approval color")
            try require(contrast(palette.primaryForeground, palette.primary) >= 4.5, "approval contrast")
            for color in [palette.userBubble, palette.agentBubble, palette.composer, palette.panel, palette.popover] {
                try require(color.alphaComponent == 1 && contrast(palette.ink, color) >= 4.5,
                            "transparent or illegible surface \(hex(color))")
            }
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
        return [hex(light.stock), hex(light.statusBar), hex(dark.stock), hex(dark.statusBar)]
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
            try require(!current.allowsMenuBlur && !current.palette.allowsMenuBlur, "transparency override ignored")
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
        try require(look.coat == .milk, "unexpected default coat")
        for coat in [NianGaoCoat.blue, .cocoa, .milk] {
            look.coat = coat
            let loaded = try DesktopAppearance(directory: look.directory, defaults: defaults)
            try require(loaded.coat == coat && loaded.isDark == dark, "coat or appearance lost on reload")
        }
        return restored
    }

    static func checkCoatRefresh(_ assets: URL, _ root: URL) throws {
        let shared = root.appendingPathComponent("shared")
        let separate = root.appendingPathComponent("separate")
        for folder in [shared, separate] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        func appearance(_ folder: URL) throws -> DesktopAppearance {
            try DesktopAppearance(directory: assets, defaults: DesktopDefaults(root: folder))
        }
        let a = try appearance(shared), b = try appearance(shared), other = try appearance(separate)
        let windows = [a, b, other].map { look in
            let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 128, height: 128),
                                  styleMask: [.titled], backing: .buffered, defer: false)
            window.contentView = CatboyView(look)
            return window
        }
        defer { for window in windows { window.contentView = nil } }
        a.coat = .cocoa
        b.refreshPreferences()
        other.refreshPreferences()
        try require(b.coat == .cocoa && other.coat == .milk, "coat did not refresh in just the shared profile")
        b.coat = .blue
        a.refreshPreferences()
        b.refreshPreferences()
        other.refreshPreferences()
        let reopened = try appearance(shared)
        try require(a.coat == .blue && b.coat == .blue && reopened.coat == .blue && other.coat == .milk,
                    "reactivating the older window overwrote the latest coat")
    }

    static func checkBackgroundAvatar(_ look: DesktopAppearance) async throws {
        let rect = NSRect(x: 0, y: 0, width: 128, height: 128)
        let window = NSWindow(contentRect: rect, styleMask: .borderless, backing: .buffered, defer: false)
        let container = NSView(frame: rect)
        let host = NSHostingView(rootView: NianGaoAvatar(look, pose: .idle, size: 128))
        let savedCoat = look.coat
        defer { window.contentView = nil; look.coat = savedCoat }
        container.isHidden = true
        window.contentView = container
        container.addSubview(host)
        host.frame = .zero
        container.layoutSubtreeIfNeeded()

        func avatar(in view: NSView) -> CatboyView? {
            if let face = view as? CatboyView { return face }
            for child in view.subviews {
                if let face = avatar(in: child) { return face }
            }
            return nil
        }

        func reveal(_ pose: NianGaoPose, coat: NianGaoCoat) async throws {
            container.isHidden = false
            host.frame = rect
            container.layoutSubtreeIfNeeded()
            let url = pose.url(look, coat: coat)
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let poster = CGImageSourceCreateImageAtIndex(source, pose.poster, nil) else {
                throw Failure("missing representative frame for \(pose)")
            }
            let expected = try Pixels(poster).bytes
            var examined: CGImage?
            for _ in 0..<100 {
                if let face = avatar(in: host) {
                    try require(!face.isPlaying, "occluded avatar started a clock")
                    for layer in face.layer?.sublayers ?? [] where !layer.bounds.isEmpty {
                        guard let content = layer.contents, CFGetTypeID(content as CFTypeRef) == CGImage.typeID
                        else { continue }
                        let image = content as! CGImage
                        if image === examined { continue }
                        examined = image
                        if try Pixels(image).bytes == expected { return }
                    }
                }
                try await Task.sleep(for: .milliseconds(10))
            }
            throw Failure("occluded inspector lost \(coat) \(pose) poster")
        }

        try await reveal(.idle, coat: savedCoat)
        container.isHidden = true
        look.coat = savedCoat == .blue ? .cocoa : .blue
        try await reveal(.idle, coat: look.coat)
        host.rootView = NianGaoAvatar(look, pose: .wave, size: 128, animated: false)
        try await reveal(.wave, coat: look.coat)
    }

    static func cat(_ look: DesktopAppearance) async throws -> [String] {
        try await checkBackgroundAvatar(look)
        try await checkDisplaySampling(look)
        try await checkAvatarResume(look)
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

        let face = CatboyView(look)
        face.setFrameSize(NSSize(width: 128, height: 128))
        try require(face.accessibilityRole() == .image && !face.accessibilityPerformPress(),
                    "non-interactive avatar advertises a button")
        var pressed = 0
        face.onPress = { pressed += 1 }
        for mode in [DesktopTheme.Mode.light, .dark] {
            look.setTheme(mode)
            face.appearanceChanged()
            try require(face.accessibilityLabel() == "年糕" && face.accessibilityRole() == .button &&
                        face.accessibilityPerformPress(), "avatar action \(mode)")
        }
        look.toggleMotion()
        face.appearanceChanged()
        try require(!face.isPlaying && face.accessibilityPerformPress() && pressed == 3, "paused avatar lost its action")

        let poses: [(NianGaoPose, Int, Int)] = [
            (.idle, 156, 34), (.wave, 96, 30), (.listen, 96, 40), (.think, 90, 42), (.work, 126, 51),
            (.make, 120, 51), (.done, 65, 26), (.rest, 165, 61), (.nod, 66, 11), (.stretch, 100, 45)
        ]
        try require(NianGaoPose.allCases.count == poses.count && NianGaoCoat.allCases.count == 3, "pose inventory")
        var files = Set<URL>()
        for (pose, count, poster) in poses {
            var playback = NianGaoPlayback()
            playback.set(pose, animated: false)
            playback.advance(to: 0, focused: true)
            playback.advance(to: 1, focused: true)
            try require(playback.displayedPose == pose && playback.frameIndex == poster, "reduced motion \(pose)")
            for coat in NianGaoCoat.allCases {
                let url = pose.url(look, coat: coat)
                guard files.insert(url).inserted, let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      CGImageSourceGetCount(source) == count else { throw Failure("bad frames \(url.lastPathComponent)") }
                let frames = try NianGaoFrames(Data(contentsOf: url, options: .mappedIfSafe), name: url.lastPathComponent)
                try require(frames.count == count, "incomplete animation index")
                try inspectFrames(source, count: count, poster: poster, pose: pose, frames: frames)
            }
        }
        try checkPlayback()
        return [String(NianGaoCoat.allCases.count), String(poses.count), String(files.count)]
    }

    static func inspectFrames(_ source: CGImageSource, count: Int, poster: Int, pose: NianGaoPose, frames: NianGaoFrames) throws {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        var reference: Pixels?
        for index in 0..<count {
            try autoreleasepool {
                defer { CGImageSourceRemoveCacheAtIndex(source, index) }
                guard let frame = CGImageSourceCreateImageAtIndex(source, index, options),
                      frame.width == 480 && frame.height == 480,
                      let info = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
                      let webP = info[kCGImagePropertyWebPDictionary] as? [CFString: Any],
                      let delay = webP[kCGImagePropertyWebPUnclampedDelayTime] as? Double ??
                                  webP[kCGImagePropertyWebPDelayTime] as? Double
                else { throw Failure("undecodable \(pose) frame \(index)") }
                let single = try frames.source(at: index)
                try require(CGImageSourceGetCount(single) == 1, "avatar replayed preceding frames")
                let rate = pose == .wave ? 24.0 : 30.0
                try require(abs(delay - 1 / rate) < 0.002, "wrong \(pose) timing \(index): \(delay)")
                if index == 0 || index == poster {
                    let pixels = try Pixels(frame)
                    guard let indexed = CGImageSourceCreateImageAtIndex(single, 0, options),
                          try Pixels(indexed).bytes == pixels.bytes else { throw Failure("indexed pose differs") }
                    try require(pixels.hasInk, "empty or opaque avatar \(pose) at \(index)")
                    if let reference {
                        try require(reference.bytes != pixels.bytes, "motionless avatar \(pose)")
                    }
                    reference = pixels
                }
            }
        }
    }

    static func checkInterleavedAvatars(_ look: DesktopAppearance) async throws {
        let url = NianGaoPose.idle.url(look, coat: .milk)
        let clip = NianGaoClip.shared(url)
        let bytes = try Data(contentsOf: url)
        var dependent = bytes
        dependent[44 + 23] &= ~2 // First ANMF is no longer independently composited.
        for invalid in [bytes.dropLast(), dependent] {
            do {
                _ = try NianGaoFrames(invalid, name: "invalid.webp")
                throw Failure("unsafe avatar frame boundary")
            } catch is DesktopAssetError {}
        }
        guard let full = CGImageSourceCreateWithURL(url as CFURL, nil) else { throw Failure("idle resource") }
        var decoded = [Int: CGImage]()
        for index in [0, 116, 1, 117] { decoded[index] = try await clip.image(at: index) }
        for index in decoded.keys.sorted() {
            guard let expected = CGImageSourceCreateImageAtIndex(full, index, nil),
                  let actual = decoded[index], try Pixels(actual).bytes == Pixels(expected).bytes else {
                throw Failure("different avatar on interleaved seek \(index)")
            }
        }
    }

    static func checkDisplaySampling(_ look: DesktopAppearance) async throws {
        try await checkInterleavedAvatars(look)
        // Fixed target times test presentation, not the speed of the machine running this case.
        for pose in [NianGaoPose.idle, .wave] {
            for hz in [60, 120] {
                var player = NianGaoPlayback()
                player.set(pose, animated: true)
                for tick in 0...hz {
                    let seconds = Double(tick) / Double(hz)
                    player.advance(to: seconds, focused: true)
                    let position = Double(player.frameIndex) + player.phase
                    try require(abs(position - seconds * pose.fps) < 0.000001, "sample \(pose) \(hz)Hz @ \(tick)")
                }
            }
        }
        for hz in [60, 120] {
            var player = NianGaoPlayback()
            player.set(.wave, animated: true)
            for tick in 0...(10 * hz) {
                let seconds = Double(tick) / Double(hz)
                player.advance(to: seconds, focused: true)
                guard seconds >= 4 else { continue }
                let expected = ((seconds - 4) * 30).truncatingRemainder(dividingBy: 156)
                let diff = abs(Double(player.frameIndex) + player.phase - expected)
                try require(player.displayedPose == .idle && min(diff, abs(diff - 156)) < 0.000001,
                            "idle clock drift after wave \(hz) Hz at \(tick)")
            }
        }
        try require(NianGaoPose.work.successor(95) == 36 && NianGaoPose.rest.successor(113) == 54,
                    "prefetch replayed an introduction")
        for pose in [NianGaoPose.wave, .done, .stretch, .nod] {
            try require(pose.successor(pose.frameCount - 1) == nil, "blended over the end of \(pose)")
        }

        let url = NianGaoPose.wave.url(look, coat: .milk)
        let decoder = NianGaoClip.shared(url)
        let a = try await decoder.image(at: 10)
        let b = try await decoder.image(at: 11)
        let shared = try await NianGaoClip.shared(url).image(at: 10)
        try require(a === shared, "avatar views decoded the same source twice")
        let portrait = NianGaoPortrait()
        portrait.backdrop = NSColor.black.cgColor
        portrait.place(.wave, index: 10, diameter: 128)
        var pictures = Set<[UInt8]>()
        for tick in 0...5 {
            portrait.present(a, next: b, phase: Double(tick) / 5)
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: nil, width: 128, height: 128, bitsPerComponent: 8,
                                          bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { throw Failure("no portrait render context") }
            context.setFillColor(NSColor.black.cgColor)
            context.fill(portrait.layer.bounds)
            portrait.layer.render(in: context)
            guard let image = context.makeImage() else { throw Failure("missing sampled portrait") }
            pictures.insert(try Pixels(image).bytes)
        }
        try require(pictures.count == 6, "120 Hz wave repeated a rendered position")
        portrait.present(a, next: nil, phase: 0)
        try require(portrait.layer.sublayers?.first?.contents == nil, "poster retained an unrelated frame")
    }

    private final class AvatarWindow: NSWindow {
        override var occlusionState: NSWindow.OcclusionState { .visible }
        override var isKeyWindow: Bool { focused }
        var focused = false {
            didSet {
                let event = focused ? NSWindow.didBecomeKeyNotification : NSWindow.didResignKeyNotification
                NotificationCenter.default.post(name: event, object: self)
            }
        }
    }

    static func checkAvatarResume(_ look: DesktopAppearance) async throws {
        let rect = NSRect(x: 0, y: 0, width: 128, height: 128)
        let window = AvatarWindow(contentRect: rect, styleMask: .borderless, backing: .buffered, defer: false)
        let face = CatboyView(look)
        face.pose = .wave
        face.coat = .milk
        window.contentView = face
        defer { window.contentView = nil }
        window.focused = true
        guard look.animatesControls else {
            try require(!face.isPlaying, "system reduced motion started a clock")
            return
        }
        guard let base = face.layer?.sublayers?.first, let overlay = base.sublayers?.first else {
            throw Failure("missing avatar layers")
        }
        for _ in 0..<120 where overlay.opacity <= 0 || overlay.opacity >= 1 {
            try await Task.sleep(for: .milliseconds(10))
        }
        let weight = overlay.opacity
        guard weight > 0, weight < 1, let a = base.contents, let b = overlay.contents else {
            throw Failure("no intermediate image to pause")
        }
        window.focused = false
        try require(!window.isVisible && !face.isPlaying, "inactive avatar continued playing")
        window.focused = true
        try require(face.isPlaying && face.canAdvance, "resume discarded the displayed pair")
        try require(base.contents as AnyObject? === a as AnyObject && overlay.contents as AnyObject? === b as AnyObject
                    && overlay.opacity == weight, "resume rewound the visible sample")

        window.focused = false
        face.coat = .cocoa
        face.pose = .work
        window.focused = true
        try require(!face.canAdvance, "reused stale frames after coat and pose changed")
        face.animated = false
        for _ in 0..<120 where !face.canAdvance { try await Task.sleep(for: .milliseconds(10)) }
        let poster = try await NianGaoClip.shared(NianGaoPose.work.url(look, coat: .cocoa)).image(at: NianGaoPose.work.poster)
        guard let image = base.contents, CFGetTypeID(image as CFTypeRef) == CGImage.typeID,
              try Pixels(image as! CGImage).bytes == Pixels(poster).bytes,
              !face.isPlaying, overlay.contents == nil else { throw Failure("resumed over the new poster") }
        window.contentView = nil
        try require(!face.canAdvance, "detached avatar kept a playback strip")
    }

    static func checkPlayback() throws {
        var player = NianGaoPlayback()
        player.set(.wave, animated: true)
        player.advance(to: 0, focused: true)
        let first = player.frameIndex
        player.advance(to: 0.1, focused: true)
        let second = player.frameIndex
        try require(second > first, "wave did not advance")
        player.advance(to: 3, focused: false)
        player.advance(to: 100, focused: true)
        try require(player.frameIndex == second, "avatar jumped after a focus change")
        player.advance(to: 100.1, focused: true)
        try require(player.frameIndex > second, "avatar never resumed")
        for i in 2...135 { player.advance(to: 100 + Double(i) / 30, focused: true) }
        try require(player.displayedPose == .idle, "wave did not release the avatar")
        player.set(.listen, animated: true)
        player.hover()
        try require(player.displayedPose == .nod, "listening avatar did not acknowledge hover")
        for i in 0...90 { player.advance(to: 110 + Double(i) / 30, focused: true) }
        try require(player.displayedPose == .listen, "hover lost the listening state")
        for pose in [NianGaoPose.work, .think, .make, .done] {
            player.set(pose, animated: true)
            player.hover()
            try require(player.displayedPose == pose, "hover interrupted \(pose)")
        }
        for (pose, loop) in [(NianGaoPose.work, 36..<96), (.rest, 54..<114)] {
            var looping = NianGaoPlayback()
            looping.set(pose, animated: true)
            var wrapped = false
            for step in 0...180 {
                let previous = looping.frameIndex
                looping.advance(to: Double(step) / 30, focused: true)
                if step >= loop.upperBound + 1 {
                    try require(looping.displayedPose == pose && loop.contains(looping.frameIndex), "loop escaped \(pose)")
                }
                if looping.frameIndex < previous { wrapped = true }
            }
            try require(wrapped, "frozen loop \(pose)")
        }
    }
}
