import Foundation
import ImageIO

enum NianGaoCoat: String, CaseIterable, Codable {
    case milk, blue, cocoa

    var title: String {
        switch self {
        case .milk: "奶白"
        case .blue: "蓝灰"
        case .cocoa: "可可"
        }
    }
}

enum NianGaoPose: String, CaseIterable {
    case idle, wave, listen, think, work, make, done, rest, nod, stretch

    var fps: Double { self == .wave ? 24 : 30 }
    var poster: Int { clip.still }
    var frameCount: Int { clip.count }

    // Pose-specific framing keeps both the ears and the gesture in the circle.
    private var clip: (count: Int, still: Int, zoom: CGFloat, welcome: CGFloat) {
        switch self {
        case .idle:    (156, 34, 1.46, 1.405)
        case .wave:    (96,  30, 1.31, 1.34)
        case .listen:  (96,  40, 1.36, 1.36)
        case .think:   (90,  42, 1.34, 1.34)
        case .work:    (126, 51, 1.07, 1.07)
        case .make:    (120, 51, 1.15, 1.15)
        case .done:    (65,  26, 1.07, 1.07)
        case .rest:    (165, 61, 1.25, 1.32)
        case .nod:     (66,  11, 1.35, 1.35)
        case .stretch: (100, 45, 1.09, 1.18)
        }
    }

    // Some clips have an introduction, some play once. Never blend the
    // last frame of a one-shot with a different gesture or its first frame.
    var cycle: Range<Int>? {
        switch self {
        case .work: 36..<96
        case .rest: 54..<114
        case .wave, .done, .stretch, .nod: nil
        default: 0..<frameCount
        }
    }

    func successor(_ index: Int) -> Int? {
        let range = cycle
        return index + 1 < (range?.upperBound ?? frameCount) ? index + 1 : range?.lowerBound
    }

    func crop(at index: Int, phase: CGFloat = 0, diameter: CGFloat) -> CGRect {
        let welcome = min(1, max(0, (diameter - 56) / 72))
        let z = clip.zoom + (clip.welcome - clip.zoom) * welcome
        let curl = self == .rest ? min(1, (CGFloat(index) + phase) / 29) : 0
        let y = 0.021 - 0.025 * (z - 1) - curl * curl * (3 - 2 * curl) * 0.219
        return CGRect(x: (0.5 - 0.48 * z) * diameter, y: y * diameter,
                      width: z * diameter, height: z * diameter)
    }

    func filename(_ coat: NianGaoCoat) -> String {
        (coat == .milk ? "" : coat.rawValue + "-") + rawValue + ".webp"
    }

    @MainActor func url(_ look: DesktopAppearance, coat: NianGaoCoat) -> URL {
        look.niangao.directory.appendingPathComponent(filename(coat))
    }
}

struct NianGaoPlayback {
    private(set) var displayedPose: NianGaoPose = .idle
    private var requested: NianGaoPose = .idle
    private var previous: TimeInterval?
    private var time = 0.0
    private(set) var animated = true
    var frameIndex: Int { Int(time) }
    var phase: Double { time - Double(frameIndex) }

    mutating func set(_ pose: NianGaoPose, animated: Bool) {
        self.animated = animated
        requested = pose
        begin(pose)
    }

    var returnPose: NianGaoPose {
        displayedPose == .nod && requested == .listen ? .listen : .idle
    }

    mutating func hover() {
        guard animated else { return }
        switch displayedPose {
        case .rest: begin(.stretch)
        case .idle: begin(.wave)
        case .listen: begin(.nod)
        default: break
        }
    }

    private mutating func begin(_ pose: NianGaoPose) {
        displayedPose = pose
        previous = nil
        time = animated ? 0 : Double(pose.poster)
    }

    mutating func advance(to now: TimeInterval, focused: Bool) {
        guard animated, focused else {
            previous = nil
            return
        }
        time += max(0, now - (previous ?? now)) * displayedPose.fps
        previous = now
        // A target timestamp may land a few nanoseconds before a frame boundary.
        if abs(time - time.rounded()) < 1e-7 { time = time.rounded() }
        let cycle = displayedPose.cycle
        let end = Double(cycle?.upperBound ?? displayedPose.frameCount)
        guard time >= end else { return }
        if let cycle {
            time = Double(cycle.lowerBound) + (time - end).truncatingRemainder(dividingBy: Double(cycle.count))
        } else {
            // One-shots return to a looping pose. Carry the remainder in
            // seconds across the 24 → 30 fps boundary without a blank tick.
            let remainder = (time - end) / displayedPose.fps
            displayedPose = returnPose
            time = (remainder * displayedPose.fps).truncatingRemainder(dividingBy: Double(displayedPose.frameCount))
        }
    }
}

// All shipped clips consist of independent, full-canvas WebP frames.
// Give ImageIO only the requested frame. Seeking backwards on a shared
// animated source otherwise replays the whole prefix when two avatars
// (e.g. the rail and the greeting) reach the same gesture at different times.
struct NianGaoFrames {
    private static let header = 44 // RIFF/WEBP, VP8X, ANIM
    private let bytes: Data
    private let frames: [Range<Int>]
    private let error: DesktopAssetError
    var count: Int { frames.count }

    init(_ bytes: Data, name: String) throws {
        let error = DesktopAssetError(name)
        func length(_ at: Int) -> Int {
            bytes.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: at, as: UInt32.self))) }
        }
        guard bytes.startIndex == 0, bytes.count >= Self.header,
              bytes.starts(with: "RIFF".utf8), length(4) == bytes.count - 8,
              bytes[8..<16].elementsEqual("WEBPVP8X".utf8), length(16) == 10,
              bytes[30..<34].elementsEqual("ANIM".utf8), length(34) == 6 else { throw error }
        var ranges = [Range<Int>]()
        var start = Self.header
        while start < bytes.count {
            guard bytes.count - start >= 24, bytes[start..<(start + 4)].elementsEqual("ANMF".utf8),
                  bytes[(start + 8)..<(start + 14)].allSatisfy({ $0 == 0 }),
                  bytes[(start + 14)..<(start + 20)] == bytes[24..<30],
                  bytes[start + 23] & 2 != 0 else { throw error } // No blending with previous frame.
            let size = length(start + 4)
            let end = start + 8 + size + size % 2
            guard size > 16, end <= bytes.count else { throw error }
            ranges.append(start..<end)
            start = end
        }
        guard !ranges.isEmpty else { throw error }
        self.bytes = bytes
        self.frames = ranges
        self.error = error
    }

    func source(at index: Int) throws -> CGImageSource {
        guard frames.indices.contains(index) else { throw error }
        let range = frames[index]
        var file = Data(capacity: Self.header + range.count)
        file.append(bytes.prefix(Self.header))
        file.append(bytes[range])
        var size = UInt32(file.count - 8).littleEndian
        withUnsafeBytes(of: &size) { file.replaceSubrange(4..<8, with: $0) }
        guard let source = CGImageSourceCreateWithData(file as CFData, nil) else { throw error }
        return source
    }
}

// Visible views share one decoder for each clip. Releasing the last active
// view also releases the source and its short strip of decoded frames.
actor NianGaoClip {
    static let bufferSize = 4
    @MainActor private static let live = NSMapTable<NSURL, NianGaoClip>.strongToWeakObjects()

    @MainActor static func shared(_ url: URL) -> NianGaoClip {
        if let clip = live.object(forKey: url as NSURL) { return clip }
        let clip = NianGaoClip(url)
        live.setObject(clip, forKey: url as NSURL)
        return clip
    }

    let url: URL
    private var strip: NianGaoFrames?
    private var recent: [(index: Int, image: CGImage)] = []

    private init(_ url: URL) { self.url = url }

    func image(at index: Int) throws -> CGImage {
        try Task.checkCancellation()
        if let hit = recent.first(where: { $0.index == index }) { return hit.image }
        if strip == nil {
            let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
            strip = try NianGaoFrames(bytes, name: url.lastPathComponent)
        }
        // ImageIO's immediate-cache path can swap red and blue in animated
        // WebP. Materialize the normal frame in sRGB here, off the UI thread.
        guard let source = try strip?.source(at: index), let raw = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw DesktopAssetError(url.lastPathComponent)
        }
        let format = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let bitmap = CGContext(data: nil, width: raw.width, height: raw.height, bitsPerComponent: 8,
                                     bytesPerRow: 0, space: space, bitmapInfo: format)
        else { throw DesktopAssetError(url.lastPathComponent) }
        bitmap.draw(raw, in: CGRect(x: 0, y: 0, width: raw.width, height: raw.height))
        guard let image = bitmap.makeImage() else { throw DesktopAssetError(url.lastPathComponent) }
        if recent.count >= Self.bufferSize { recent.removeFirst() }
        recent.append((index, image))
        return image
    }
}
