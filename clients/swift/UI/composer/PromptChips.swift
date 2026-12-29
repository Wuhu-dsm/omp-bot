import SwiftUI
import OmpClient

@MainActor
enum PromptChips {
    static let attribute = NSAttributedString.Key("catboy.promptChip")

    static func command(in text: String) -> NSRange? {
        guard let range = text.range(of: #"^\s*/btw(?=\s|$)"#, options: .regularExpression),
              let slash = text[range].firstIndex(of: "/") else { return nil }
        return NSRange(slash..<range.upperBound, in: text)
    }

    static func expanded(_ range: NSRange, over chips: [NSRange]) -> NSRange {
        chips.reduce(range) { result, chip in
            let inside = result.location > chip.location && result.location < NSMaxRange(chip)
            return inside || NSIntersectionRange(result, chip).length > 0 ? NSUnionRange(result, chip) : result
        }
    }

    static func ranges(_ text: NSAttributedString) -> [NSRange] {
        var result = [NSRange]()
        text.enumerateAttribute(attribute, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if value != nil { result.append(range) }
        }
        return result
    }

    static func presentation(_ value: PromptComposition) -> NSMutableAttributedString {
        let visible = NSMutableAttributedString(string: value.text)
        for (index, chip) in value.chips.enumerated().reversed() where chip.offset >= 0 && chip.offset <= visible.length &&
            chip.length >= 0 && chip.length <= visible.length - chip.offset {
            visible.replaceCharacters(in: chip.range, with: NSAttributedString(string: chip.label, attributes: [attribute: index]))
        }
        return visible
    }
}

/// TextKit keeps the original UTF-16 ranges for undo, selection, copy and delivery.
/// Only the first glyph takes up space. The other glyphs are hidden inside the same badge.
@MainActor
final class InlineBadges: NSObject, @MainActor NSLayoutManagerDelegate {
    private final class Host: NSHostingView<GlassBadge> {
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    private struct Item {
        let range: NSRange
        let host: Host
        let width: CGFloat
    }
    private var items = [Item]()

    private static func badge(_ token: String, theme: DesktopAppearance) -> GlassBadge {
        let side = token == DesktopCommand.aside.rawValue
        let title = side ? token : String(token.dropFirst().dropLast()).replacingOccurrences(of: "#", with: "")
        let icon = side ? "bubble.left.and.bubble.right" : token.hasPrefix("〔图片") ? "photo"
            : token.hasPrefix("〔文档") ? "doc.text" : "doc.on.clipboard"
        return GlassBadge(title: title, symbol: icon, palette: theme.palette, inline: true, glass: theme.usesGlass)
    }

    // Measure the visible pill in place of its backing string, even when it is the only item on a line.
    static func width(of span: NSAttributedString, font: NSFont, theme: DesktopAppearance) -> CGFloat {
        let text = span.string as NSString
        var longest: CGFloat = 0, line: CGFloat = 0
        span.enumerateAttribute(PromptChips.attribute, in: NSRange(location: 0, length: span.length)) { tag, range, _ in
            let part = text.substring(with: range)
            if tag != nil {
                let host = Host(rootView: badge(part, theme: theme))
                line += ceil(host.intrinsicContentSize.width) + 4
            } else {
                for (index, piece) in part.components(separatedBy: .newlines).enumerated() {
                    if index != 0 { longest = max(longest, line); line = 0 }
                    line += (piece as NSString).size(withAttributes: [.font: font]).width
                }
            }
        }
        return max(longest, line)
    }

    func update(in input: NSTextView, ranges: [NSRange], theme: DesktopAppearance, layout: NSLayoutManager) {
        guard !ranges.isEmpty || !items.isEmpty else { return }
        let source = input.string as NSString
        let previous = items
        let palette = theme.palette
        items = ranges.enumerated().map { index, range in
            let token = source.substring(with: range)
            let badge = Self.badge(token, theme: theme)
            let host: Host
            if previous.indices.contains(index) {
                let old = previous[index]
                host = old.host
                let existing = host.rootView
                if existing.title == badge.title, existing.symbol == badge.symbol, existing.glass == badge.glass,
                   existing.palette.ink == palette.ink, existing.palette.border == palette.border,
                   existing.palette.accent == palette.accent, existing.palette.control == palette.control {
                    return Item(range: range, host: host, width: old.width)
                }
                host.rootView = badge
            } else {
                host = Host(rootView: badge)
                host.sizingOptions = [.intrinsicContentSize]
                input.addSubview(host)
            }
            host.appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
            let width = ceil(host.intrinsicContentSize.width) + 4
            return Item(range: range, host: host, width: width)
        }
        previous.dropFirst(items.count).forEach { $0.host.removeFromSuperview() }
        if previous.map(\.range) != ranges || previous.map(\.width) != items.map(\.width) {
            let ranges = (previous + items).map(\.range)
            let changed = ranges.dropFirst().reduce(ranges[0], NSUnionRange)
            let valid = NSIntersectionRange(changed, NSRange(location: 0, length: source.length))
            if valid.length > 0 {
                layout.invalidateGlyphs(forCharacterRange: valid, changeInLength: 0, actualCharacterRange: nil)
                // TextKit also caches the insertion rect measured before this glyph adopted the badge width.
                layout.invalidateLayout(forCharacterRange: valid, actualCharacterRange: nil)
            }
        }
    }

    func position(in input: NSTextView, layout: NSLayoutManager, container: NSTextContainer, clipped: Bool = false) {
        let origin = input.textContainerOrigin
        for item in items {
            let first = layout.glyphIndexForCharacter(at: item.range.location)
            let box = layout.boundingRect(forGlyphRange: NSRange(location: first, length: 1), in: container)
            item.host.place(origin.x + box.minX + 2, origin.y + box.midY - 10, item.width - 4, 20)
            item.host.isHidden = clipped && (box.width < item.width - 1 || item.host.frame.maxX > input.bounds.maxX ||
                item.host.frame.maxY > input.bounds.maxY)
            item.host.alphaValue = 1
            item.host.setAccessibilityHidden(true)
        }
    }

    func animate(_ range: NSRange, in view: NSTextView, dy: CGFloat, alpha: CGFloat) {
        guard let layout = view.layoutManager, let container = view.textContainer else { return }
        for item in items where NSLocationInRange(item.range.location, range) {
            let glyph = layout.glyphIndexForCharacter(at: item.range.location)
            let box = layout.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: container)
            item.host.setFrameOrigin(NSPoint(x: item.host.frame.minX, y: view.textContainerOrigin.y + box.midY - 10 + dy))
            item.host.alphaValue = alpha
        }
    }

    func layoutManager(_ manager: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
                       properties props: UnsafePointer<NSLayoutManager.GlyphProperty>,
                       characterIndexes indexes: UnsafePointer<Int>, font: NSFont, forGlyphRange range: NSRange) -> Int {
        guard !items.isEmpty, range.length > 0 else { return 0 }
        var properties = Array(UnsafeBufferPointer(start: props, count: range.length))
        for item in items {
            for offset in properties.indices where NSLocationInRange(indexes[offset], item.range) {
                properties[offset] = indexes[offset] == item.range.location ? .controlCharacter : .null
            }
        }
        manager.setGlyphs(glyphs, properties: properties, characterIndexes: indexes, font: font, forGlyphRange: range)
        return range.length
    }

    func layoutManager(_ manager: NSLayoutManager, shouldUse action: NSLayoutManager.ControlCharacterAction,
                       forControlCharacterAt index: Int) -> NSLayoutManager.ControlCharacterAction {
        items.contains { $0.range.location == index } ? .whitespace : action
    }

    func layoutManager(_ manager: NSLayoutManager, boundingBoxForControlGlyphAt glyphIndex: Int,
                       for container: NSTextContainer, proposedLineFragment rect: NSRect,
                       glyphPosition point: NSPoint, characterIndex index: Int) -> NSRect {
        NSRect(x: point.x, y: point.y, width: items.first { $0.range.location == index }?.width ?? 0, height: 20)
    }
}
