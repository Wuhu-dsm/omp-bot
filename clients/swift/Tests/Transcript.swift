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
    let effects = reader.view.subviews.compactMap { $0 as? NSVisualEffectView }
    if !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
       !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast {
        guard let glass = effects.first, !glass.isHidden, let mask = (glass.layer?.mask as? CAShapeLayer)?.path,
              mask.contains(glass.convert(try reader.point("用户提问", atEnd: false), from: nil)),
              !mask.contains(glass.convert(try reader.point("第一段", atEnd: false), from: nil))
        else { throw ReadingFailure("glass missing or covering reply") }
    }
    theme.toggleTransparency()
    reader.view.apply()
    reader.view.layoutSubtreeIfNeeded()
    guard effects.allSatisfy(\.isHidden) else { throw ReadingFailure("glass ignored transparency setting") }
    return ["forward": forward, "backward": backward, "expanded": expanded, "collapsed": collapsed]
}

@MainActor
func inspectScrolling(_ theme: DesktopAppearance) throws -> [String: Any] {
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
    let anchor = try reader.point("消息 5", atEnd: false).y
    guard !atTail(), anchor > 0, anchor < reader.view.frame.height, !rail.isHidden
    else { throw ReadingFailure("scrollbar failed to reveal the anchor") }
    reader.view.render(lines, conversation: "a", streamingID: nil, awaiting: true)
    reader.view.layoutSubtreeIfNeeded()
    try check(try reader.point("消息 5", atEnd: false).y == anchor && !jump.isHidden, "waiting moved reader")
    lines.append(.init(id: "later", role: "assistant", text: "下一轮回答", thinking: nil))
    reader.show(lines)
    let anchored = try reader.point("消息 5", atEnd: false).y == anchor && !jump.isHidden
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
