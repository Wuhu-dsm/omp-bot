import AppKit

/// Animate ink after layout so renderer cadence cannot slow delivery.
@MainActor
struct StreamReveal {
    private struct Band {
        let range: NSRange
        let start: TimeInterval
        let delay: TimeInterval
    }
    private var bands: [Band] = []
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
        let size = max(1, (count + 7) / 8)
        var cursor = suffix.startIndex
        var offset = end
        var step = 0
        while cursor < suffix.endIndex {
            let next = suffix.index(cursor, offsetBy: size, limitedBy: suffix.endIndex) ?? suffix.endIndex
            let length = suffix[cursor..<next].utf16.count
            bands.append(Band(range: NSRange(location: offset, length: length),
                              start: time, delay: Double(step) * 0.009))
            cursor = next
            offset += length
            step += 1
        }
    }

    mutating func reset() { bands.removeAll() }

    mutating func draw(at time: TimeInterval, storage: NSTextStorage, layout: NSLayoutManager) {
        bands.removeAll { band in
            let elapsed = time - band.start - band.delay
            if elapsed >= 0.09 {
                layout.removeTemporaryAttribute(.foregroundColor, forCharacterRange: band.range)
                return true
            }
            let progress = max(0, elapsed / 0.09)
            let alpha = elapsed < 0 ? 0.045 : 1 - 0.9 * pow(1 - progress, 2)
            storage.enumerateAttribute(.foregroundColor, in: band.range) { value, range, _ in
                guard let ink = value as? NSColor else { return }
                layout.addTemporaryAttribute(.foregroundColor, value: ink.withAlphaComponent(ink.alphaComponent * alpha),
                                             forCharacterRange: range)
            }
            return false
        }
    }
}
