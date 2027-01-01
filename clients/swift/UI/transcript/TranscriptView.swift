import AppKit
import OmpClient

private final class ScrollRail: Plane {
    let thumb = Plane()
    private let theme: DesktopAppearance
    private static let restingAlpha: CGFloat = 0.43
    var onPosition: ((CGFloat) -> Void)?
    var onWheel: ((NSEvent) -> Void)?
    private var grab: CGFloat = 0
    private var dragging = false
    private var visible = false
    private var idle: Timer?
    private var travel: CGFloat { max(1, bounds.height - thumb.frame.height) }
    private var fraction: CGFloat { thumb.frame.minY / travel }

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        super.init(frame: .zero)
        addTrackingArea(.init(rect: .zero, options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect],
                              owner: self))
        setAccessibilityElement(true)
        setAccessibilityRole(.scrollBar)
        setAccessibilityLabel("会话滚动条")
        setAccessibilityOrientation(.vertical)
        setAccessibilityMinValue(0)
        setAccessibilityMaxValue(1)
        thumb.passesClicks = true
        thumb.wantsLayer = true
        thumb.alphaValue = Self.restingAlpha
        thumb.layer?.cornerRadius = 2.5
        alphaValue = 0
        addSubview(thumb)
    }

    required init?(coder: NSCoder) { nil }

    override func mouseEntered(with event: NSEvent) { fade(thumb, to: 0.78) }
    override func mouseExited(with event: NSEvent) { fade(thumb, to: Self.restingAlpha) }

    override func viewDidHide() {
        super.viewDidHide()
        rest()
        thumb.alphaValue = Self.restingAlpha
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        visible ? super.hitTest(point) : nil
    }

    func rest() {
        dragging = false
        idle?.invalidate()
        idle = nil
        visible = false
        alphaValue = 0
    }

    func activity() {
        guard !isHidden else { return }
        visible = true
        alphaValue = 1
        idle?.invalidate()
        idle = nil
        if !dragging {
            let timer = Timer(timeInterval: 0.65, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated { self?.hideThumb() }
            }
            idle = timer
            RunLoop.main.add(timer, forMode: .common)
        }
    }

    private func hideThumb() {
        idle = nil
        visible = false
        fade(self, to: 0)
    }

    private func fade(_ view: NSView, to value: CGFloat) {
        guard theme.animatesControls, window?.isKeyWindow == true else {
            view.alphaValue = value
            return
        }
        NSAnimationContext.runAnimationGroup {
            $0.duration = DesktopMotion.hoverDuration
            view.animator().alphaValue = value
        }
    }

    override func accessibilityValue() -> Any? { NSNumber(value: Double(fraction)) }

    override func accessibilityPerformIncrement() -> Bool {
        onPosition?(min(1, fraction + 0.1))
        activity()
        return true
    }

    override func accessibilityPerformDecrement() -> Bool {
        onPosition?(max(0, fraction - 0.1))
        activity()
        return true
    }

    override func scrollWheel(with event: NSEvent) { onWheel?(event) }

    override func mouseDown(with event: NSEvent) {
        dragging = true
        let y = convert(event.locationInWindow, from: nil).y
        grab = y >= thumb.frame.minY && y <= thumb.frame.maxY ? y - thumb.frame.minY : thumb.frame.height / 2
        mouseDragged(with: event)
    }

    override func mouseDragged(with event: NSEvent) {
        let y = convert(event.locationInWindow, from: nil).y - grab
        onPosition?(min(1, max(0, y / travel)))
        activity()
    }

    override func mouseUp(with event: NSEvent) {
        dragging = false
        activity()
    }
}

final class TranscriptView: Plane {
    private struct Anchor {
        let id: String
        let kind: TranscriptDocument.Block.Kind
        let offset: CGFloat
        var character: Int?
        var lineOffset: CGFloat = 0
    }

    private let theme: DesktopAppearance
    private let pane = ReadingPane()
    private let document: TranscriptDocument
    private let rail: ScrollRail
    private let jump: Action
    private(set) var lines: [TranscriptLine] = []
    var visibleSources: Set<String> { document.sources }
    var visibleSummaries: Set<String> { conversation.flatMap { open[$0] } ?? [] }
    var onLinesChanged: (() -> Void)?
    private var visibleRows = 0..<0
    private var firstBlock = 0
    private var orderedBlocks = true
    private static let capacity = 384
    private var rendered: [TranscriptLine] = []
    private var conversation: String?
    private var streamingID: String?
    private var awaiting = false
    private var open: [String: Set<String>] = [:]
    private var groupChoices: [String: [String: Bool]] = [:]
    private let sendClock = WindowFrameClock()
    private var sendTravel: (start: TimeInterval, from: CGFloat)?
    private var newConversation = true
    private var reading: [String: Anchor] = [:]
    private var rebuilding = false
    private var dirty = true
    var onLink: ((URL) -> Void)? { didSet { document.onLink = onLink } }
    var onOpenToolResult: ((ToolReadingResult) -> Void)? {
        didSet { document.onOpenToolResult = onOpenToolResult }
    }
    var selectedImageNames: [String] { document.selectedImageNames }
    var selectedImageNumbers: [Int?] { document.selectedImageNumbers }
    var onImage: (([Data], Int) -> Void)? { didSet { document.onImage = onImage } }
    var onEarlier: (() -> Void)?
    var onReadingLayout: (() -> Void)?
    var hasEarlier = false {
        didSet { if hasEarlier != oldValue { invalidate() } }
    }

    var readingID: String? {
        guard let anchor = conversation.flatMap({ reading[$0] }) else { return nil }
        return anchor.kind == .toolGroup ? ToolGroup.firstLineID(anchor.id) : anchor.id
    }

    var readingRect: NSRect {
        let width = document.columnWidth
        let height = max(0, min(bounds.height, (document.blocks.last?.frame.maxY ?? 0) - pane.contentView.bounds.minY))
        return NSRect(x: floor((bounds.width - width) / 2), y: 0, width: width, height: height)
    }

    init(_ theme: DesktopAppearance, pasteboard: NSPasteboard = .general) {
        self.theme = theme
        rail = ScrollRail(theme)
        document = TranscriptDocument(theme, pasteboard: pasteboard)
        jump = Action(theme, "回到底部", style: .subtle)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = true
        pane.borderType = .noBorder
        pane.drawsBackground = false
        pane.hasVerticalScroller = false
        pane.hasHorizontalScroller = false
        pane.verticalScrollElasticity = .none
        pane.automaticallyAdjustsContentInsets = false
        pane.contentView.automaticallyAdjustsContentInsets = false // Preserve the measured height when tiling.
        pane.documentView = document
        pane.onScroll = { [weak self] in self?.positionChanged() }
        pane.onUserScroll = { [weak self] in
            self?.rail.activity()
            self?.releaseSentAnchor()
        }
        pane.onReachTop = { [weak self] in
            if self?.hasEarlier == true, self?.visibleRows.lowerBound == 0 { self?.onEarlier?() }
        }
        document.onEarlier = { [weak self] in self?.onEarlier?() }
        document.onReflow = { [weak self] in self?.invalidate() }
        document.onToggle = { [weak self] id in self?.change(id) }
        document.onToggleToolGroup = { [weak self] group, expanded in
            guard let self, let conversation else { return }
            groupChoices[conversation, default: [:]][group.key] = !expanded
            if expanded, let saved = reading[conversation], group.span.upperBound <= rendered.count,
               rendered[group.span].contains(where: { $0.id == saved.id }) {
                reading[conversation] = Anchor(id: group.key, kind: .toolGroup, offset: 0)
            }
            invalidate()
        }
        jump.radius = 16
        jump.image = NianGaoIcon.latest.image(theme, size: 18)
        jump.perform = { [weak self] in self?.returnToTail() }
        rail.onPosition = { [weak self] fraction in self?.move(to: fraction) }
        rail.onWheel = { [weak self] event in self?.pane.scrollWheel(with: event) }
        install(pane, rail, jump)
        apply()
    }

    required init?(coder: NSCoder) { nil }

    func apply() {
        rail.thumb.layer?.backgroundColor = theme.palette.secondary.withAlphaComponent(1).cgColor
        jump.needsDisplay = true
        invalidate()
    }

    func render(_ items: [TranscriptLine], conversation: String?, streamingID: String?,
                submitted: String? = nil, awaiting: Bool = false) {
        guard self.conversation != conversation || lines != items || self.streamingID != streamingID
                || self.awaiting != awaiting || submitted != nil else { return }
        if self.conversation != conversation {
            stopSendTravel()
            document.submittedID = nil
            newConversation = true
            rail.rest()
            document.sources.removeAll()
            document.setSelectedRange(NSRange(location: 0, length: 0))
            rendered = []
        }
        if let previous = self.streamingID, previous != streamingID, rendered.last?.id == previous {
            rendered.removeLast()
        }
        if self.conversation != conversation || submitted != nil { document.beginEntrance(submitted) }
        if let submitted {
            if let conversation { reading[conversation] = nil }
            document.submittedID = submitted
            if theme.animatesControls {
                sendTravel = (CACurrentMediaTime(), pane.contentView.bounds.minY)
                sendClock.start(in: window) { [weak self] now, _ in self?.advanceSentAnchor(at: now) }
            }
        }
        // Only update the scroll fraction when the visible history slice stays unchanged and off the tail.
        let keepWindow = !dirty && !rebuilding && self.conversation == conversation && submitted == nil
            && visibleRows.upperBound < lines.count && visibleRows.upperBound < items.count
            && items[visibleRows].elementsEqual(rendered)
        self.conversation = conversation
        self.streamingID = streamingID
        self.awaiting = awaiting
        lines = items
        onLinesChanged?()
        if keepWindow { return updateRail(at: pane.contentView.bounds.minY) }
        dirty = true
        needsLayout = true
    }

    func confirm(_ request: String, as id: String) {
        document.confirm(request, as: id)
        if document.submittedID == request { document.submittedID = id }
    }

    func toggleThinking() {
        let all = Set(lines.compactMap { $0.thinking?.isEmpty == false ? $0.id : nil })
        guard !all.isEmpty, let conversation else { return }
        open[conversation] = all.isSubset(of: open[conversation, default: []]) ? [] : all
        invalidate()
        onLinesChanged?()
    }

    private func change(_ id: String) {
        guard let conversation else { return }
        open[conversation, default: []].formSymmetricDifference([id])
        invalidate()
        onLinesChanged?()
    }

    private var limit: CGFloat { max(0, document.frame.height - pane.contentSize.height) }

    private func stopSendTravel() {
        sendClock.stop()
        sendTravel = nil
    }

    private func releaseSentAnchor() {
        guard document.submittedID != nil else { return }
        stopSendTravel()
        document.submittedID = nil
        positionChanged()
        dirty = true
        needsLayout = true
    }

    private func advanceSentAnchor(at now: TimeInterval) {
        guard let motion = sendTravel, !rebuilding, !dirty else { return }
        let end = !theme.animatesControls || now >= motion.start + 0.65
        let left = max(0, 1 - (now - motion.start) / 0.65)
        let origin = end ? limit : limit + (motion.from - limit) * left * left * left
        if end { stopSendTravel() }
        pane.contentView.scroll(to: NSPoint(x: 0, y: min(limit, max(0, origin))))
        pane.reflectScrolledClipView(pane.contentView)
    }

    private func invalidate() {
        rendered = []
        dirty = true
        needsLayout = true
    }

    var panelTarget: CGFloat? {
        didSet { if panelTarget != oldValue { needsLayout = true } }
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        if hit === self, panelTarget != nil, NSApp.currentEvent?.type == .scrollWheel { return pane }
        return hit
    }

    override func layout() {
        super.layout()
        guard !bounds.isEmpty, !rebuilding else { return }
        // Keep the narrower layout while the panels travel. Rewrap once before
        // a squeeze, or when the full width is available again after expansion.
        var viewport = bounds
        if let panelTarget, !pane.frame.isEmpty {
            viewport.size.width = min(bounds.width, pane.frame.width, panelTarget)
            viewport.origin.x = floor((bounds.width - viewport.width) / 2)
        }
        let railX = bounds.width - 13
        guard dirty || pane.frame != viewport || rail.frame.minX != railX else { return }
        rebuilding = true
        let anchor = conversation.flatMap { reading[$0] }
        let reflow = pane.frame.width != viewport.width
        pane.frame = viewport
        pane.layoutSubtreeIfNeeded()
        rail.place(railX, 4, 12, bounds.height - 8)
        if dirty || reflow {
            let index = readingID.flatMap { line in lines.firstIndex { $0.id == line } } ?? lines.count
            var first = max(0, min(lines.count - Self.capacity, index - 128))
            // Keep the TextKit backing range stable while appending to a partially scrolled selection.
            if index < lines.count, let start = rendered.first,
               let current = lines.firstIndex(where: { $0.id == start.id }),
               index > current + 32, index < current + Self.capacity - 64 { first = current }
            let range = first..<min(lines.count, first + Self.capacity)
            let slice = Array(lines[range])
            let atEnd = range.upperBound == lines.count
            var prefix = reflow || visibleRows.lowerBound != first ? 0 : zip(rendered, slice).prefix { $0 == $1 }.count
            // If a changed suffix joins a previously drawn group, redraw that group
            // from its beginning. An ordinary text delta leaves the preceding group intact.
            let groups = ToolGroup.runs(in: slice)
            if let anchor, anchor.kind == .tool, let conversation,
               let offset = slice.firstIndex(where: { $0.id == anchor.id }),
               let group = groups.first(where: { $0.span.contains(offset) }),
               groupChoices[conversation]?[group.key] != true {
                groupChoices[conversation, default: [:]][group.key] = true
                prefix = min(prefix, group.span.lowerBound)
            }
            if let group = groups.first(where: { $0.span.contains(prefix) }) { prefix = group.span.lowerBound }
            if prefix < rendered.count, rendered[prefix].operation != nil {
                while prefix > 0, slice[prefix - 1].operation != nil { prefix -= 1 }
            }
            visibleRows = range
            let restore = prefix == 0 ? selectedSpan() : nil
            document.load(slice, open: open[conversation ?? ""] ?? [], earlier: hasEarlier && first == 0,
                          size: pane.contentSize, keeping: prefix, streamingID: atEnd ? streamingID : nil,
                          awaiting: atEnd && awaiting, groups: Dictionary(uniqueKeysWithValues: groups.map { ($0.span.lowerBound, $0) }),
                          groupChoices: groupChoices[conversation ?? ""] ?? [:], sameConversation: !newConversation)
            newConversation = false
            // Bounds can overlap or be empty after rich text layout. Only skip whole runs
            // when both edges are monotone in the new TextKit geometry.
            let blocks = document.blocks
            orderedBlocks = blocks.indices.dropFirst().allSatisfy { i in
                let a = blocks[i - 1].frame, b = blocks[i].frame
                return a.minY <= b.minY && a.maxY <= b.maxY
            }
            restore?()
            rendered = slice
        } else {
            document.fit(pane.contentSize)
        }
        jump.place(bounds.midX - 16, bounds.height - 48, 32, 32)
        var target = limit
        if let anchor {
            if let block = document.blocks.first(where: { $0.id == anchor.id && $0.kind == anchor.kind }) {
                target = block.frame.minY + anchor.offset
                if let character = anchor.character, character < block.range.length,
                   let layout = document.layoutManager {
                    let glyph = layout.glyphIndexForCharacter(at: block.range.location + character)
                    let line = layout.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil)
                    target = document.textContainerOrigin.y + line.minY + anchor.lineOffset
                }
            } else if let message = document.blocks.first(where: { $0.id == anchor.id }) {
                target = message.frame.minY
            }
        }
        if sendTravel == nil {
            pane.contentView.scroll(to: NSPoint(x: 0, y: min(limit, max(0, target))))
            pane.reflectScrolledClipView(pane.contentView)
        }
        dirty = false
        rebuilding = false
        if sendTravel != nil { advanceSentAnchor(at: CACurrentMediaTime()) }
        else { positionChanged(retaining: target >= 0 && target <= limit ? anchor : nil) }
    }

    // Track a character on the first visible line so a live column resize rewraps
    // around the reader. Keep a row-relative fallback for non-text controls.
    private func anchor(at y: CGFloat, in row: TranscriptDocument.Block) -> Anchor {
        var saved = Anchor(id: row.id, kind: row.kind, offset: y - row.frame.minY)
        guard row.isText, y >= row.frame.minY, let layout = document.layoutManager,
              let container = document.textContainer, layout.numberOfGlyphs > 0 else { return saved }
        let point = NSPoint(x: 0, y: y - document.textContainerOrigin.y)
        let glyph = layout.glyphIndex(for: point, in: container)
        guard glyph < layout.numberOfGlyphs else { return saved }
        let character = layout.characterIndexForGlyph(at: glyph)
        guard NSLocationInRange(character, row.range) else { return saved }
        saved.character = character - row.range.location
        saved.lineOffset = point.y - layout.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil).minY
        return saved
    }

    private func selectedSpan() -> (() -> Void)? {
        let range = document.selectedRange()
        guard range.length > 0, let block = document.blocks.first(where: { NSLocationInRange(range.location, $0.range) })
        else { return nil }
        let delta = range.location - block.range.location
        let expected = (document.string as NSString).substring(with: range)
        let kind = block.kind, id = block.id
        return { [weak document] in
            guard let document, let next = document.blocks.first(where: { $0.id == id && $0.kind == kind }) else { return }
            let selection = NSRange(location: next.range.location + delta, length: range.length)
            guard NSMaxRange(selection) <= document.string.utf16.count,
                  (document.string as NSString).substring(with: selection) == expected else { return }
            document.setSelectedRange(selection)
        }
    }

    func bookmark() -> () -> Void {
        let name = conversation
        let saved = name.flatMap { reading[$0] }
        let restore = selectedSpan()
        return { [weak self] in
            guard let self, let name, conversation == name else { return }
            reading[name] = saved
            invalidate()
            layoutSubtreeIfNeeded()
            document.setSelectedRange(NSRange(location: 0, length: 0))
            restore?()
        }
    }

    func result(_ id: String, matching query: String = "", occurrence: Int = 0) -> ToolReadingResult? {
        guard var result = lines.first(where: { $0.id == id })?.toolResult else { return nil }
        guard !query.isEmpty else { return result }
        let text = result.output as NSString
        var start = 0
        var remaining = occurrence
        while start < text.length {
            let found = text.range(of: query, options: [.caseInsensitive, .diacriticInsensitive],
                                   range: NSRange(location: start, length: text.length - start))
            guard found.location != NSNotFound else { break }
            if remaining == 0 {
                result.selection = found
                break
            }
            remaining -= 1
            start = NSMaxRange(text.paragraphRange(for: found))
        }
        return result
    }

    func reveal(_ id: String, matching query: String = "", occurrence: Int = 0) {
        guard let conversation, let index = lines.firstIndex(where: { $0.id == id }) else { return }
        releaseSentAnchor()
        let line = lines[index]
        let kind: TranscriptDocument.Block.Kind
        if line.operation != nil {
            kind = .tool
            rendered = []
        } else {
            kind = query.isEmpty && line.role == "user" && !line.images.isEmpty ? .media : .body
        }
        reading[conversation] = Anchor(id: id, kind: kind, offset: 0)
        dirty = true
        needsLayout = true
        layoutSubtreeIfNeeded()
        guard !query.isEmpty else { return }
        var remaining = occurrence
        for block in document.blocks where block.id == id && block.isText {
            let row = document.attributedString().attributedSubstring(from: block.range)
            let search = PromptChips.SearchProjection(row.withTableTabs)
            let visible = search.text.string as NSString
            var range = NSRange(location: 0, length: visible.length)
            while range.length > 0 {
                let found = visible.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], range: range)
                guard found.location != NSNotFound else { break }
                if remaining == 0 {
                    let original = search.original(found)
                    let selection = NSRange(location: block.range.location + original.location, length: original.length)
                    document.setSelectedRange(selection)
                    document.scrollRangeToVisible(selection)
                    return
                } else {
                    remaining -= 1
                    let next = NSMaxRange(visible.paragraphRange(for: found))
                    guard next < visible.length else { break }
                    range = NSRange(location: next, length: visible.length - next)
                }
            }
        }
    }

    func returnToTail() {
        releaseSentAnchor()
        if let conversation { reading[conversation] = nil }
        document.setSelectedRange(NSRange(location: 0, length: 0))
        dirty = true
        needsLayout = true
        layoutSubtreeIfNeeded()
    }

    private func move(to fraction: CGFloat) {
        releaseSentAnchor()
        if lines.count > Self.capacity {
            if fraction >= 1 { returnToTail() }
            else { reveal(lines[Int(fraction * CGFloat(lines.count - 1))].id) }
            return
        }
        pane.contentView.scroll(to: NSPoint(x: 0, y: limit * fraction))
        pane.reflectScrolledClipView(pane.contentView)
    }

    private func locateFirstBlock() {
        guard !rebuilding else { return }
        let visible = pane.documentVisibleRect
        let blocks = document.blocks
        if orderedBlocks {
            let top = min(visible.minY, pane.contentView.bounds.minY)
            firstBlock = min(firstBlock, blocks.count)
            while firstBlock > 0 && blocks[firstBlock - 1].frame.maxY >= top { firstBlock -= 1 }
            while firstBlock < blocks.count && blocks[firstBlock].frame.maxY < top { firstBlock += 1 }
        } else { firstBlock = 0 }
    }

    private func updateRail(at y: CGFloat) {
        rail.isHidden = limit <= 1 || rail.bounds.height < 12
        guard !rail.isHidden else { return }
        let height = min(rail.bounds.height, max(24, rail.bounds.height * pane.contentSize.height / document.frame.height))
        let fraction = (CGFloat(visibleRows.lowerBound) + y / limit * CGFloat(visibleRows.count)) /
            CGFloat(max(1, lines.count))
        rail.thumb.place(4, fraction * (rail.bounds.height - height), 5, height)
    }

    private func positionChanged(retaining saved: Anchor? = nil) {
        guard !rebuilding && !dirty else { return }
        locateFirstBlock()
        onReadingLayout?()
        let y = pane.contentView.bounds.minY
        let atLast = visibleRows.upperBound == lines.count
        let bottom = atLast && limit - y <= 5
        if jump.isHidden && !bottom && theme.animatesControls {
            let rise = CABasicAnimation(keyPath: "transform.translation.y")
            rise.fromValue = 8
            rise.toValue = 0
            rise.duration = 0.15
            rise.timingFunction = CAMediaTimingFunction(name: .easeOut)
            jump.layer?.add(rise, forKey: "rise")
        }
        jump.isHidden = bottom
        updateRail(at: y)
        if sendTravel != nil { return }
        guard let conversation, !lines.isEmpty else { return }
        if !bottom, let block = document.blocks[firstBlock...].first(where: { $0.kind != .earlier && $0.frame.maxY >= y }) {
            if let saved, saved.character != nil, saved.id == block.id, saved.kind == block.kind {
                reading[conversation] = saved
            } else {
                reading[conversation] = anchor(at: y, in: block)
            }
            if limit > 10 && ((y < 5 && visibleRows.lowerBound > 0) || (limit - y < 5 && !atLast)) {
                dirty = true
                needsLayout = true
            }
        } else {
            reading[conversation] = nil
        }
    }
}
