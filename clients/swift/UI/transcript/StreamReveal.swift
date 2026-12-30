import AppKit

/// Animate ink after layout so renderer cadence cannot slow delivery.
@MainActor
struct StreamReveal {
    private struct Band {
        let range: NSRange
        var start: TimeInterval
    }
    private var bands: [Band] = []
    private var lastDraw: TimeInterval = 0
    var isActive: Bool { !bands.isEmpty }

    mutating func update(_ next: String, replacing previous: String, at location: Int, time: TimeInterval) {
        var retained = 0
        for (old, new) in zip(previous, next) {
            guard old == new else { break }
            retained += new.utf16.count
        }
        let end = location + retained
        bands.removeAll { NSMaxRange($0.range) > end || $0.range.location < location }
        let suffix = (next as NSString).substring(from: retained)
        let count = suffix.count
        guard count > 0 else { return }
        // Spread a burst over up to 16 display frames at 120 Hz. Only compress
        // future starts, so new arrivals never dim or overtake earlier glyphs.
        let size = (count + 15) / 16
        let incoming = (count + size - 1) / size
        let pending = bands.firstIndex { $0.start > time } ?? bands.count
        let interval = min(0.016, 0.135 / Double(bands.count - pending + incoming))
        var start = pending == 0 ? time : max(time, bands[pending - 1].start + interval)
        for i in pending..<bands.count {
            bands[i].start = min(bands[i].start, start)
            start = bands[i].start + interval
        }
        var cursor = suffix.startIndex
        var offset = end
        while cursor < suffix.endIndex {
            let next = suffix.index(cursor, offsetBy: size, limitedBy: suffix.endIndex) ?? suffix.endIndex
            let length = suffix[cursor..<next].utf16.count
            bands.append(Band(range: NSRange(location: offset, length: length), start: start))
            cursor = next
            offset += length
            start += interval
        }
    }

    mutating func reset() {
        bands.removeAll()
        lastDraw = 0
    }

    mutating func draw(at now: TimeInterval, storage: NSTextStorage, layout: NSLayoutManager) {
        // A display link's target timestamp can lead the next layout pass.
        let time = max(now, lastDraw)
        lastDraw = time
        bands.removeAll { band in
            let elapsed = time - band.start
            if elapsed >= 0.09 {
                layout.removeTemporaryAttribute(.foregroundColor, forCharacterRange: band.range)
                return true
            }
            let alpha = elapsed < 0 ? 0.1 * exp(elapsed / 0.025) : 1 - 0.9 * pow(1 - elapsed / 0.09, 2)
            storage.enumerateAttribute(.foregroundColor, in: band.range) { value, range, _ in
                guard let ink = value as? NSColor else { return }
                layout.addTemporaryAttribute(.foregroundColor, value: ink.withAlphaComponent(ink.alphaComponent * alpha),
                                             forCharacterRange: range)
            }
            return false
        }
    }
}
