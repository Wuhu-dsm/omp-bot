import AppKit

struct TranscriptLine: Equatable {
    let id: String
    let role: String
    let text: String
    let thinking: String?
}

private final class Shortcut: Plane {
    let theme: DesktopAppearance

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: NSRect(x: 92, y: 8, width: 49, height: 18))
        passesClicks = true
        setAccessibilityElement(false)
    }

    required init?(coder: NSCoder) { nil }

    override func draw(_ dirtyRect: NSRect) {
        let pill = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 4, yRadius: 4)
        theme.palette.hover.setFill()
        pill.fill()
        theme.palette.border.setStroke()
        pill.stroke()
        let key = NSAttributedString(string: "Ctrl+T", attributes: [
            .font: theme.font(11, mono: true), .foregroundColor: theme.palette.secondary
        ])
        key.draw(at: NSPoint(x: (bounds.width - key.size().width) / 2, y: (bounds.height - key.size().height) / 2))
    }
}

final class TranscriptDocument: NSTextView {
    struct Block {
        enum Kind { case body, summary, disclosure, earlier }
        let id: String
        let kind: Kind
        let range: NSRange
        let bubbleWidth: CGFloat
        var frame: NSRect = .zero
        var control: Action?
        var isText: Bool { kind == .body || kind == .summary }
    }

    private let theme: DesktopAppearance
    private let clipboard: NSPasteboard
    private let contents = NSTextStorage()
    private(set) var blocks: [Block] = []
    private var lineEnds: [Int] = []
    var onToggle: ((String) -> Void)?
    var onEarlier: (() -> Void)?
    var onEmptyClick: ((NSPoint) -> Void)?

    init(_ theme: DesktopAppearance, pasteboard: NSPasteboard) {
        self.theme = theme
        clipboard = pasteboard
        let container = NSTextContainer()
        let manager = NSLayoutManager()
        contents.addLayoutManager(manager)
        manager.addTextContainer(container)
        super.init(frame: .zero, textContainer: container)
        isEditable = false
        isSelectable = true
        drawsBackground = false
        isVerticallyResizable = false
        isHorizontallyResizable = false
        minSize = .zero
        maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textContainer?.lineFragmentPadding = 0
        textContainer?.widthTracksTextView = false
        setAccessibilityLabel("会话正文")
    }

    required init?(coder: NSCoder) { nil }

    var columnWidth: CGFloat { textContainer?.containerSize.width ?? 0 }

    func load(_ lines: [TranscriptLine], open: Set<String>, earlier: Bool, size: NSSize, keeping prefix: Int) {
        guard let container = textContainer, let layout = layoutManager, let storage = textStorage else { return }
        let narrow = size.width < 660
        let width = min(820, max(1, size.width - (narrow ? 24 : 48)))
        let pad: CGFloat = narrow ? 14 : 17
        let top: CGFloat = (narrow ? 14 : 20) + (!earlier && lines.first?.role == "user" ? 12 : 0)
        let p = theme.palette
        let font = theme.font(theme.hasScenery ? 15 : 14)
        let doc = NSMutableAttributedString()
        let inset = floor((size.width - width) / 2)
        selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(theme.isDark ? 0.43 : 0.28)]
        container.containerSize = NSSize(width: width, height: CGFloat.greatestFiniteMagnitude)
        textContainerInset = NSSize(width: inset, height: top)
        let kept = prefix > 0 ? lineEnds[prefix - 1] : 0
        let startAt = kept < blocks.count ? blocks[kept].range.location : storage.length
        let selection = selectedRange()
        let selected = selection.length > 0 ? (string as NSString).substring(with: selection) : nil
        for row in blocks[kept...] { row.control?.removeFromSuperview() }
        blocks.removeSubrange(kept...)
        lineEnds.removeSubrange(prefix...)

        func append(_ item: String, _ id: String, _ kind: Block.Kind, user: Bool = false) {
            let style = NSMutableParagraphStyle()
            let control = kind == .disclosure || kind == .earlier
            let lineHeight: CGFloat = control ? 34 : (theme.hasScenery ? 23 : 22)
            style.minimumLineHeight = lineHeight
            style.maximumLineHeight = lineHeight
            var bubble: CGFloat = 0
            if user {
                let limit = width * (narrow ? 0.92 : 0.8)
                let measured = (item as NSString).boundingRect(
                    with: NSSize(width: max(1, limit - pad * 2), height: CGFloat.greatestFiniteMagnitude),
                    options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font])
                bubble = min(limit, max(44, ceil(measured.width) + pad * 2 + 2))
                style.headIndent = max(0, width - bubble + pad)
                style.tailIndent = -pad
            } else if kind == .summary {
                style.headIndent = 16
            }
            style.firstLineHeadIndent = style.headIndent
            let body = control ? "\u{200b}" : item
            let span = NSMutableAttributedString(string: body + "\n", attributes: [
                .font: kind == .summary ? theme.font(13.5) : font,
                .foregroundColor: kind == .summary ? p.secondary : p.ink, .paragraphStyle: style
            ])
            let start = startAt + doc.length
            let content = span.string as NSString
            let first = content.paragraphRange(for: NSRange(location: 0, length: 0))
            let last = content.paragraphRange(for: NSRange(location: span.length - 1, length: 0))
            let edge = style.mutableCopy() as! NSMutableParagraphStyle
            edge.paragraphSpacingBefore = user ? 12 : 0
            if first != last {
                span.addAttribute(.paragraphStyle, value: edge.copy(), range: first)
                edge.paragraphSpacingBefore = 0
            }
            edge.paragraphSpacing = user ? 26 : kind == .disclosure ? 4 : kind == .summary ? 8 : 14
            span.addAttribute(.paragraphStyle, value: edge, range: last)
            doc.append(span)
            blocks.append(Block(id: id, kind: kind, range: NSRange(location: start, length: span.length - 1),
                                bubbleWidth: bubble))
        }

        if earlier && prefix == 0 { append("", "", .earlier) }
        for line in lines.dropFirst(prefix) {
            if let thinking = line.thinking, !thinking.isEmpty {
                append("", line.id, .disclosure)
                if open.contains(line.id) { append(thinking, line.id, .summary) }
            }
            if !line.text.isEmpty { append(line.text, line.id, .body, user: line.role == "user") }
            lineEnds.append(blocks.count)
        }
        storage.replaceCharacters(in: NSRange(location: startAt, length: storage.length - startAt), with: doc)
        if let selected, NSMaxRange(selection) <= storage.length,
           (string as NSString).substring(with: selection) == selected {
            setSelectedRange(selection)
        }
        layout.ensureLayout(for: container)
        for i in kept..<blocks.count {
            let row = blocks[i]
            let glyphs = layout.glyphRange(forCharacterRange: row.range, actualCharacterRange: nil)
            guard glyphs.length > 0 else { continue }
            let start = layout.lineFragmentUsedRect(forGlyphAt: glyphs.location, effectiveRange: nil)
            let end = layout.lineFragmentUsedRect(forGlyphAt: NSMaxRange(glyphs) - 1, effectiveRange: nil)
            let y = top + start.minY
            var frame = NSRect(x: inset, y: y, width: width, height: end.maxY - start.minY)
            if row.bubbleWidth > 0 {
                frame.origin.x = frame.maxX - row.bubbleWidth
                frame.size.width = row.bubbleWidth
                frame = frame.insetBy(dx: 0, dy: -12)
            } else if !row.isText {
                let button: Action
                if row.kind == .earlier {
                    button = Action(theme, "加载更早消息", icon: "arrow.up", text: "加载更早消息", style: .line)
                    button.place(frame.midX - 78, y + 1, 156, 30)
                    button.perform = { [weak self] in self?.onEarlier?() }
                } else {
                    let expanded = open.contains(row.id)
                    button = Action(theme, "思考过程", icon: expanded ? "chevron.down" : "chevron.right",
                                    text: "思考过程", size: 14)
                    button.leading = true
                    button.image = symbol(expanded ? "chevron.down" : "chevron.right", 11)
                    button.setAccessibilityExpanded(expanded)
                    button.addSubview(Shortcut(theme))
                    button.place(inset - 7, y, 148, 34)
                    button.perform = { [weak self] in self?.onToggle?(row.id) }
                }
                blocks[i].control = button
                addSubview(button)
                frame = button.frame
            }
            blocks[i].frame = frame
        }
        let height = max(size.height, ceil((blocks.last?.frame.maxY ?? 0) + top))
        setFrameSize(NSSize(width: size.width, height: height))
        if kept == 0 { needsDisplay = true }
    }

    override func draw(_ dirtyRect: NSRect) {
        let p = theme.palette
        for row in blocks where row.bubbleWidth > 0 && row.frame.intersects(dirtyRect.insetBy(dx: -7, dy: -7)) {
            let shape = NSBezierPath(roundedRect: row.frame.insetBy(dx: 0.5, dy: 0.5), xRadius: 21, yRadius: 21)
            NSGraphicsContext.saveGraphicsState()
            let shadow = NSShadow()
            shadow.shadowBlurRadius = 6
            shadow.shadowOffset = NSSize(width: 0, height: -2)
            shadow.shadowColor = NSColor.black.withAlphaComponent(theme.isDark ? 0.16 : 0.04)
            shadow.set()
            p.control.withAlphaComponent(theme.reduceTransparency ? 1 : 0.78).setFill()
            shape.fill()
            NSGraphicsContext.restoreGraphicsState()
            p.line.setStroke()
            shape.stroke()
        }
        super.draw(dirtyRect)
    }

    private func isReadingPoint(_ position: NSPoint) -> Bool {
        if blocks.contains(where: { $0.bubbleWidth > 0 && $0.frame.contains(position) }) { return true }
        guard let layout = layoutManager, let container = textContainer, layout.numberOfGlyphs > 0 else { return false }
        let point = NSPoint(x: position.x - textContainerOrigin.x, y: position.y - textContainerOrigin.y)
        let glyph = layout.glyphIndex(for: point, in: container)
        return glyph < layout.numberOfGlyphs && layout.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil).contains(point)
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if !isReadingPoint(point) {
            setSelectedRange(NSRange(location: 0, length: 0))
            onEmptyClick?(point)
            return
        }
        super.mouseDown(with: event)
    }

    override func keyDown(with event: NSEvent) {
        if event.modifierFlags.contains(.control) && event.keyCode == 8 {
            copy(nil)
        } else {
            super.keyDown(with: event)
        }
    }

    override func copy(_ sender: Any?) {
        _ = writeSelection(to: clipboard, type: .string)
    }

    override func writeSelection(to pasteboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
        guard type == .string else { return false }
        let text = string as NSString
        let parts = blocks.compactMap { row -> String? in
            let range = NSIntersectionRange(row.range, selectedRange())
            guard row.isText, range.length > 0 else { return nil }
            return text.substring(with: range)
        }
        guard !parts.isEmpty else { return false }
        pasteboard.clearContents()
        return pasteboard.setString(parts.joined(separator: "\n\n"), forType: .string)
    }
}
