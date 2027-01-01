import AppKit

/// Keep the original TextKit indices. Rich parts have their own surfaces and controls.
@MainActor
enum ReplyBubbles {
    static let turnGap: CGFloat = 31
    static let sideActionWidth: CGFloat = 42
    static let compactWidth: CGFloat = 430

    static func maximumWidth(in column: CGFloat, user: Bool = false) -> CGFloat {
        let compact = column <= 540
        let ratio: CGFloat = user ? (compact ? 0.89 : 0.86) : (compact ? 0.94 : 0.89)
        return max(1, min(user ? 450 : 494, floor(column * ratio)))
    }

    static func prepare(_ rich: ReadingMarkup, width: CGFloat) -> [NSRange] {
        let text = rich.text
        let content = text.string as NSString
        var runs: [NSRange] = []
        var start = 0
        for (range, part) in rich.parts {
            if range.location > start { runs.append(NSRange(location: start, length: range.location - start)) }
            start = NSMaxRange(range)
            // Tables own their final paragraph break. Other part ranges end before theirs.
            if case .table = part { continue }
            start += 1
        }
        if start < text.length { runs.append(NSRange(location: start, length: text.length - start)) }

        let side = width >= compactWidth && rich.parts.isEmpty ? sideActionWidth : 0
        let trailing = max(side, width - maximumWidth(in: width))
        let pad = DesktopMetrics.bubblePaddingX
        let vertical = DesktopMetrics.bubblePaddingY
        let visible = runs.filter {
            content.rangeOfCharacter(from: CharacterSet.whitespacesAndNewlines.inverted,
                                     options: [], range: $0).location != NSNotFound
        }
        // One run can span thousands of source lines. Only the two edge
        // paragraphs need their own vertical spacing.
        func restyle(_ range: NSRange, _ update: (NSMutableParagraphStyle) -> Void) {
            text.enumerateAttribute(.paragraphStyle, in: range) { value, part, _ in
                guard let original = value as? NSParagraphStyle,
                      let style = original.mutableCopy() as? NSMutableParagraphStyle else { return }
                update(style)
                text.addAttribute(.paragraphStyle, value: style, range: part)
            }
        }
        for run in visible {
            let end = NSMaxRange(run)
            restyle(run) { style in
                style.firstLineHeadIndent += pad
                style.headIndent += pad
                style.tailIndent -= pad + trailing
            }
            let first = content.paragraphRange(for: NSRange(location: run.location, length: 0))
            let last = content.paragraphRange(for: NSRange(location: end - 1, length: 0))
            restyle(first) { $0.paragraphSpacingBefore = vertical }
            restyle(last) { $0.paragraphSpacing = vertical + (end == text.length ? turnGap : DesktopMetrics.bubbleGap) }
        }
        return visible
    }

    static func frames(for runs: [NSRange], start: Int, in doc: TranscriptDocument,
                       layout: NSLayoutManager) -> [NSRect] {
        let origin = doc.textContainerOrigin
        return runs.compactMap { run in
            let range = NSRange(location: start + run.location, length: run.length - 1)
            let glyphs = layout.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            guard glyphs.length > 0 else { return nil }
            var bounds = NSRect.null
            layout.enumerateLineFragments(forGlyphRange: glyphs) { _, used, _, _, _ in
                bounds = bounds.union(used)
            }
            guard !bounds.isNull else { return nil }
            let width = max(DesktopMetrics.bubbleHeight, ceil(bounds.maxX) + DesktopMetrics.bubblePaddingX)
            let height = max(DesktopMetrics.bubbleHeight, bounds.height + 2 * DesktopMetrics.bubblePaddingY)
            return NSRect(x: origin.x, y: origin.y + bounds.minY - DesktopMetrics.bubblePaddingY,
                          width: min(doc.columnWidth, width), height: height)
        }
    }

    static func draw(_ row: TranscriptDocument.Block, in dirty: NSRect, palette: Palette) {
        if row.bubbleWidth > 0 {
            let radius = DesktopMetrics.bubbleRadius
            let shape = NSBezierPath(roundedRect: row.frame, xRadius: radius, yRadius: radius)
            paint(shape, color: palette.userBubble, palette: palette)
        }
        for rect in row.replyRects where rect.intersects(dirty) {
            let radius = DesktopMetrics.bubbleRadius
            let first = rect.minY <= row.frame.minY
            let last = rect.maxY >= row.frame.maxY
            let path = NSBezierPath()
            let top = rect.origin
            let right = NSPoint(x: rect.maxX, y: rect.minY)
            let lower = NSPoint(x: rect.maxX, y: rect.maxY)
            let left = NSPoint(x: rect.minX, y: rect.maxY)
            path.move(to: NSPoint(x: rect.midX, y: rect.minY))
            path.appendArc(from: right, to: lower, radius: radius)
            path.appendArc(from: lower, to: left, radius: radius)
            path.appendArc(from: left, to: top, radius: last ? radius : DesktopMetrics.bubbleJoin)
            path.appendArc(from: top, to: right, radius: first ? radius : DesktopMetrics.bubbleJoin)
            path.close()
            paint(path, color: palette.agentBubble, palette: palette)
        }
    }

    private static func paint(_ path: NSBezierPath, color: NSColor, palette: Palette) {
        color.setFill()
        path.fill()
        if palette.highContrast {
            palette.ink.setStroke()
            path.lineWidth = DesktopStroke.contrast
            path.stroke()
        }
    }
}
