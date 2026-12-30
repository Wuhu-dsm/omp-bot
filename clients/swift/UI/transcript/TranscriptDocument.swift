import AppKit
import OmpClient

final class TranscriptDocument: NSTextView {
    struct Block {
        enum Kind { case body, media, summary, disclosure, earlier, tool }
        let id: String
        let kind: Kind
        let range: NSRange
        let bubbleWidth: CGFloat
        var frame: NSRect = .zero
        var rich: RichControls?
        var inlineCode: [NSRect] = []
        var control: NSView?
        var source: String?
        var chips: [NSRange] = []
        var prompt: TranscriptLine?
        var isText: Bool { kind == .body || kind == .summary }
    }

    private struct Turn {
        var button: Action
        let from, to: CGFloat
        let start: TimeInterval

        func angle(at time: TimeInterval) -> CGFloat {
            let remaining = max(0, 1 - (time - start) / 0.14)
            return to + (from - to) * remaining * remaining * remaining
        }
    }

    private struct Entrance {
        var id: String
        var start: TimeInterval?
        var remaining: CGFloat = 1
    }

    let theme: DesktopAppearance
    private let clipboard: NSPasteboard
    private let contents = NSTextStorage()
    let badges = InlineBadges()
    private(set) var blocks: [Block] = []
    private var lineEnds: [Int] = []
    private var reveal = StreamReveal()
    private var turns = [String: Turn]()
    private var lastFrame: TimeInterval = 0
    private let tick = WindowFrameClock()
    private let progress = ReplyProgress()
    private var entrance: Entrance?
    private var moving: Block? {
        guard let entrance else { return nil }
        return blocks.last { $0.bubbleWidth > 0 && $0.id == entrance.id }
    }

    var onLink: ((URL) -> Void)?
    var selectedImageNames = [String]()
    var selectedImageNumbers = [Int?]()
    var onImage: (([Data], Int) -> Void)?
    var onReflow: (() -> Void)?
    var sources: Set<String> = []

    func toggleSource(_ key: String) {
        sources.formSymmetricDifference([key])
        onReflow?()
    }

    override func clicked(onLink link: Any, at charIndex: Int) {
        guard let url = link as? URL, ReadingMarkup.accept(url) else { return }
        onLink?(url)
    }

    var onBubbleMoved: (() -> Void)?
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
        manager.delegate = badges
        badges.open = { [weak self] in self?.openChip($0) }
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
        addSubview(progress)
    }

    required init?(coder: NSCoder) { nil }

    var columnWidth: CGFloat { textContainer?.containerSize.width ?? 0 }

    static func columnWidth(in area: CGFloat, scenic: Bool) -> CGFloat {
        min(scenic ? 788 : 820, max(1, area - (area < 660 ? 24 : 48)))
    }

    func beginEntrance(_ request: String?) {
        entrance = request.map { Entrance(id: $0) }
    }

    func confirm(_ request: String, as id: String) {
        if entrance?.id == request { entrance?.id = id }
    }

    func load(_ lines: [TranscriptLine], open: Set<String>, earlier: Bool, size: NSSize,
              keeping prefix: Int, streamingID: String?, awaiting: Bool) {
        guard let container = textContainer, let layout = layoutManager, let storage = textStorage else { return }
        let narrow = size.width < 660
        let scenic = theme.hasScenery
        let animate = theme.animatesControls
        let width = Self.columnWidth(in: size.width, scenic: scenic)
        let pad: CGFloat = narrow ? 14 : 17
        let vertical: CGFloat = scenic ? 10 : (narrow ? 11 : 12)
        let top: CGFloat = (narrow ? 14 : 20) + (!earlier && lines.first?.role == "user" ? vertical : 0)
        let p = theme.palette
        linkTextAttributes = [.foregroundColor: p.accent, .underlineStyle: NSUnderlineStyle.single.rawValue,
                              .cursor: NSCursor.pointingHand]
        let font = theme.chatFont(.body)
        let shadow = NSShadow()
        shadow.shadowBlurRadius = 0.75
        shadow.shadowOffset = NSSize(width: 0, height: -1)
        shadow.shadowColor = p.stock.withAlphaComponent(0.38)
        let doc = NSMutableAttributedString()
        let inset = floor((size.width - width) / 2)
        selectedTextAttributes = [.backgroundColor: p.accent.withAlphaComponent(theme.isDark ? 0.43 : 0.28)]
        container.containerSize = NSSize(width: width, height: CGFloat.greatestFiniteMagnitude)
        textContainerInset = NSSize(width: inset, height: top)
        let kept = prefix > 0 ? lineEnds[prefix - 1] : 0
        let startAt = kept < blocks.count ? blocks[kept].range.location : storage.length
        let selection = selectedRange()
        let selected = selection.length > 0 ? (string as NSString).substring(with: selection) : nil
        let previous = blocks.last
        let wasOpen = Set(blocks[kept...].compactMap { $0.kind == .summary ? $0.id : nil })
        var previousVisible = ""
        if let previous, previous.kind == .body {
            if reveal.isActive {
                layout.removeTemporaryAttribute(.foregroundColor, forCharacterRange: previous.range)
            }
            if previous.id == streamingID { previousVisible = (string as NSString).substring(with: previous.range) }
        }
        var richBlocks: [Int: ReadingMarkup] = [:]
        for row in blocks[kept...] {
            row.control?.removeFromSuperview()
            row.rich?.remove()
        }
        blocks.removeSubrange(kept...)
        lineEnds.removeSubrange(prefix...)

        func append(_ item: String, _ id: String, _ kind: Block.Kind, user: Bool = false, chips: [PromptChip] = []) {
            let style = NSMutableParagraphStyle()
            let control = kind == .disclosure || kind == .earlier || kind == .tool
            let lineHeight: CGFloat = control ? 34 : max(scenic && kind == .body ? 25 : 22, font.pointSize + 8)
            style.minimumLineHeight = lineHeight
            style.maximumLineHeight = lineHeight
            var bubble: CGFloat = 0
            let body = control ? "\u{200b}" : item
            let span = PromptChips.presentation(PromptComposition(text: body, chips: chips))
            if user {
                let limit = width * (narrow ? 0.92 : scenic ? 0.87 : 0.8)
                let measured = (span.string as NSString).boundingRect(
                    with: NSSize(width: max(1, limit - pad * 2), height: CGFloat.greatestFiniteMagnitude),
                    options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font])
                let actual = chips.isEmpty ? measured.width : InlineBadges.width(of: span, font: font, theme: theme)
                bubble = min(limit, max(44, ceil(actual) + pad * 2 + 2))
                style.headIndent = max(0, width - bubble + pad)
                style.tailIndent = -pad
            } else if kind == .summary {
                style.headIndent = 16
            }
            style.firstLineHeadIndent = style.headIndent
            span.append(NSAttributedString(string: "\n"))
            span.addAttributes([
                .font: kind == .summary ? theme.font(.label) : font,
                .foregroundColor: kind == .summary ? p.secondary : p.ink, .paragraphStyle: style
            ], range: NSRange(location: 0, length: span.length))
            if user {
                let baseline = ((lineHeight + font.ascender + font.descender) / 2).rounded()
                span.addAttribute(InlineBadges.bubbleBaseline, value: baseline, range: NSRange(location: 0, length: span.length))
            }
            if scenic && !control && (!user || theme.usesGlass) {
                span.addAttribute(.shadow, value: shadow, range: NSRange(location: 0, length: span.length))
            }
            let start = startAt + doc.length
            let content = span.string as NSString
            let first = content.paragraphRange(for: NSRange(location: 0, length: 0))
            let last = content.paragraphRange(for: NSRange(location: span.length - 1, length: 0))
            let edge = style.mutableCopy() as! NSMutableParagraphStyle
            edge.paragraphSpacingBefore = user ? vertical : 0
            if first != last {
                span.addAttribute(.paragraphStyle, value: edge.copy(), range: first)
                edge.paragraphSpacingBefore = 0
            }
            edge.paragraphSpacing = user ? vertical + BubbleActions.clearance : kind == .tool ? 0 : kind == .disclosure ? 4 : kind == .summary ? 8 : 14
            span.addAttribute(.paragraphStyle, value: edge, range: last)
            doc.append(span)
            var row = Block(id: id, kind: kind, range: NSRange(location: start, length: span.length - 1), bubbleWidth: bubble)
            if user {
                row.source = item
                row.chips = PromptChips.ranges(span).map { NSRange(location: start + $0.location, length: $0.length) }
            }
            blocks.append(row)
        }

        if earlier && prefix == 0 { append("", "", .earlier) }
        for line in lines.dropFirst(prefix) {
            if line.operation != nil {
                append("", line.id, .tool)
                blocks[blocks.count - 1].prompt = line
                if !open.contains(line.id) { lineEnds.append(blocks.count); continue }
            }
            if let thinking = line.thinking, !thinking.isEmpty {
                append("", line.id, .disclosure)
                if open.contains(line.id) { append(thinking, line.id, .summary) }
            }
            let user = line.role == "user"
            if !user && !line.text.isEmpty || !line.images.isEmpty {
                let input = user ? TranscriptLine(id: line.id, role: "user", text: "", thinking: nil,
                                                  images: line.images, imageNames: line.imageNames,
                                                  imageIndices: line.imageIndices, chips: line.chips) : line
                let rich = ReadingMarkup(input, theme: theme, width: width, sources: sources, streaming: line.id == streamingID)
                let span = rich.text
                if scenic { span.addAttribute(.shadow, value: shadow, range: NSRange(location: 0, length: span.length)) }
                if !rich.parts.isEmpty { richBlocks[blocks.count] = rich }
                let range = NSRange(location: startAt + doc.length, length: span.length - 1)
                blocks.append(Block(id: line.id, kind: user ? .media : .body, range: range, bubbleWidth: 0))
                doc.append(span)
            }
            if user && (!line.text.isEmpty || !line.chips.isEmpty) {
                append(line.text, line.id, .body, user: true, chips: line.chips)
                if !line.chips.isEmpty { blocks[blocks.count - 1].prompt = line }
            }
            lineEnds.append(blocks.count)
        }
        storage.replaceCharacters(in: NSRange(location: startAt, length: storage.length - startAt), with: doc)
        if let selected, NSMaxRange(selection) <= storage.length,
           (string as NSString).substring(with: selection) == selected {
            setSelectedRange(selection)
        }
        badges.update(in: self, ranges: blocks.flatMap(\.chips), theme: theme, layout: layout)
        layout.ensureLayout(for: container)
        badges.position(in: self, layout: layout, container: container)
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
                frame = frame.insetBy(dx: 0, dy: -vertical)
                let actions = BubbleActions(theme, bubble: frame, source: row.source ?? "", board: clipboard)
                blocks[i].control = actions
                addSubview(actions)
            } else if row.kind == .tool, let operation = row.prompt?.operation {
                let button = operation.disclosure(theme, expanded: open.contains(row.id), frame: frame) {
                    [weak self, id = row.id] in self?.onToggle?(id)
                }
                blocks[i].control = button
                addSubview(button)
                frame = button.frame
            } else if row.kind == .body {
                blocks[i].inlineCode = InlineCode.frames(in: self, range: row.range)
            } else if row.kind == .earlier || row.kind == .disclosure {
                let button: Action
                if row.kind == .earlier {
                    button = Action(theme, "加载更早消息", icon: "arrow.up", text: "加载更早消息", style: .line)
                    button.place(frame.midX - 78, y + 1, 156, 30)
                    button.perform = { [weak self] in self?.onEarlier?() }
                } else {
                    let expanded = open.contains(row.id)
                    button = Action(theme, "思考过程", text: "思考过程", role: .body)
                    button.leading = true
                    button.font = theme.font(.bodyStrong)
                    let angle: CGFloat = expanded ? 1 : 0
                    button.image = chevron(angle)
                    if animate, visibleRect.intersects(frame) {
                        if wasOpen.contains(row.id) != expanded {
                            let now = CACurrentMediaTime()
                            let from = turns[row.id]?.angle(at: lastFrame) ?? (1 - angle)
                            turns[row.id] = Turn(button: button, from: from, to: angle, start: now)
                        } else {
                            turns[row.id]?.button = button
                        }
                    }
                    button.setAccessibilityExpanded(expanded)
                    button.addSubview(DisclosureShortcut(theme))
                    button.place(inset - 7, y, 148, 34)
                    button.perform = { [weak self] in self?.onToggle?(row.id) }
                }
                blocks[i].control = button
                addSubview(button)
                frame = button.frame
            }
            blocks[i].frame = frame
            if let rich = richBlocks[i] {
                let elements = RichControls()
                elements.install(rich, in: self, start: row.range.location, theme: theme, board: clipboard)
                blocks[i].rich = elements
                blocks[i].frame = frame.union(elements.cardBounds)
            }
        }
        if !animate || moving == nil { entrance = nil }
        progress.show(awaiting, theme: theme)
        fit(size)
        if kept == 0 { needsDisplay = true }
        if animate, let row = blocks.last, row.kind == .body, row.id == streamingID,
           lines.last?.role == "assistant" {
            let same = previous?.range.location == row.range.location && previous?.id == row.id
            if !same { reveal.reset() }
            reveal.update((string as NSString).substring(with: row.range), replacing: same ? previousVisible : "",
                          at: row.range.location, time: CACurrentMediaTime())
        } else {
            reveal.reset()
        }
        animateInk(at: CACurrentMediaTime())
        if reveal.isActive || !turns.isEmpty || entrance != nil {
            tick.start(in: window) { [weak self] now, interval in
                self?.animateInk(at: now, interval: interval)
            }
        }
    }

    func fit(_ size: NSSize) {
        var bottom = blocks.last?.frame.maxY ?? 0
        let hasBubble = (blocks.last?.bubbleWidth ?? 0) > 0
        if hasBubble { bottom += BubbleActions.clearance }
        if !progress.isHidden {
            let line: CGFloat = theme.hasScenery ? 25 : 22
            let top = blocks.isEmpty ? textContainerInset.height : bottom + (hasBubble ? 0 : 14)
            let h = progress.frame.height
            progress.place(textContainerInset.width, top + (line - h) / 2, progress.frame.width, h)
            bottom = top + line
        }
        let height = max(size.height, ceil(bottom + textContainerInset.height))
        setFrameSize(NSSize(width: size.width, height: height))
    }

    private func chevron(_ fraction: CGFloat) -> NSImage {
        let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.translateBy(x: rect.midX, y: rect.midY)
            context.rotate(by: -.pi * fraction / 2)
            context.setLineWidth(1.3)
            context.setLineCap(.round)
            context.setLineJoin(.round)
            context.addLines(between: [.init(x: -1.5, y: 3.5), .init(x: 2, y: 0), .init(x: -1.5, y: -3.5)])
            context.strokePath()
            return true
        }
        image.isTemplate = true
        return image
    }

    private func animateInk(at now: TimeInterval, interval: TimeInterval? = nil) {
        lastFrame = now
        if var entry = entrance, let row = moving {
            if let interval {
                let start = entry.start ?? (now - interval)
                entry.start = start
                entry.remaining = pow(max(0, 1 - (now - start) / 0.22), 3)
                entrance = entry.remaining == 0 ? nil : entry
            }
            if !row.chips.isEmpty {
                badges.animate(row.range, dy: bubbleFrame(row).minY - row.frame.minY, alpha: 1 - 0.48 * entry.remaining)
            }
            let dirty = row.frame.insetBy(dx: -8, dy: -18)
            if dirty.intersects(visibleRect) {
                setNeedsDisplay(dirty)
                onBubbleMoved?()
            }
        }
        if let layout = layoutManager { reveal.draw(at: now, storage: contents, layout: layout) }
        turns = turns.filter { _, turn in
            guard turn.button.superview != nil else { return false }
            let angle = turn.angle(at: now)
            turn.button.image = chevron(angle)
            return angle != turn.to
        }
        if !reveal.isActive && turns.isEmpty && entrance == nil { tick.stop() }
    }

    func bubbleFrame(_ row: Block) -> NSRect {
        guard let entrance, entrance.id == row.id else { return row.frame }
        return row.frame.offsetBy(dx: 0, dy: 9 * entrance.remaining)
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let entrance, let row = moving, let context = NSGraphicsContext.current?.cgContext,
              row.frame.insetBy(dx: -8, dy: -18).intersects(dirtyRect) else {
            drawRows(dirtyRect)
            return
        }
        // Keep the TextKit layout and scroll anchor fixed while the sent paragraph moves.
        let band = row.frame.insetBy(dx: -8, dy: -7)
        context.saveGState()
        context.addRect(bounds)
        context.addRect(band)
        context.clip(using: .evenOdd)
        drawRows(dirtyRect)
        context.restoreGState()
        context.saveGState()
        context.translateBy(x: 0, y: bubbleFrame(row).minY - row.frame.minY)
        context.clip(to: band)
        context.setAlpha(1 - 0.48 * entrance.remaining)
        context.beginTransparencyLayer(auxiliaryInfo: nil)
        drawRows(band)
        context.endTransparencyLayer()
        context.restoreGState()
    }

    private func drawRows(_ dirtyRect: NSRect) {
        let p = theme.palette
        if !theme.usesGlass {
            let bubble = !theme.hasScenery && !theme.isDark ? p.popover : p.control.withAlphaComponent(1)
            for row in blocks where row.bubbleWidth > 0 && row.frame.intersects(dirtyRect.insetBy(dx: -7, dy: -7)) {
                let shape = NSBezierPath(roundedRect: row.frame.insetBy(dx: 0.5, dy: 0.5),
                                         xRadius: GlassMetrics.bubbleRadius, yRadius: GlassMetrics.bubbleRadius)
                NSGraphicsContext.saveGraphicsState()
                let shadow = NSShadow()
                shadow.shadowBlurRadius = 6
                shadow.shadowOffset = NSSize(width: 0, height: -2)
                shadow.shadowColor = p.shadow.withAlphaComponent(theme.isDark ? 0.10 : 0.04)
                shadow.set()
                bubble.setFill()
                shape.fill()
                NSGraphicsContext.restoreGraphicsState()
                if NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
                    p.ink.setStroke()
                    shape.stroke()
                }
            }
        }
        for row in blocks where row.frame.intersects(dirtyRect) {
            row.rich?.draw(dirtyRect, theme: theme)
            InlineCode.draw(row.inlineCode, in: dirtyRect, theme: theme)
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
        let parts = blocks.compactMap { row -> String? in
            let range = NSIntersectionRange(row.range, selectedRange())
            guard row.isText, range.length > 0 else { return nil }
            let value = contents.attributedSubstring(from: range).withTableTabs.string
            let visible = value.replacingOccurrences(of: "\u{200b}\n", with: "")
                .replacingOccurrences(of: "\u{200b}", with: "")
            return visible.isEmpty ? nil : visible
        }
        guard !parts.isEmpty else { return false }
        pasteboard.clearContents()
        return pasteboard.setString(parts.joined(separator: "\n\n"), forType: .string)
    }
}
