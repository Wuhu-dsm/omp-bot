import SwiftUI
import OmpClient

extension PromptComposition {
    @MainActor var visibleTitle: String {
        guard !chips.isEmpty else { return text }
        return PromptChips.SearchProjection(PromptChips.presentation(self)).text.string
    }

    // Input history recalls text and references only. Only the queue can reuse already accepted image slots.
    @MainActor func draft(keepingImages: Bool = false) -> (text: String, items: [DraftAttachment]) {
        let retained = keepingImages ? chips : chips.filter { $0.imageIndex == nil }
        let display = PromptChips.presentation(.init(text: text, chips: retained))
        let source = text as NSString
        var items = PromptChips.ranges(display).compactMap { range -> DraftAttachment? in
            guard let index = display.attribute(PromptChips.attribute, at: range.location, effectiveRange: nil) as? Int,
                  retained.indices.contains(index), let number = retained[index].attachmentNumber else { return nil }
            let chip = retained[index]
            let body = chip.imageIndex == nil ? source.substring(with: chip.range) : nil
            var saved = DraftAttachment(id: number, name: chip.imageIndex == nil ? "文本" : "图片", text: body,
                                        token: (display.string as NSString).substring(with: range),
                                        location: range.location, queuedImage: chip.imageIndex, imageKey: chip.imageKey, reference: chip.reference)
            saved.countPriorCopies(in: display.string)
            return saved
        }
        var shift = 0
        for chip in retained {
            if chip.verbatim == true, let number = chip.attachmentNumber, NSMaxRange(chip.range) <= source.length {
                let prefix = source.substring(with: chip.range)
                var item = DraftAttachment(id: number, name: "", text: prefix, token: prefix,
                                           location: chip.offset + shift, verbatim: true)
                guard item.marker(in: display.string) != nil else { continue }
                item.countPriorCopies(in: display.string)
                items.append(item)
            } else if chip.reference == nil { shift += chip.label.utf16.count - chip.length }
        }
        return (display.string, items)
    }
}

@MainActor
extension PromptReference {
    static func selected(kind: String, title: String, value: String) -> PromptReference? {
        guard let index = ReferenceTabs.keys.firstIndex(of: kind), !value.isEmpty, !ProtectedPaste.matches(value),
              value.rangeOfCharacter(from: .newlines) == nil else { return nil }
        if kind == "s" {
            guard ProtectedPaste.safeName(title), title.utf16.count <= 64 else { return nil }
            return Self(kind: kind, title: title)
        }
        var name = kind == "file" ? (title as NSString).lastPathComponent : title
        if name.isEmpty || ProtectedPaste.matches(name) || name.hasPrefix("/") || name.rangeOfCharacter(from: .controlCharacters) != nil {
            name = ReferenceTabs.labels[index]
        }
        guard name.utf16.count <= 64 else { return nil }
        return Self(kind: kind, title: name)
    }

    var caption: String { ReferenceTabs.labels[ReferenceTabs.keys.firstIndex(of: kind) ?? 0] }
    var symbol: String { ReferenceTabs.icons[ReferenceTabs.keys.firstIndex(of: kind) ?? 0] }
    var safeTitle: String {
        if ProtectedPaste.matches(title) || (kind == "s" && !ProtectedPaste.safeName(title)) { return caption }
        return title
    }
}

@MainActor
enum PromptChips {
    static let attribute = NSAttributedString.Key("catboy.promptChip")
    static let reference = NSAttributedString.Key("catboy.reference")

    // The separator belongs to the selected command. Typing or pasting the same text does not select it.
    static let confirmed = NSAttributedString.Key("catboy.selectedCommand")
    static let sidePrefix = DesktopCommand.aside.rawValue + " "
    static let sideRange = NSRange(location: 0, length: sidePrefix.utf16.count)

    static func setCommand(_ selected: Bool, in input: NSTextView) {
        guard let storage = input.textStorage else { return }
        if selected && input.string.hasPrefix(sidePrefix) {
            storage.addAttribute(confirmed, value: true, range: sideRange)
        } else if storage.length != 0 {
            storage.removeAttribute(confirmed, range: NSRange(location: 0, length: storage.length))
        }
    }

    static func command(in input: NSTextView) -> NSRange? {
        guard input.string.hasPrefix(sidePrefix),
              input.textStorage?.attribute(confirmed, at: 0, effectiveRange: nil) != nil else { return nil }
        return sideRange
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

    /// Search what the badge displays. TextKit, copy and delivery still use the underlying token.
    @MainActor
    struct SearchProjection {
        let text: NSAttributedString
        private var tags = [(shown: NSRange, source: NSRange)]()

        init(_ source: NSAttributedString) {
            let ranges = PromptChips.ranges(source)
            guard !ranges.isEmpty else { text = source; return }
            let visible = NSMutableAttributedString(attributedString: source)
            for raw in ranges {
                let ref = source.attribute(PromptChips.reference, at: raw.location, effectiveRange: nil) as? PromptReference
                let token = (source.string as NSString).substring(with: raw)
                // A completion's trailing space is part of its atomic edit range.
                // Keep it between words when flattening badges for titles and search.
                let title = ref.map { $0.safeTitle + (token.hasSuffix(" ") ? " " : "") } ?? PromptChips.title(token)
                let at = raw.location + visible.length - source.length
                visible.replaceCharacters(in: NSRange(location: at, length: raw.length), with: title)
                tags.append((NSRange(location: at, length: title.utf16.count), raw))
            }
            text = visible
        }

        func original(_ match: NSRange) -> NSRange {
            var lower = match.location, upper = NSMaxRange(match)
            for (shown, source) in tags where shown.location < NSMaxRange(match) {
                let delta = source.length - shown.length
                if NSMaxRange(shown) <= match.location { lower += delta }
                else if shown.location <= match.location { lower = source.location }
                if NSMaxRange(shown) <= NSMaxRange(match) { upper += delta }
                else { upper = NSMaxRange(source) }
            }
            return NSRange(location: lower, length: upper - lower)
        }
    }

    static func title(_ token: String) -> String {
        String(token.dropFirst().dropLast()).replacingOccurrences(of: "#", with: "")
    }

    static func presentation(_ value: PromptComposition) -> NSMutableAttributedString {
        let visible = NSMutableAttributedString(string: value.text)
        for (index, chip) in value.chips.enumerated().reversed() where chip.verbatim != true && chip.offset >= 0 && chip.offset <= visible.length &&
            chip.length >= 0 && chip.length <= visible.length - chip.offset {
            if let ref = chip.reference {
                visible.addAttributes([attribute: index, reference: ref], range: chip.range)
            } else {
                visible.replaceCharacters(in: chip.range, with: NSAttributedString(string: chip.label, attributes: [attribute: index]))
            }
        }
        return visible
    }
}

/// TextKit keeps the original UTF-16 ranges for undo, selection, copy and delivery.
/// Only the first glyph takes up space. The other glyphs are hidden inside the same badge.
@MainActor
final class InlineBadges: NSObject, @MainActor NSLayoutManagerDelegate {
    private final class Host: NSHostingView<DesktopBadge> {
        var activate: (() -> Void)?
        var restingY: CGFloat = 0
        override func hitTest(_ point: NSPoint) -> NSView? {
            guard activate != nil, !isHidden, frame.insetBy(dx: 2, dy: 1).contains(point) else { return nil }
            return self
        }
        override func resetCursorRects() {
            if activate != nil { addCursorRect(bounds.insetBy(dx: 2, dy: 1), cursor: .pointingHand) }
        }
        override func mouseDown(with event: NSEvent) { _ = accessibilityPerformPress() }
        override func accessibilityPerformPress() -> Bool {
            guard let activate, superview != nil, !isHiddenOrHasHiddenAncestor else { return false }
            activate()
            return true
        }
    }

    private static func measuredWidth(_ host: NSView) -> CGFloat {
        min(220, ceil(host.intrinsicContentSize.width)) + 4
    }

    private struct Item {
        let range: NSRange
        let host: Host
        let width: CGFloat
    }
    private var items = [Item]()

    var referenceAt: ((NSRange) -> PromptReference?)?
    var open: ((NSRange) -> Void)?
    var present: (AttachmentPreview, NSWindow) -> Void = { $0.show(in: $1) }

    private static func badge(_ token: String, reference: PromptReference?, theme: DesktopAppearance) -> DesktopBadge {
        if let reference {
            return DesktopBadge(title: reference.safeTitle, symbol: reference.symbol,
                              palette: theme.palette, style: .inline)
        }
        let side = token == PromptChips.sidePrefix
        let title = side ? DesktopCommand.aside.rawValue : PromptChips.title(token)
        let icon = side ? "bubble.left.and.bubble.right" : token.hasPrefix("〔图片") ? "photo"
            : token.hasPrefix("〔文档") ? "doc.text" : "doc.on.clipboard"
        return DesktopBadge(title: title, symbol: icon, palette: theme.palette, style: .inline)
    }

    // Measure the visible pill in place of its backing string, even when it is the only item on a line.
    static func width(of span: NSAttributedString, font: NSFont, theme: DesktopAppearance, displayScale: CGFloat) -> CGFloat {
        let text = span.string as NSString
        var longest: CGFloat = 0, line: CGFloat = 0
        span.enumerateAttribute(PromptChips.attribute, in: NSRange(location: 0, length: span.length)) { tag, range, _ in
            let part = text.substring(with: range)
            if tag != nil {
                let ref = span.attribute(PromptChips.reference, at: range.location, effectiveRange: nil) as? PromptReference
                // A detached hosting view defaults to 1×. Match the eventual window before rounding each pill.
                let pill = badge(part, reference: ref, theme: theme).environment(\.displayScale, displayScale)
                line += measuredWidth(NSHostingView(rootView: pill))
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
        // TextKit otherwise inserts punctuation spacing inside hidden CJK tokens.
        // It can move the caret or wrap a pair of badges that fits exactly.
        if let storage = input.textStorage {
            for range in ranges where storage.attribute(.kern, at: range.location, effectiveRange: nil) == nil {
                storage.addAttribute(.kern, value: 0, range: range)
            }
        }
        let source = input.string as NSString
        let previous = items
        let palette = theme.palette
        items = ranges.enumerated().map { index, range in
            let token = source.substring(with: range)
            let ref = referenceAt?(range) ??
                input.textStorage?.attribute(PromptChips.reference, at: range.location, effectiveRange: nil) as? PromptReference
            let badge = Self.badge(token, reference: ref, theme: theme)
            let host: Host
            if previous.indices.contains(index) {
                let old = previous[index]
                host = old.host
                host.toolTip = ref?.kind == "git" || ref?.kind == "file" ? token.trimmingCharacters(in: .whitespacesAndNewlines) : nil
                let existing = host.rootView
                if existing.title == badge.title, existing.symbol == badge.symbol, existing.palette.highContrast == palette.highContrast,
                   existing.palette.ink == palette.ink, existing.palette.border == palette.border,
                   existing.palette.accent == palette.accent, existing.palette.action == palette.action {
                    return Item(range: range, host: host, width: old.width)
                }
                host.rootView = badge
            } else {
                host = Host(rootView: badge)
                host.toolTip = ref?.kind == "git" || ref?.kind == "file" ? token.trimmingCharacters(in: .whitespacesAndNewlines) : nil
                host.sizingOptions = [.intrinsicContentSize]
                input.addSubview(host)
            }
            host.appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
            let interactive = open != nil && !token.hasPrefix("/")
            host.activate = nil
            if interactive {
                host.activate = { [weak self, weak host] in
                    guard let self, let active = items.first(where: { $0.host === host }) else { return }
                    open?(active.range)
                }
                host.setAccessibilityRole(.button)
                host.setAccessibilityLabel(badge.title)
            }
            host.setAccessibilityElement(interactive)
            host.setAccessibilityHidden(!interactive)
            let width = Self.measuredWidth(host)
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
            // A line fragment can include leading and paragraph spacing. Anchor the SwiftUI
            // title to the TextKit baseline, rounding both metrics to the same whole-point grid.
            let line = layout.lineFragmentRect(forGlyphAt: first, effectiveRange: nil)
            item.host.layoutSubtreeIfNeeded()
            let baseline = origin.y + line.minY + layout.location(forGlyphAt: first).y
            let top = baseline - item.host.firstBaselineOffsetFromTop - 0.5
            item.host.restingY = top
            item.host.place(origin.x + box.minX + 2, top, item.width - 4, DesktopBadge.inlineHeight)
            item.host.setFrameOrigin(NSPoint(x: item.host.frame.minX, y: top))
            item.host.isHidden = clipped && (box.width < item.width - 1 || item.host.frame.maxX > input.bounds.maxX ||
                item.host.frame.maxY > input.bounds.maxY)
            item.host.alphaValue = 1
        }
    }

    func animate(_ range: NSRange, dy: CGFloat, alpha: CGFloat) {
        for item in items where NSLocationInRange(item.range.location, range) {
            item.host.setFrameOrigin(NSPoint(x: item.host.frame.minX, y: item.host.restingY + dy))
            item.host.alphaValue = alpha
        }
    }

    static let bubbleBaseline = NSAttributedString.Key("catboy.bubbleBaseline")
    var editorBaseline: CGFloat?

    // Move the TextKit baseline itself so selection, badge placement and the send animation agree.
    func layoutManager(_ manager: NSLayoutManager, shouldSetLineFragmentRect line: UnsafeMutablePointer<NSRect>,
                       lineFragmentUsedRect used: UnsafeMutablePointer<NSRect>, baselineOffset: UnsafeMutablePointer<CGFloat>,
                       in container: NSTextContainer, forGlyphRange range: NSRange) -> Bool {
        guard range.length > 0, let storage = manager.textStorage else { return false }
        let start = manager.characterIndexForGlyph(at: range.location)
        guard start < storage.length,
              let baseline = editorBaseline ?? (storage.attribute(Self.bubbleBaseline, at: start, effectiveRange: nil) as? CGFloat) else { return false }
        // The first line after a reply includes paragraphSpacingBefore in the fragment, outside the used rect.
        baselineOffset.pointee = used.pointee.minY - line.pointee.minY + baseline
        return true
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
        NSRect(x: point.x, y: point.y, width: items.first { $0.range.location == index }?.width ?? 0, height: DesktopBadge.inlineHeight)
    }
}
