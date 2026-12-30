import AppKit

private struct ReadingFailure: Error {
    let reason: String
    init(_ reason: String) { self.reason = reason }
}

@MainActor
private final class Reader {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 808, height: 440),
                          styleMask: [.titled], backing: .buffered, defer: false)
    let view: TranscriptView
    let pane: NSScrollView
    let document: NSTextView
    let copyboard = NSPasteboard.withUniqueName()

    init(_ theme: DesktopAppearance) throws {
        view = TranscriptView(theme, pasteboard: copyboard)
        window.contentView = view
        guard let scroll = view.subviews.compactMap({ $0 as? NSScrollView }).first,
              let text = scroll.documentView as? NSTextView else { throw ReadingFailure("missing text system") }
        pane = scroll
        document = text
    }

    func show(_ lines: [TranscriptLine], in id: String = "a", streamingID: String? = nil) {
        view.render(lines, conversation: id, streamingID: streamingID)
        view.layoutSubtreeIfNeeded()
    }

    func copy() throws -> String {
        copyboard.clearContents()
        guard let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .control,
                                         timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                         context: nil, characters: "\u{3}", charactersIgnoringModifiers: "c",
                                         isARepeat: false, keyCode: 8),
              window.makeFirstResponder(document) else { throw ReadingFailure("selection not focusable") }
        window.sendEvent(key)
        guard let result = copyboard.string(forType: .string) else { throw ReadingFailure("empty selection on Ctrl+C") }
        return result
    }

    func point(_ text: String, atEnd: Bool) throws -> NSPoint {
        let range = (document.string as NSString).range(of: text)
        guard range.location != NSNotFound, let layout = document.layoutManager,
              let container = document.textContainer else { throw ReadingFailure("missing \(text)") }
        let glyphs = layout.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
        let rect = layout.boundingRect(forGlyphRange: glyphs, in: container)
        let origin = document.textContainerOrigin
        let point = NSPoint(x: origin.x + (atEnd ? rect.maxX - 0.5 : rect.minX + 0.5), y: origin.y + rect.midY)
        return document.convert(point, to: nil)
    }

    func event(_ type: NSEvent.EventType, _ point: NSPoint) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                           timestamp: ProcessInfo.processInfo.systemUptime,
                           windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                           clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)!
    }

    func inspectBubble() throws {
        let center = document.convert(try point("问", atEnd: true), from: nil)
        let margin = document.textContainerOrigin.x
        let right = document.frame.width - margin
        guard center.x > right - 24, center.x < right - 10,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { throw ReadingFailure("user alignment") }
        view.cacheDisplay(in: view.bounds, to: rep)
        func alpha(_ dy: CGFloat) -> CGFloat {
            let x = Int((right - 4) * CGFloat(rep.pixelsWide) / view.bounds.width)
            let y = Int((center.y + dy) * CGFloat(rep.pixelsHigh) / view.bounds.height)
            return rep.colorAt(x: x, y: y)?.alphaComponent ?? 0
        }
        guard alpha(0) > 0.5, alpha(-19) < 0.3, alpha(19) < 0.3
        else { throw ReadingFailure("missing or square user bubble") }
    }

    func ink(_ text: String) throws -> CGFloat {
        let from = view.convert(try point(text, atEnd: false), from: nil)
        let to = view.convert(try point(text, atEnd: true), from: nil)
        let box = NSRect(x: from.x + 1, y: from.y - 7, width: to.x - from.x - 2, height: 14).integral
        guard let rep = view.bitmapImageRepForCachingDisplay(in: box) else { throw ReadingFailure("missing glyphs") }
        view.cacheDisplay(in: box, to: rep)
        var maximum: CGFloat = 0
        for y in 0..<rep.pixelsHigh {
            for x in 0..<rep.pixelsWide { maximum = max(maximum, rep.colorAt(x: x, y: y)?.alphaComponent ?? 0) }
        }
        return maximum
    }

    func drag(_ start: NSPoint, _ end: NSPoint) throws -> String {
        document.setSelectedRange(NSRange(location: 0, length: 0))
        NSApp.postEvent(event(.leftMouseUp, end), atStart: true)
        NSApp.postEvent(event(.leftMouseDragged, end), atStart: true)
        document.mouseDown(with: event(.leftMouseDown, start))
        return try copy()
    }
}

@MainActor
func inspectDisclosure(_ theme: DesktopAppearance) throws -> [String: Any] {
    let reader = try Reader(theme)
    defer { reader.copyboard.releaseGlobally() }
    let doc = reader.document
    var lines: [TranscriptLine] = [
        .init(id: "a", role: "user", text: "用户提问", thinking: nil),
        .init(id: "b", role: "assistant", text: "第一段\n第二段", thinking: "摘要甲 🐾"),
        .init(id: "c", role: "assistant", text: "最终回答", thinking: "摘要乙")
    ]
    reader.show(lines)
    try reader.inspectBubble()
    func all() throws -> String {
        reader.view.layoutSubtreeIfNeeded()
        doc.selectAll(nil)
        return try reader.copy()
    }
    let hidden = "用户提问\n\n第一段\n第二段\n\n最终回答"
    let collapsed = try all()
    let controls = doc.subviews.compactMap { $0 as? NSButton }.filter { $0.title == "思考过程" }
    guard collapsed == hidden, controls.count == 2 else { throw ReadingFailure("default disclosure") }
    let top = controls.sorted { $0.frame.minY < $1.frame.minY }[0]
    reader.show(lines)
    guard top.superview === doc, !top.isBordered, top.image != nil,
          top.frame.maxY < doc.convert(try reader.point("第一段", atEnd: false), from: nil).y
    else { throw ReadingFailure("duplicate rebuilt or covered the body") }
    reader.window.setContentSize(.init(width: 808, height: 414))
    reader.view.layoutSubtreeIfNeeded()
    guard top.superview === doc else { throw ReadingFailure("draft growth replaced disclosure control") }
    guard let closed = top.image?.tiffRepresentation else { throw ReadingFailure("missing closed arrow") }
    top.performClick(nil)
    reader.view.layoutSubtreeIfNeeded()
    guard let opened = doc.subviews.compactMap({ $0 as? NSButton }).min(by: { $0.frame.minY < $1.frame.minY }),
          opened.isAccessibilityExpanded(), opened.image?.size == top.image?.size
    else { throw ReadingFailure("open disclosure shifted its title") }
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    guard let initial = opened.image, let first = initial.tiffRepresentation else { throw ReadingFailure("missing first arrow") }
    func horizontal(_ data: Data) throws -> Bool {
        guard let image = NSBitmapImageRep(data: data) else { throw ReadingFailure("unreadable arrow") }
        var ink = CGRect.null
        for y in 0..<image.pixelsHigh {
            for x in 0..<image.pixelsWide where (image.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.25 {
                ink = ink.union(CGRect(x: x, y: y, width: 1, height: 1))
            }
        }
        guard !ink.isNull, ink.width != ink.height else { throw ReadingFailure("indeterminate arrow") }
        return ink.width > ink.height
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.18))
    // An offscreen window may get no timer callback in the first run-loop slice.
    // Only wait for a first redraw if the *same image object* is still installed.
    let deadline = CACurrentMediaTime() + 1
    while !reduced, opened.image === initial, CACurrentMediaTime() < deadline {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01))
    }
    guard let down = opened.image?.tiffRepresentation, down != closed,
          try !horizontal(closed), try horizontal(down) else { throw ReadingFailure("arrow did not turn down") }
    guard (first == down) == reduced else { throw ReadingFailure("unexpected first arrow, reduced \(reduced)") }
    let start = try reader.point("用", atEnd: false)
    let end = try reader.point("答", atEnd: true)
    let forward = try reader.drag(start, end)
    let backward = try reader.drag(end, start)
    let partial = "用户提问\n\n摘要甲 🐾\n\n第一段\n第二段\n\n最终回答"
    guard forward == partial, backward == partial else { throw ReadingFailure("drag \(forward) / \(backward)") }
    reader.view.toggleThinking()
    let expanded = try all()
    guard expanded == "用户提问\n\n摘要甲 🐾\n\n第一段\n第二段\n\n摘要乙\n\n最终回答"
    else { throw ReadingFailure("global expand") }
    reader.view.toggleThinking()
    guard try all() == hidden else { throw ReadingFailure("global collapse") }
    let body = (doc.string as NSString).range(of: "第一段")
    doc.setSelectedRange(body)
    lines[2] = .init(id: "c", role: "assistant", text: "最终回答，继续生成", thinking: "摘要乙")
    reader.show(lines, streamingID: "c")
    let arrival = try reader.ink("继续生成")
    let previous = try reader.ink("最终回答")
    guard arrival > 0, reduced ? arrival > 0.8 : arrival < 0.5, previous > 0.8
    else { throw ReadingFailure("expected only new glyphs to fade, got \(arrival) and \(previous)") }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.28))
    guard try reader.ink("继续生成") > 0.8 else { throw ReadingFailure("stream stayed faded") }
    theme.toggleMotion()
    lines[2] = .init(id: "c", role: "assistant", text: "最终回答，继续生成全文", thinking: "摘要乙")
    reader.show(lines, streamingID: "c")
    guard try reader.ink("全文") > 0.8 else { throw ReadingFailure("paused animation hid text") }
    guard try reader.copy() == "第一段", doc.string.contains("继续生成") else { throw ReadingFailure("stream cleared selection") }
    let blank = NSPoint(x: doc.frame.midX, y: try reader.point("第一段", atEnd: false).y)
    var received: NSPoint?
    reader.view.onBackdrop = { received = $0 }
    NSApp.postEvent(reader.event(.leftMouseUp, blank), atStart: true)
    doc.mouseDown(with: reader.event(.leftMouseDown, blank))
    _ = NSApp.nextEvent(matching: .leftMouseUp, until: .distantPast, inMode: .default, dequeue: true)
    guard received == reader.view.convert(blank, from: nil) else { throw ReadingFailure("backdrop click swallowed") }
    theme.restoreScene()
    reader.view.apply()
    reader.view.layoutSubtreeIfNeeded()
    guard let transcript = doc as? TranscriptDocument else { throw ReadingFailure("missing transcript") }
    func materials() -> [NSView] {
        reader.view.subviews.filter {
            if #available(macOS 26, *) { return $0 is NSGlassEffectView }
            return $0 is NSVisualEffectView
        }
    }
    func inspectGlass() throws {
        let visible = reader.pane.documentVisibleRect
        let rows = transcript.blocks.filter { $0.bubbleWidth > 0 && $0.frame.intersects(visible) }
        let surfaces = materials()
        try check(!rows.isEmpty && surfaces.count == rows.count, "glass count \(surfaces.count) expected \(rows.count)")
        for (row, glass) in zip(rows, surfaces) {
            let expected = reader.view.convert(transcript.bubbleFrame(row), from: doc)
            try check(glass.frame == expected && !glass.isHidden && glass.layer?.borderWidth == 0,
                      "bubble detached from text: \(glass.frame) vs \(expected)")
            if #available(macOS 26, *) {
                let effect = glass as? NSGlassEffectView
                try check(effect?.style == .clear && effect?.cornerRadius == 21, "opaque or square glass")
            } else {
                try check(glass.layer?.cornerRadius == 21, "square backdrop on older macOS")
            }
        }
    }
    if theme.usesGlass {
        try inspectGlass()
        guard let bubble = transcript.blocks.first, let store = doc.textStorage,
              let font = store.attribute(.font, at: bubble.range.location, effectiveRange: nil) as? NSFont else {
            throw ReadingFailure("missing user text")
        }
        try check(font.fontName == "TsangerJinKai02-W04", "user message font")
        let sample = NSRect(x: bubble.frame.midX, y: bubble.frame.minY + 3, width: 1, height: 1)
        guard let rep = doc.bitmapImageRepForCachingDisplay(in: sample) else { throw ReadingFailure("bubble bitmap") }
        doc.cacheDisplay(in: sample, to: rep)
        try check(rep.colorAt(x: 0, y: 0)?.alphaComponent == 0, "extra fill over the glass")
        for message in ["告诉我动能定理公式", "第一行内容\n第二行内容", "第二轮问题"] {
            let prefix = message == "第二轮问题" ? [lines[1]] : []
            reader.show(prefix + [.init(id: "center", role: "user", text: message, thinking: nil)])
            guard let frame = transcript.blocks.last?.frame, let image = doc.bitmapImageRepForCachingDisplay(in: frame)
            else { throw ReadingFailure("missing bubble text") }
            doc.cacheDisplay(in: frame, to: image)
            let rows = (0..<image.pixelsHigh).filter { y in
                (0..<image.pixelsWide).contains { x in (image.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.6 }
            }
            guard let first = rows.first, let last = rows.last else { throw ReadingFailure("empty bubble") }
            let offset = CGFloat(first + last + 1 - image.pixelsHigh) * frame.height / CGFloat(2 * image.pixelsHigh)
            try check(abs(offset) <= 1, "bubble ink offset \(offset) pt at \(reader.view.frame.width) pt")
        }
        let history = (0..<14).flatMap { i in
            [TranscriptLine(id: "q\(i)", role: "user", text: "第\(i)次提问", thinking: nil),
             TranscriptLine(id: "r\(i)", role: "assistant", text: "第一段\n第二段", thinking: nil)]
        }
        reader.show(history)
        try inspectGlass()
        reader.view.reveal("q3")
        try inspectGlass()
        reader.show([
            .init(id: "plain", role: "assistant", text: String(repeating: "正文\n", count: 40), thinking: nil),
            .init(id: "bubble", role: "user", text: "示例", thinking: nil),
            .init(id: "code", role: "assistant", text: "代码 `let`", thinking: nil)
        ], in: "mixed")
        let end = reader.pane.contentView.bounds.origin
        let original = materials()
        guard end.y > 0, original.count == 2, let bubbleRow = transcript.blocks.first(where: { $0.id == "bubble" }),
              let codeRect = transcript.blocks.last?.inlineCode.first else { throw ReadingFailure("missing mixed glass") }
        reader.pane.contentView.scroll(to: .zero)
        reader.pane.reflectScrolledClipView(reader.pane.contentView)
        try check(materials().isEmpty, "offscreen glass still attached")
        reader.pane.contentView.scroll(to: end)
        reader.pane.reflectScrolledClipView(reader.pane.contentView)
        try check(materials().count == 2, "lost glass on reverse scroll")
        for frame in [bubbleRow.frame, codeRect] {
            let expected = reader.view.convert(frame, from: doc)
            guard let surface = original.first(where: { $0.frame == expected }) else {
                throw ReadingFailure("mixed glass detached from text")
            }
            try check(surface.superview === reader.view, "recreated glass on reverse scroll at \(expected)")
        }
        let dense = TranscriptLine(id: "dense", role: "assistant",
                                   text: String(repeating: " `let` ", count: 15), thinking: nil)
        reader.show([dense], in: "dense")
        let crowded = materials()
        try check(crowded.count > 8, "dense code did not exercise the glass limit")
        reader.show([lines[1]], in: "other")
        try check(materials().isEmpty, "ghost bubbles on assistant-only conversation")
        reader.show([dense], in: "dense")
        let retained = crowded.filter { $0.superview === reader.view }
        try check(materials().count == crowded.count && (1...8).contains(retained.count),
                  "unbounded or lost glass reuse: \(retained.count) of \(crowded.count)")
        reader.show(lines)
        try inspectGlass()
    }
    theme.toggleTransparency()
    reader.view.apply()
    reader.view.layoutSubtreeIfNeeded()
    try check(materials().isEmpty, "glass ignored transparency setting")
    try reader.inspectBubble()
    return ["forward": forward, "backward": backward, "expanded": expanded, "collapsed": collapsed]
}

@MainActor
func inspectScrolling(_ theme: DesktopAppearance) async throws -> [String: Any] {
    let reader = try Reader(theme)
    defer { reader.copyboard.releaseGlobally() }
    var earlier = 0
    reader.view.onEarlier = { earlier += 1 }
    reader.view.hasEarlier = true
    let doc = reader.document
    let pane = reader.pane
    let line = TranscriptLine(id: "user", role: "user", text: "显示记录", thinking: nil)
    var lines = [line] + (1...52).map {
        TranscriptLine(id: "reply-\($0)", role: "assistant", text: "消息 \($0)", thinking: nil)
    }
    reader.show(lines)
    guard let jump = reader.view.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "回到底部" })
    else { throw ReadingFailure("missing reader actions") }
    func atTail() -> Bool { abs(pane.documentVisibleRect.maxY - doc.bounds.maxY) <= 1 }
    let initial = pane.documentVisibleRect.minY
    guard initial > 0, atTail(), jump.isHidden
    else { throw ReadingFailure("initial tail \(pane.documentVisibleRect) in \(doc.bounds)") }
    lines.append(.init(id: "stream", role: "assistant", text: "中断前", thinking: nil))
    reader.show(lines)
    lines[lines.count - 1] = .init(id: "stream", role: "assistant", text: "中断前片段", thinking: nil)
    reader.show(lines)
    let follow = pane.documentVisibleRect.minY > initial && atTail() && jump.isHidden
    guard follow else { throw ReadingFailure("missed streamed tail") }
    guard let rail = reader.view.subviews.first(where: { $0.accessibilityRole() == .scrollBar }),
          let thumb = rail.subviews.first, !rail.isHidden, thumb.frame.width > 0, thumb.frame.width <= 8,
          abs(thumb.frame.maxY - rail.bounds.maxY) <= 1 else { throw ReadingFailure("missing thin scrollbar") }
    let grab = NSPoint(x: thumb.frame.midX, y: thumb.frame.midY)
    try check(rail.alphaValue == 0 && reader.view.hitTest(rail.convert(grab, to: reader.view.superview)) !== rail,
              "idle scrollbar visible or intercepting input")
    guard let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
                              wheel1: 35, wheel2: 0, wheel3: 0), let event = NSEvent(cgEvent: wheel) else {
        throw ReadingFailure("cannot create native scroll wheel event")
    }
    let wheelStart = pane.contentView.bounds.minY, height = doc.bounds.height
    // Commit the first layout with the long document already mounted, then deliver input.
    CATransaction.flush()
    try check(abs(doc.bounds.height - height) <= 1, "first layout resized document from \(height) to \(doc.bounds.height)")
    try check(atTail() && !rail.isHidden, "first layout lost the scrollable tail")
    pane.scrollWheel(with: event)
    try check(rail.alphaValue == 1, "native wheel did not reveal the scrollbar")
    try await wait { pane.contentView.bounds.minY <= wheelStart - abs(event.scrollingDeltaY) + 1 }
    try check(abs(doc.bounds.height - height) <= 1, "wheel resized document from \(height) to \(doc.bounds.height)")
    try check(abs(wheelStart - pane.contentView.bounds.minY - abs(event.scrollingDeltaY)) <= 1,
              "wheel offset does not match the pixel event")
    try check(!rail.isHidden && rail.alphaValue == 1 && !jump.isHidden, "wheel lost visible reading controls")
    try check(rail.accessibilityPerformIncrement(), "scrollbar rejected increment")
    try check(!rail.isHidden && rail.alphaValue == 1, "scrollbar hidden after increment")
    try check(atTail() && jump.isHidden, "increment missed tail at \(pane.documentVisibleRect) in \(doc.bounds)")
    let resting = thumb.alphaValue, frame = thumb.frame
    let location = rail.convert(grab, to: nil)
    for type in [NSEvent.EventType.mouseEntered, .mouseExited] {
        guard let event = NSEvent.enterExitEvent(with: type, location: location, modifierFlags: [],
                    timestamp: 0, windowNumber: reader.window.windowNumber, context: nil,
                    eventNumber: 1, trackingNumber: 0, userData: nil) else { throw ReadingFailure("missing rail event") }
        if type == .mouseEntered { rail.mouseEntered(with: event) } else { rail.mouseExited(with: event) }
        try check(type == .mouseEntered ? thumb.alphaValue > resting : thumb.alphaValue == resting,
                  "scrollbar hover missing or stuck")
        try check(thumb.frame == frame && atTail(), "hover moved the scrollbar or its anchor")
    }
    let up = NSPoint(x: grab.x, y: thumb.frame.height / 2 + 32)
    rail.mouseDown(with: reader.event(.leftMouseDown, rail.convert(grab, to: nil)))
    rail.mouseDragged(with: reader.event(.leftMouseDragged, rail.convert(up, to: nil)))
    rail.mouseUp(with: reader.event(.leftMouseUp, rail.convert(up, to: nil)))
    let anchor = try reader.point("消息 5", atEnd: false).y
    let offset = pane.contentView.bounds.minY, anchorID = reader.view.readingID
    guard !atTail(), anchor > 0, anchor < reader.view.frame.height, !rail.isHidden
    else { throw ReadingFailure("scrollbar failed to reveal the anchor") }
    try await Task.sleep(for: .milliseconds(900))
    try check(rail.alphaValue == 0, "idle scrollbar remained visible at \(rail.alphaValue)")
    let settled = pane.contentView.bounds.minY
    try check(reader.view.readingID == anchorID && abs(settled - offset) <= 1,
              "idle scrollbar moved document from \(anchorID ?? "-") at \(offset) to \(reader.view.readingID ?? "-") at \(settled)")
    let settledY = try reader.point("消息 5", atEnd: false).y
    reader.view.render(lines, conversation: "a", streamingID: nil, awaiting: true)
    reader.view.layoutSubtreeIfNeeded()
    try check(try reader.point("消息 5", atEnd: false).y == settledY && !jump.isHidden, "waiting moved reader")
    lines.append(.init(id: "later", role: "assistant", text: "下一轮回答", thinking: nil))
    reader.show(lines)
    let anchored = try reader.point("消息 5", atEnd: false).y == settledY && !jump.isHidden
    guard anchored else { throw ReadingFailure("stream moved reader") }
    pane.contentView.scroll(to: .zero)
    pane.reflectScrolledClipView(pane.contentView)
    let pageAnchor = try reader.point("消息 5", atEnd: false).y
    guard let load = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.title == "加载更早消息" }),
          pane.documentVisibleRect.contains(load.frame) else { throw ReadingFailure("earlier unavailable") }
    load.performClick(nil)
    lines.insert(.init(id: "earlier", role: "assistant", text: "更早一页\n第二行\n第三行", thinking: nil), at: 0)
    reader.view.hasEarlier = false
    reader.show(lines)
    theme.toggleTheme()
    reader.view.apply()
    reader.view.layoutSubtreeIfNeeded()
    theme.toggleTheme()
    reader.view.apply()
    reader.view.layoutSubtreeIfNeeded()
    reader.show([line], in: "b")
    guard rail.isHidden, jump.isHidden else { throw ReadingFailure("scroll controls on a short conversation") }
    reader.show([], in: "a")
    reader.show(lines)
    guard earlier == 1, abs(try reader.point("消息 5", atEnd: false).y - pageAnchor) <= 1, !jump.isHidden
    else { throw ReadingFailure("lost scroll anchor on prepend, theme or session switch") }
    jump.performClick(nil)
    guard atTail(), jump.isHidden else { throw ReadingFailure("jump to bottom") }
    let start = (doc.string as NSString).range(of: "中断前片段").location
    guard start != NSNotFound else { throw ReadingFailure("cancel discarded text") }
    let retained = (doc.string as NSString).substring(from: start)
    guard retained.contains("下一轮回答") else { throw ReadingFailure("cancel discarded text") }
    return ["follow": follow, "anchored": anchored, "jumpHidden": jump.isHidden,
            "retained": retained.trimmingCharacters(in: .newlines), "earlier": earlier]
}

@MainActor
func inspectSentBubble(_ document: TranscriptDocument, animates: Bool) async throws {
    let bubbles = document.blocks.filter { $0.bubbleWidth > 0 }
    guard bubbles.count >= 2, let old = bubbles.first, let sent = bubbles.last else {
        throw InspectionFailure("expected existing and newly sent bubbles")
    }
    func top(_ row: TranscriptDocument.Block) throws -> Int {
        let rect = NSRect(x: floor(row.frame.midX), y: floor(row.frame.minY), width: 1, height: 16)
        guard let rep = document.bitmapImageRepForCachingDisplay(in: rect) else { throw ReadingFailure("bubble bitmap") }
        document.cacheDisplay(in: rect, to: rep)
        guard let pixel = (0..<rep.pixelsHigh).first(where: { (rep.colorAt(x: 0, y: $0)?.alphaComponent ?? 0) > 0.2 })
        else { throw InspectionFailure("bubble was invisible") }
        return pixel
    }
    let history = try top(old), start = try top(sent)
    try check(history <= 2 && (animates ? start > history + 3 : start <= 2), "bubble first frame \(history), \(start)")
    guard animates else { return }
    let end = ContinuousClock.now.advanced(by: .seconds(1))
    var middle = false
    while ContinuousClock.now < end {
        try await Task.sleep(for: .milliseconds(10))
        let current = try top(sent)
        if current < start && current > 2 { middle = true }
        if current <= 2 && middle { return }
    }
    throw InspectionFailure("outgoing bubble skipped motion or never settled")
}

@MainActor
func inspectCards(_ action: String, _ theme: DesktopAppearance) throws -> Any {
    let reader = try Reader(theme)
    defer { reader.copyboard.releaseGlobally() }
    guard let doc = reader.document as? TranscriptDocument else { throw ReadingFailure("missing transcript") }
    let question = TranscriptLine(id: "ask", role: "user", text: "下一条", thinking: nil)
    func answer(_ text: String) -> TranscriptLine { .init(id: "reply", role: "assistant", text: text, thinking: nil) }
    func point(_ text: String) throws -> NSPoint { doc.convert(try reader.point(text, atEnd: false), from: nil) }
    func pixel(_ point: NSPoint) throws -> NSColor {
        let area = NSRect(x: floor(point.x), y: floor(point.y), width: 1, height: 1)
        guard let rep = doc.bitmapImageRepForCachingDisplay(in: area) else { throw ReadingFailure("missing bitmap") }
        doc.cacheDisplay(in: area, to: rep)
        guard let color = rep.colorAt(x: 0, y: 0)?.usingColorSpace(.sRGB) else { throw ReadingFailure("missing color") }
        return color
    }
    func change(_ scene: String?, _ width: Int = 808) {
        theme.select(scene)
        reader.window.setContentSize(.init(width: width, height: 550))
        reader.view.apply()
        reader.view.layoutSubtreeIfNeeded()
    }
    func checkCardGlass() throws {
        let surfaces = reader.view.subviews.filter {
            if #available(macOS 26, *) { return $0 is NSGlassEffectView }
            return $0 is NSVisualEffectView
        }
        let cards = doc.blocks.compactMap { $0.rich?.cardBounds }.filter { !$0.isNull }
        try check(cards.count == 1 && surfaces.count == (theme.usesGlass ? 1 : 0),
                  "expected a single backing for the visible card")
        if let surface = surfaces.first {
            try check(surface.frame == reader.view.convert(cards[0], from: doc), "card glass detached")
            if #available(macOS 26, *) {
                let effect = surface as? NSGlassEffectView
                try check(effect?.style == .clear && effect?.cornerRadius == 16, "card lost clear glass")
            }
        }
    }
    let literal = "  let x = 1\n    print(x)"
    let fence = "```swift\n" + literal + "\n```"
    let table = "| **姓名** | 年龄 | 科目 | 成绩 |\n|---|---|---|---|\n| 小明 | 15 | 数学 | 92 |\n| 小红同学的名字比较长 | 14 | 物理 | 95 |\n| 小刚 | 16 | 英语 | 88 |"
    switch action {
    case "code-cards":
        reader.show([answer(fence)])
        var copied = [String]()
        for scene in ["wulin", "lujia", "toussaint"] {
            change(scene)
            guard let copy = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "复制代码" }) else {
                throw ReadingFailure("missing code control")
            }
            try checkCardGlass()
            let content = try pixel(.init(x: doc.bounds.midX, y: point("print").y))
            let header = try pixel(.init(x: doc.bounds.midX, y: copy.frame.midY))
            try check(!theme.usesGlass || (0.15...0.20).contains(content.alphaComponent),
                      "unexpected code card wash \(scene) alpha \(content.alphaComponent)")
            try check(header != content && (theme.isDark ? content.redComponent < 0.4 : content.redComponent > 0.7),
                      "flat code surface or stale palette")
            let call = (doc.string as NSString).range(of: "print")
            try check(call.location != NSNotFound, "function lost")
            let foreground = doc.textStorage?.attribute(.foregroundColor, at: call.location, effectiveRange: nil) as? NSColor
            try check(foreground?.rgba == theme.palette.alternate.rgba, "wrong function color \(scene)")
            copy.performClick(nil)
            copied.append(reader.copyboard.string(forType: .string) ?? "")
            let long = String(repeating: literal + " // 保留行尾\n", count: 44) + "  return x"
            reader.show([answer("```swift\n" + long + "\n```")])
            reader.pane.contentView.scroll(to: .zero)
            reader.view.layoutSubtreeIfNeeded()
            guard let action = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "复制代码" }) else {
                throw ReadingFailure("missing long code control")
            }
            reader.copyboard.clearContents()
            action.performClick(nil)
            try check(reader.copyboard.string(forType: .string) == long, "long literal \(scene)")
            reader.show([answer(fence)])
            theme.toggleTransparency()
            change(scene)
            try check(try pixel(.init(x: doc.bounds.midX, y: point("print").y)).alphaComponent > 0.98,
                      "reduced transparency left a hole")
            theme.toggleTransparency()
            change(nil)
            try checkCardGlass()
            try check(try pixel(.init(x: doc.bounds.midX, y: point("print").y)).alphaComponent > 0.98,
                      "plain code surface is translucent")
        }
        return copied
    case "table-cells":
        reader.show([answer(table)])
        for (scene, width) in [("wulin", 344), ("lujia", 640), ("toussaint", 808)] {
            change(scene, width)
            try checkCardGlass()
            let name = try point("小红"), age = try point("14"), subject = try point("物理")
            let heading = try point("年龄")
            try check(abs(name.y - age.y) < 2 && abs(age.y - subject.y) < 2 && abs(age.x - heading.x) < 2,
                      "adjacent column drift at \(width) \(name), \(age), \(subject)")
            if width < 400 {
                let end = try point("较长"), next = try point("小刚")
                try check(end.y > name.y && end.x < age.x && end.y < next.y, "cell failed to wrap")
            }
            let x = doc.textContainerOrigin.x + 6
            let header = try pixel(.init(x: x, y: point("姓名").y))
            let row = try pixel(.init(x: x, y: point("小明").y))
            try check(header.alphaComponent > 0.2 && row.alphaComponent > 0.15 && row != header,
                      "missing header or table material")
        }
        doc.selectAll(nil)
        let cells = try reader.copy()
        reader.show([question, answer("| 列 | 列 |\n|:---|---:|\n| A\\|B | 第二列 |\n| | 尾 |")])
        reader.view.reveal("reply", matching: "列", occurrence: 1)
        try check(doc.selectedRange() == (doc.string as NSString).range(of: "列", options: .backwards),
                  "search navigated to another cell of the first row")
        doc.selectAll(nil)
        return [cells, try reader.copy()]
    case "rich-spacing":
        let reply = TranscriptLine(id: "next", role: "assistant", text: String(repeating: "回答", count: 32), thinking: nil)
        reader.show([answer("上轮回复"), question, reply])
        for (scene, width) in [(Optional("wulin"), 808), ("toussaint", 344), (nil, 640)] {
            change(scene, width)
            guard doc.blocks.count == 3, let area = doc.blocks[1].control as? BubbleActions,
                  let copy = area.subviews.first(where: { $0 is TranscriptCopy }) else {
                throw ReadingFailure("missing copy control")
            }
            let frames = doc.blocks.map(\.frame)
            let before = frames[1].minY - frames[0].maxY, after = frames[2].minY - frames[1].maxY
            try check((28...36).contains(before), "new question too close to last answer: \(before)")
            try check((18...24).contains(after), "answer too far from its question: \(after)")
            let hit = doc.convert(copy.bounds, from: copy)
            try check(hit.height >= 22 && hit.minY >= frames[1].maxY && hit.maxY <= frames[2].minY,
                      "copy crowds first line of answer: \(hit) and \(frames)")
        }
        let svg = #"<svg xmlns="http://www.w3.org/2000/svg" width="140" height="36"><rect width="100" height="25" fill="red"/></svg>"#
        var checked = [String]()
        for (name, text) in [("代码", fence), ("表格", table), ("预览", "```svg\n" + svg + "\n```")] {
            reader.show([answer(text), question])
            for (scene, width) in [("wulin", 808), ("toussaint", 344)] {
                change(scene, width)
                guard let bubble = doc.blocks.last, bubble.bubbleWidth > 0 else { throw ReadingFailure("no bubble") }
                guard let rep = doc.bitmapImageRepForCachingDisplay(in: doc.bounds) else { throw ReadingFailure("no transcript pixels") }
                doc.cacheDisplay(in: doc.bounds, to: rep)
                let x = Int(bubble.frame.midX * CGFloat(rep.pixelsWide) / doc.bounds.width)
                let scale = CGFloat(rep.pixelsHigh) / doc.bounds.height
                var gap = 0
                for y in 1...64 where bubble.frame.minY >= CGFloat(y) {
                    let row = Int((bubble.frame.minY - CGFloat(y)) * scale)
                    if (rep.colorAt(x: x, y: row)?.alphaComponent ?? 0) > 0.15 { break }
                    gap += 1
                }
                try check((14...40).contains(gap), "\(name) gap \(gap) pt before question at \(width)")
            }
            checked.append(name)
        }
        guard let picture = theme.appIcon.tiffRepresentation else { throw ReadingFailure("missing picture") }
        reader.show([.init(id: "media", role: "assistant", text: "", thinking: nil, images: Array(repeating: picture, count: 5)), question])
        guard let image = doc.subviews.compactMap({ $0 as? TranscriptThumbnail }).max(by: { $0.frame.maxX < $1.frame.maxX }),
              image.isEnabled, let bubble = doc.blocks.last, bubble.bubbleWidth > 0 else { throw ReadingFailure("missing gallery") }
        try check((14...40).contains(bubble.frame.minY - image.frame.maxY), "gallery touches question")
        checked.append("图片")
        return checked
    default:
        theme.toggleMotion()
        let literal = "**原文**\n  保留缩进 🐾"
        let lines = [TranscriptLine(id: "one", role: "user", text: "上一条消息", thinking: nil),
                     answer(fence), TranscriptLine(id: "two", role: "user", text: literal, thinking: nil)]
        reader.show(lines)
        let bubbles = doc.blocks.filter { $0.bubbleWidth > 0 }.map(\.frame)
        guard bubbles.count == 2 else { throw ReadingFailure("missing questions") }
        let selection = (doc.string as NSString).range(of: "print")
        doc.setSelectedRange(selection)
        func hover(_ index: Int, entering: Bool) throws -> NSButton {
            let rows = doc.blocks.filter { $0.bubbleWidth > 0 }
            guard rows.indices.contains(index) else { throw ReadingFailure("missing bubble") }
            let frame = rows[index].frame
            let position = NSPoint(x: frame.midX, y: frame.midY)
            guard let area = doc.subviews.first(where: { $0.frame.contains(position) && !$0.trackingAreas.isEmpty }),
                  let copy = area.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "复制消息" }),
                  let tracking = area.trackingAreas.first, tracking.options.contains(.mouseEnteredAndExited)
            else { throw ReadingFailure("missing bubble copy tracking") }
            let key = NSEvent.enterExitEvent(with: entering ? .mouseEntered : .mouseExited,
                                             location: doc.convert(position, to: nil), modifierFlags: [], timestamp: 0,
                                             windowNumber: reader.window.windowNumber, context: nil, eventNumber: 1,
                                             trackingNumber: 0, userData: nil)!
            if entering { area.mouseEntered(with: key) } else { area.mouseExited(with: key) }
            let button = doc.convert(copy.bounds, from: copy)
            try check(entering == (!copy.isHidden && copy.alphaValue > 0.9) && copy.image != nil &&
                      copy.accessibilityLabel() == "复制消息", "wrong hover state or label")
            try check(button.minY >= frame.maxY && button.maxX <= frame.maxX + 1 && area.frame.contains(button),
                      "copy not below its bubble or unreachable")
            let hit = area.hitTest(.init(x: button.midX, y: button.midY))
            try check(area.hitTest(position) == nil && (entering ? hit === copy : hit == nil),
                      "copy blocked selection, missed pointer or took hidden clicks")
            return copy
        }
        let previous = try hover(0, entering: false)
        let active = try hover(1, entering: true)
        try check(previous.isHidden || previous.alphaValue < 0.01, "revealed adjacent action")
        reader.show(lines + [.init(id: "tail", role: "assistant", text: "追加", thinking: nil)], streamingID: "tail")
        try check(doc.blocks.filter { $0.bubbleWidth > 0 }.map(\.frame) == bubbles && doc.selectedRange() == selection,
                  "bubble hover reflowed text")
        active.performClick(nil)
        let copied = reader.copyboard.string(forType: .string) ?? ""
        _ = try hover(1, entering: false)
        try check(active.becomeFirstResponder() && active.alphaValue == 1, "invisible keyboard focus")
        try check(active.resignFirstResponder() && active.alphaValue == 0, "copy stayed visible after focus left")
        try hover(0, entering: true).performClick(nil)
        reader.show([question], in: "new")
        try check(previous.window == nil && active.window == nil, "copy action leaked to next conversation")
        let first = reader.copyboard.string(forType: .string) ?? ""
        guard let jump = reader.view.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "回到底部" }),
              let rail = reader.view.subviews.first(where: { $0.accessibilityRole() == .scrollBar }),
              let picture = theme.appIcon.tiffRepresentation
        else { throw ReadingFailure("missing transcript controls") }
        func hit(_ button: NSButton) -> NSView? {
            let center = NSPoint(x: button.bounds.midX, y: button.bounds.midY)
            return reader.view.hitTest(button.convert(center, to: reader.view.superview))
        }
        let filler = String(repeating: "正文\n", count: 32)
        for width: CGFloat in [640, 416, 808, 1100] {
            reader.window.setContentSize(.init(width: width, height: 320))
            let probe = TranscriptLine(id: "ask", role: "user", text: width == 416 ? literal : "问", thinking: nil,
                                       images: width == 416 ? [picture] : [])
            reader.show([answer(filler), probe, .init(id: "tail", role: "assistant", text: filler, thinking: nil)],
                        in: "narrow-\(width)")
            let button = try hover(0, entering: false)
            let target = doc.convert(button.bounds, from: button).midY - jump.frame.midY
            reader.pane.contentView.scroll(to: .init(x: 0, y: target))
            reader.pane.reflectScrolledClipView(reader.pane.contentView)
            let fixed = jump.frame
            _ = try hover(0, entering: true)
            let rect = reader.view.convert(button.bounds, from: button)
            try check(!jump.isHidden && !rail.isHidden && abs(rect.midY - jump.frame.midY) <= 1,
                      "missing scroll fixture at width \(width)")
            let railPoint = reader.view.convert(NSPoint(x: rail.frame.midX, y: rect.midY), to: reader.view.superview)
            try check(hit(button) === button && hit(jump) === jump && reader.view.hitTest(railPoint) !== rail,
                      "blocked root hit at width \(width), copy \(rect), jump \(jump.frame)")
            try check(!rect.intersects(jump.frame) && !rect.intersects(rail.frame) && !jump.frame.intersects(rail.frame),
                      "overlapping transcript actions")
            reader.copyboard.clearContents()
            button.performClick(nil)
            try check(reader.copyboard.string(forType: .string) == probe.text && jump.frame == fixed &&
                      (width < 1100 || fixed.minX == width - 48),
                      "wrong copy or displaced return button")
            jump.performClick(nil)
            try check(jump.isHidden, "failed to return to tail")
        }
        return [copied, first]
    }
}
