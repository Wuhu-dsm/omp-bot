import SwiftUI
import AppKit
import OmpClient

extension ShellChecks {
    private static func start(_ body: Workspace, text: String) throws -> InputText {
        body.update(try state())
        body.editor.replace(text)
        body.layoutSubtreeIfNeeded()
        let input = body.editor.input
        try check(body.window?.makeFirstResponder(input) == true, "editor did not gain focus")
        return input
    }

    static func editing(_ body: Workspace) throws -> [String] {
        let input = try start(body, text: "甲👩🏽‍💻乙甲")
        func press(_ code: UInt16, _ text: String, _ flags: NSEvent.ModifierFlags = .control) {
            let event = key(code, text, flags)
            if !body.handle(event) { input.keyDown(with: event) }
        }
        func type(_ text: String) {
            input.insertText(text, replacementRange: input.selectedRange())
        }
        input.setSelectedRange(.init(location: 0, length: 0))
        press(30, "]")
        type("甲")
        try check(input.selectedRange().location == "甲👩🏽‍💻乙".utf16.count, "forward jump")
        press(30, "]", [.control, .option])
        type("甲")
        try check(input.selectedRange().location == 0 && input.string == "甲👩🏽‍💻乙甲", "reverse jump")
        press(3, "f")
        press(3, "f")
        try check(input.selectedRange().location == "甲👩🏽‍💻".utf16.count, "split emoji")
        input.setSelectedRange(.init(location: 1, length: 0))
        press(2, "d")
        try check(input.string == "甲乙甲", "partial emoji deletion")
        input.setSelectedRange(.init(location: 1, length: 2))
        press(13, "w")
        type(" alpha beta")
        press(13, "w")
        press(13, "w")
        try check(input.string == "甲 ", "word cuts")
        press(16, "y")
        let first = input.string
        press(16, "y", .option)
        let second = input.string
        // Synthetic key events share a run loop turn. Finish the group the window normally closes between events.
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.001))
        press(16, "y", .option)
        press(6, "z")
        try check(input.string == second, "undo rotation \(input.string) expected \(second)")
        press(6, "z", [.control, .shift])
        try check(input.string == first, "redo rotation")
        press(38, "j")
        type("测试")
        press(115, "\u{f729}", [])
        try check(input.selectedRange().location == first.utf16.count + 1, "home after newline")
        var sent = 0
        body.editor.onSubmit = { _ in sent += 1 }
        for confirm in [false, true] {
            input.setMarkedText("shuru", selectedRange: .init(location: 5, length: 0), replacementRange: input.selectedRange())
            try check(!body.handle(key(15, "r", .control)) && !body.handle(key(36, "\r")), "stole IME key")
            if confirm { input.insertText("输入", replacementRange: input.markedRange()) }
            else {
                input.endComposition()
                try check(input.string == first + "\n测试", "IME cancel")
            }
        }
        try check(sent == 0, "submit during composition")
        return [first, second, input.string]
    }

    static func recall(_ body: Workspace) throws -> [String] {
        let input = try start(body, text: "草稿 abc")
        let esc = key(53, "\u{1b}")
        try check(body.handle(key(40, "k", .control)) && input.string == "草稿 abc", "switcher cut draft")
        try check(body.handle(esc), "switcher close")
        return try recallPrompts(body, input: input)
    }

    static func editorSize(_ body: Workspace, keyWindow: Bool = true) throws -> [Int] {
        let input = try start(body, text: "")
        try checkEditorEmphasis(body)
        try checkComposerTools(body, keyWindow: keyWindow)
        guard let scroll = input.enclosingScrollView else { throw InspectionFailure("scroll host") }
        var widths = [Int]()
        for (width, height) in [(1280, 900), (640, 480)] {
            resize(body, width, height)
            let initial = scroll.contentSize.height
            for row in 1...13 {
                input.insertText((row == 1 ? "" : "\n") + "编辑 \(row)", replacementRange: input.selectedRange())
                body.layoutSubtreeIfNeeded()
            }
            let actual = scroll.contentSize.height
            let cap = min(192, floor(CGFloat(height) * (height < 586 ? 0.15 : 0.24)))
            try check(initial == 32 && actual > initial && actual <= cap && body.editor.frame.height == 80 + actual,
                      "editor height \(actual) in \(body.editor.frame)")
            input.scrollRangeToVisible(input.selectedRange())
            try check(input.visibleRect.minY > 0 && input.visibleRect.maxY >= input.bounds.maxY - 6, "last line not visible")
            let tail = input.selectedRange(), viewport = scroll.documentVisibleRect
            try check(body.window?.makeFirstResponder(nil) == true, "blur multiline")
            body.layoutSubtreeIfNeeded()
            try check(scroll.contentSize.height == actual && abs(scroll.documentVisibleRect.minY - viewport.minY) <= 1 &&
                      body.editor.bar.frame.height == 32, "blur collapsed or scrolled a multiline draft")
            try check(body.window?.makeFirstResponder(input) == true, "refocus multiline")
            body.layoutSubtreeIfNeeded()
            try check(input.selectedRange() == tail && input.visibleRect.maxY >= input.bounds.maxY - 6,
                      "focus lost the draft insertion point")
            body.editor.replace("")
            body.layoutSubtreeIfNeeded()
            try check(scroll.contentSize.height == initial && input.visibleRect.minY == 0, "empty draft scrolled")
            widths.append(Int(body.bounds.width))
        }
        return widths
    }

    private static func checkEditorEmphasis(_ body: Workspace) throws {
        let editor = body.editor, send = editor.send
        let motion = body.look.motion
        if motion { body.look.toggleMotion() }
        defer { if motion { body.look.toggleMotion() } }
        let original = body.look.options.theme.mode
        defer { body.look.setTheme(original) }
        for mode in [DesktopTheme.Mode.dark, .light] {
            body.look.setTheme(mode)
            body.layoutSubtreeIfNeeded()
            let palette = body.look.palette
            try check(editor.sendVisible && !send.isEnabled && editor.sendPresentation == .send,
                      "empty draft has a send action")
            editor.replace("发送")
            body.layoutSubtreeIfNeeded()
            let active = try sampleColor(in: send, at: NSPoint(x: 5, y: send.bounds.midY))
            try check(send.isEnabled && editor.sendVisible && editor.sendPresentation == .send &&
                      send.bounds.size == NSSize(width: 32, height: 32), "missing or undersized send")
            try check(active.matches(palette.userBubble) && contrast(palette.sendForeground, active) >= 4.5,
                      "send emphasis \(mode) \(active)")
            editor.replace("")
            body.layoutSubtreeIfNeeded()
            try check(!send.isEnabled && editor.sendVisible && editor.sendPresentation == .send,
                      "clearing draft left active send control")
            guard let tray = editor.subviews.compactMap({ $0 as? Panel }).first(where: { !$0.embedded && !$0.isHidden }),
                  let layer = tray.layer, let window = body.window else { throw InspectionFailure("missing tray") }
            try check(window.makeFirstResponder(nil), "resign input")
            body.layoutSubtreeIfNeeded()
            let resting = layer.borderWidth
            try check(!tray.focused && resting == (palette.highContrast ? 1.5 : 0), "editor kept focus after blur")
            let idle = editor.frame
            try check(idle.height == 112 && tray.frame == editor.bounds && tray.radius == 26 &&
                      editor.bar.frame.maxY == editor.bounds.height - 13 && !editor.bar.isHiddenOrHasHiddenAncestor,
                      "blurred draft must retain its 112 pt two-row tray: \(tray.frame)")
            try check(window.makeFirstResponder(editor.input) && tray.focused &&
                      editor.input.insertionPointColor == palette.ink, "editor did not restore its caret")
            body.layoutSubtreeIfNeeded()
            try check(editor.frame == idle && tray.frame == editor.bounds && tray.radius == 26 &&
                      editor.bar.frame.maxY == editor.bounds.height - 13 && !editor.bar.isHiddenOrHasHiddenAncestor,
                      "focus moved the draft or its controls: \(tray.frame)")
            let width: CGFloat = palette.highContrast ? 3 : 0
            try check(layer.borderWidth == width && layer.borderColor == palette.ink.cgColor,
                      "editor focus stroke \(layer.borderWidth), expected \(width)")
            for cast in [tray.ambient, tray.contact] {
                try check(cast.shadowPath?.contains(CGPoint(x: tray.bounds.midX, y: tray.bounds.midY)) == true &&
                          cast.superlayer === layer && !layer.masksToBounds && cast.shadowOffset.height == 2 &&
                          (palette.highContrast ? cast.shadowOpacity == 0 : cast.shadowOpacity > 0),
                          "tray shadow detached, clipped, reversed or missing")
            }
        }
        var readOnly = try state()
        readOnly.selected = "只读"
        readOnly.rights = .observe
        body.update(readOnly)
        try check(editor.bar.rootView.choose == nil && editor.bar.rootView.model == "loopback", "model button in read-only conversation")
        body.update(try state())
        try check(editor.bar.rootView.choose != nil && body.window?.makeFirstResponder(editor.input) == true, "model or focus lost")
    }

    // The offscreen host exposes just the container by default. Render the
    // same tool row with accessibility enabled to measure the SwiftUI buttons.
    static func checkPinnedControls(_ editor: Composer) throws {
        let bar = editor.bar
        let plus = editor.addFile.convert(editor.addFile.bounds, to: bar)
        let send = editor.send.convert(editor.send.bounds, to: bar)
        let rect = NSRect(x: 0, y: 0, width: send.minX - plus.maxX - 8, height: 32)
        let window = NSWindow(contentRect: rect, styleMask: .borderless, backing: .buffered, defer: false)
        let row = NSHostingView(rootView: bar.rootView.toolRow(for: bar.bounds.width)
            .environment(\.accessibilityEnabled, true))
        row.matchContainer()
        window.contentView = row
        row.layoutSubtreeIfNeeded()
        let frame = row.accessibilityFrame()
        let names = ["composer.model", "composer.permission", "composer.context", "系统听写"]
        let boxes = try names.map { name -> NSRect in
            guard let item = panelControl(in: row, named: name), let box = item.accessibilityFrame?() else {
                throw InspectionFailure("missing pinned control \(name)")
            }
            return box
        }
        var x = frame.minX
        for (index, box) in boxes.enumerated() {
            try check(box.minX >= x - 1 && box.width >= 30 && abs(box.midY - frame.midY) <= 1 &&
                      box.height >= 30, "misaligned \(names[index]) \(box), previous edge \(x)")
            x = box.maxX
        }
        try check(abs(boxes[0].minX - frame.minX) <= 1 && boxes[1].minX > frame.midX && abs(x - frame.maxX) <= 1,
                  "lost toolbar grouping \(frame) \(boxes)")
    }

    static func checkFloatingHeader(_ view: Workspace) throws {
        let plus = view.editor.addFile, avatar = view.cat, shadow = view.portraitShadow
        try check(plus.menu == nil && plus.isEnabled && plus.pointer == .pointingHand, "attachment action is not direct")
        var chat = try state()
        chat.selected = "会话"
        chat.rights = .edit
        view.update(chat)
        resize(view, 1250, 720)
        let name = view.nameplate, more = view.strip.more, theme = view.rail.theme
        for mode: DesktopTheme.Mode in [.light, .dark] {
            view.look.setTheme(mode)
            view.layoutSubtreeIfNeeded()
            let p = view.look.palette
            try check(!name.isHidden && !shadow.isHidden && shadow.frame == avatar.frame && shadow.passesClicks &&
                      avatar.layer?.masksToBounds == true && name.frame.minY == avatar.frame.maxY - 4,
                      "portrait and label no longer form an overlapping pair")
            try check(name.colors(p).fill.matches(p.profile) && more.colors(p).fill.matches(p.composer) &&
                      theme.colors(p).fill.matches(.clear), "floating surfaces lost the selected palette")
            try check(avatar.layer?.borderWidth == (p.highContrast ? 1.5 : 0) &&
                      avatar.layer?.backgroundColor.flatMap { NSColor(cgColor: $0) }?.matches(p.dark ? .black : .white) == true,
                      "conversation avatar gained a warm rim")
            for item: NSView in [shadow, name, more] {
                guard let layer = item.layer else { throw InspectionFailure("missing floating layer") }
                try check(!layer.masksToBounds && layer.shadowPath?.boundingBox == item.bounds &&
                          (layer.shadowOpacity > 0) == !p.highContrast, "clipped or absent shadow for \(item)")
            }
            if !p.dark && !p.highContrast {
                // A valid shadow path alone can leave the edge entirely unpainted.
                view.displayIfNeeded()
                let box = NSRect(x: avatar.frame.midX, y: avatar.frame.midY - 8, width: 120, height: 16)
                let image = try captureSRGB(in: view, rect: box)
                let y = image.pixelsHigh / 2
                guard let near = image.sampledSRGB(x: image.pixelsWide / 4, y: y),
                      let far = image.sampledSRGB(x: image.pixelsWide - 1, y: y) else {
                    throw InspectionFailure("missing portrait samples")
                }
                try check(near.rgba.x + 0.01 < far.rgba.x, "no visible shadow outside the portrait")
            }
            for button: MotionButton in [name, more, theme, plus] {
                try check(button.pointer == .pointingHand && button.trackingAreas.contains {
                    $0.owner === button && $0.options.contains(.cursorUpdate)
                }, "missing hover cursor for \(button)")
            }
        }
        theme.isEnabled = false
        try check(theme.pointer == .arrow, "disabled button kept its hand cursor")
        theme.isEnabled = true
        view.update(try state())
        view.layoutSubtreeIfNeeded()
        try check(shadow.isHidden && name.isHidden && avatar.headerProgress == 0, "header leaked into welcome")
    }

    private static func checkComposerTools(_ body: Workspace, keyWindow: Bool) throws {
        let editor = body.editor, input = editor.input
        guard let window = body.window else { throw InspectionFailure("editor has no window") }
        let original = editor.startDictation
        defer { editor.startDictation = original }
        let range = NSRange(location: 1, length: 1)
        var requests = 0, insertion = NSRange()
        editor.startDictation = {
            requests += 1
            if window.firstResponder === input { insertion = input.selectedRange() }
            return false
        }
        let esc = key(53, "\u{1b}")
        editor.replace("甲乙丙")
        input.setSelectedRange(range)
        body.layoutSubtreeIfNeeded()
        try checkPinnedControls(editor)
        let idle = editor.frame
        let permission = editor.permission
        defer { editor.permission = permission }
        try check(input.accessibilityLabel() == "想让年糕做点什么？", "idle draft uses a generic placeholder")
        editor.permission = .reported(.automatic)
        try check(editor.bar.rootView.permission.title == "免确认", "SDK automatic mode was not localized")
        if keyWindow {
            try check(body.handle(key(48, "\t")) && window.firstResponder === editor && editor.toolFocus == .model,
                      "Tab did not move focus to the model")
            try check(body.handle(key(124, "\u{f703}")) && body.handle(key(123, "\u{f702}")) &&
                      body.handle(esc) && editor.toolFocus == nil && window.firstResponder === input &&
                      input.selectedRange() == range, "arrow navigation or Escape lost the selection")
            try check(body.handle(key(48, "\t")) && body.handle(key(48, "\t")) &&
                      editor.toolFocus == .permission && body.handle(key(36, "\r")) &&
                      body.composerPopup?.kind == .permission, "keyboard could not inspect the permission")
            try check(body.handle(esc) && body.composerPopup == nil && window.firstResponder === input &&
                      input.selectedRange() == range && input.string == "甲乙丙" && editor.frame == idle,
                      "permission popup changed the draft, focus, or height")
            try check(body.handle(key(48, "\t")) && body.handle(key(48, "\t")) && body.handle(key(48, "\t")) &&
                      editor.toolFocus == .context && body.handle(key(36, "\r")) && editor.usage.isPresented && editor.usage.section == .context,
                      "keyboard focus did not open context")
            try check(body.handle(esc) && !editor.usage.isPresented && window.firstResponder === input &&
                      input.selectedRange() == range && input.string == "甲乙丙", "context lost draft or selection")
        }
        ComposerPopover.show(for: editor, in: body)
        body.layoutSubtreeIfNeeded()
        guard let info = body.composerPopup else { throw InspectionFailure("dictation guidance missing") }
        try check(body.bounds.contains(info.panel.frame) && editor.frame == idle && editor.toolFocus == nil &&
                  window.firstResponder === info && body.backdrop.coveredByPanel,
                  "dictation guidance changed editor geometry or let clicks through")
        editor.bar.rootView.onSpeak()
        try check(requests == 0 && body.handle(esc) && body.composerPopup == nil &&
                  window.firstResponder === input && input.selectedRange() == range, "modal lost selection")
        editor.bar.rootView.onSpeak()
        let expected = keyWindow ? 1 : 0
        try check(window.isKeyWindow == keyWindow && requests == expected && input.string == "甲乙丙",
                  "dictation escaped key-window guard")
        if keyWindow {
            body.layoutSubtreeIfNeeded()
            guard let info = body.composerPopup else { throw InspectionFailure("dictation card missing") }
            try check(insertion == range && info.panel.radius == 32 &&
                      info.panel.frame.width == 392 && body.bounds.contains(info.panel.frame) &&
                      info.panel.frame.maxX == editor.convert(editor.bounds, to: info).maxX &&
                      editor.frame == idle && body.handle(esc), "dictation changed placement or selection")
        } else {
            try check(body.composerPopup == nil, "inactive window opened dictation card")
        }
        var fileRequests = 0
        let present = editor.presentFiles
        defer { editor.presentFiles = present }
        editor.presentFiles = { parent, complete in
            if parent === window { fileRequests += 1 }
            complete([])
        }
        resize(body, 640, 480)
        editor.addFile.performClick(nil)
        try check(fileRequests == 1 && editor.addFile.menu == nil && body.composerPopup == nil &&
                  input.string == "甲乙丙" && input.selectedRange() == range, "file picker cancellation changed draft")
        ComposerPopover.show(for: editor, in: body)
        body.layoutSubtreeIfNeeded()
        guard let infoFrame = body.composerPopup?.panel.frame else { throw InspectionFailure("missing dictation card") }
        let tray = editor.convert(editor.bounds, to: body)
        try check(infoFrame.minY >= 44 && body.bounds.contains(infoFrame) &&
                  (infoFrame.maxY <= tray.minY - 8 || infoFrame.minY >= tray.maxY + 8),
                  "dictation obscured narrow draft: \(infoFrame) vs \(tray)")
        editor.addFile.performClick(nil)
        try check(fileRequests == 1 && body.handle(esc), "file picker opened through overlay")
        editor.replace("")
        let speak = editor.bar.rootView.onSpeak
        input.setMarkedText("n", selectedRange: NSRange(location: 1, length: 0),
                            replacementRange: NSRange(location: NSNotFound, length: 0))
        speak()
        editor.addFile.performClick(nil)
        try check(fileRequests == 1 && !body.handle(key(48, "\t")) && editor.toolFocus == nil && input.hasMarkedText() && requests == expected,
                  "tools or dictation displaced marked text")
        input.endComposition()
        try check(window.makeFirstResponder(nil), "blur composer")
        speak()
        if keyWindow {
            try check(requests == 2 && body.composerPopup != nil && body.handle(esc) && window.firstResponder === input,
                      "visible microphone did not restore draft focus")
        } else {
            try check(requests == 0 && body.composerPopup == nil, "inactive microphone focused a blurred draft")
        }
        var other = try state()
        other.selected = "另一会话"
        other.rights = .edit
        body.update(other)
        window.makeFirstResponder(input)
        speak()
        try check(requests == 2 * expected && body.composerPopup == nil,
                  "stale microphone targeted a different conversation")
        body.update(try state())
        editor.replace("")
        window.makeFirstResponder(input)
        body.layoutSubtreeIfNeeded()
    }

    static func clipboard(_ body: Workspace) throws -> [String] {
        let input = try start(body, text: "甲🙂\n第二行尾")
        let clip = NSPasteboard.withUniqueName()
        defer { clip.releaseGlobally() }
        input.setSelectedRange(NSRange(location: 1, length: "🙂\n第二行".utf16.count))
        try check(input.writeSelection(to: clip, types: input.writablePasteboardTypes), "cannot copy selection")
        input.delete(nil)
        try check(clip.string(forType: .string) == "🙂\n第二行" && input.string == "甲尾", "clipboard boundaries")
        try check(input.readSelection(from: clip), "cannot restore selection")
        var sent: [String] = []
        body.editor.onSubmit = { sent.append($0) }
        for repeatKey in [false, true, false] { input.keyDown(with: key(36, "\r", repeated: repeatKey)) }
        return sent
    }
}

extension ShellChecks {
    static func recallPrompts(_ body: Workspace, input: InputText) throws -> [String] {
        let esc = key(53, "\u{1b}")
        let enter = key(36, "\r")
        let search = key(15, "r", .control)
        let prompts = (0..<10_000).reversed().map { "历史 \($0)" }
        body.editor.recall.prompts = { prompts.map { .init(text: $0) } }
        func query(_ text: String) throws {
            guard let field = body.shortcuts?.search, let editor = field.currentEditor() as? NSTextView else {
                throw InspectionFailure("search field did not take focus")
            }
            editor.insertText(text, replacementRange: editor.selectedRange())
        }
        try check(body.handle(key(126, "\u{f700}")), "history up")
        let previous = input.string
        try check(body.handle(key(125, "\u{f701}")), "history down")
        let restored = input.string
        input.moveLeftAndModifySelection(nil)
        let range = input.selectedRange()
        try check(body.handle(search), "cannot open history")
        guard let history = body.shortcuts else { throw InspectionFailure("history panel") }
        guard let panel = history.header.superview as? Panel,
              let list = panel.subviews.compactMap({ $0 as? NSHostingView<ShortcutRows> }).first else {
            throw InspectionFailure("missing history rows")
        }
        let frame = panel.frame
        try check(history.header.frame.maxY <= list.frame.minY && list.frame.maxY <= panel.bounds.maxY &&
                  list.rootView.items.count == prompts.count, "history list clipped or truncated to one page")
        for _ in 0..<14 { _ = body.handle(key(125, "")) }
        try check(list.rootView.selected == 14, "could not navigate past the first page of results")
        try check(history.header.frame.height == 64 && abs(history.search.frame.midY - history.header.bounds.midY) <= 0.5 &&
                  history.search.focusRingType == .none &&
                  abs(history.search.frame.height - history.search.intrinsicContentSize.height) <= 1,
                  "history search \(history.search.frame) or focus ring misplaced in \(history.header.frame)")
        try query("历史 0")
        try check(panel.frame == frame && list.rootView.items.count == 1, "history jumped while filtering")
        try check(body.handle(esc) && body.window?.firstResponder === input && input.selectedRange() == range, "focus")
        try check(body.handle(key(122, "\u{f704}")) && body.shortcuts != nil && body.handle(esc), "help")
        input.moveLeftAndModifySelection(nil)
        try check(input.selectedRange() == NSRange(location: 4, length: 2), "reversed selection")
        try check(body.handle(search), "second history")
        try query("历史 0")
        try check(body.handle(enter), "history select")
        let oldest = input.string
        body.editor.replace("首行\n中行\n末行")
        input.setSelectedRange(.init(location: 4, length: 0))
        try check(!body.handle(key(126, "\u{f700}")) && !body.handle(key(125, "\u{f701}")), "stole middle arrows")
        let data = Data(#"[{"id":"1","conversation":"a","seq":1,"state":"completed"},{"id":"2","conversation":"b","seq":2,"state":"completed"}]"#.utf8)
        let runs = try JSONDecoder().decode([Run].self, from: data)
        body.list(runs, titles: ["a":"甲", "b":"乙"])
        var current = ""
        body.sidebar.onSelect = { current = $0 }
        try check(body.handle(key(40, "k", .control)), "control K did not open switcher")
        try check(input.string == "首行\n中行\n末行" && body.handle(esc), "control K edited the draft")
        try check(body.handle(key(40, "k", .command)), "switcher")
        guard let switcher = body.shortcuts, let finder = switcher.header.superview as? Panel,
              let results = finder.subviews.compactMap({ $0 as? NSHostingView<ShortcutRows> }).first else {
            throw InspectionFailure("missing session picker")
        }
        func checkSessions(_ count: Int, height: CGFloat) throws {
            switcher.layoutSubtreeIfNeeded()
            let size = switcher.bounds.size
            let y = (size.height / 4).rounded()
            try check(finder.frame.minY == y && finder.frame.width == min(512, size.width - 24) &&
                      finder.frame.height == min((size.height / 2).rounded(.down), height) && finder.radius == 24,
                      "finder position or content height \(finder.frame), count \(count)")
            try check(results.rootView.items.count == count &&
                      switcher.search.currentEditor() === body.window?.firstResponder &&
                      (finder.subviews.first as? DesktopHost)?.paintedColor?.matches(body.look.palette.stock) == true,
                      "switcher lost the query focus or used the wrong surface")
        }
        try checkSessions(2, height: 208)
        try query("无匹配内容")
        try checkSessions(0, height: 204)
        try check(body.handle(enter) && current.isEmpty && body.shortcuts === switcher,
                  "empty search result switched sessions")
        (switcher.search.currentEditor() as? NSTextView)?.selectAll(nil)
        try query("乙")
        try checkSessions(1, height: 159)
        try check(body.handle(enter), "switch session")
        try check(body.handle(search), "reopen history")
        var b = try state()
        b.selected = "b"
        b.rights = .edit
        body.editor.replace("草稿 B")
        body.update(b)
        try check(body.shortcuts == nil && input.string == "草稿 B", "search survived switch")
        return [previous, restored, oldest, current]
    }
}

extension ShellChecks {
    // NSButton tracks the mouse in a nested event loop until it receives a release.
    @MainActor private final class DuringPress {
        var update: (() -> Void)?
        var up: NSEvent?
        func change() {
            update?()
            update = nil
            if let up { NSApp.postEvent(up, atStart: true) }
        }
    }

    private static func clickSend(_ send: NSButton, during update: (() -> Void)? = nil) throws {
        guard let window = send.window else { throw InspectionFailure("send detached from window") }
        guard !send.isHiddenOrHasHiddenAncestor, send.isEnabled,
              !send.visibleRect.isEmpty else { throw InspectionFailure("send control not mounted") }
        let center = send.convert(NSPoint(x: send.bounds.midX, y: send.bounds.midY), to: nil)
        func event(_ type: NSEvent.EventType) throws -> NSEvent {
            guard let mouse = NSEvent.mouseEvent(with: type, location: center, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0)
            else { throw InspectionFailure("cannot make pointer event") }
            return mouse
        }
        let down = try event(.leftMouseDown), up = try event(.leftMouseUp)
        let probe = DuringPress()
        probe.up = up
        probe.update = update
        let release = Timer(timeInterval: 0.03, repeats: false) { _ in
            MainActor.assumeIsolated { probe.change() }
        }
        RunLoop.main.add(release, forMode: .eventTracking)
        send.mouseDown(with: down)
        release.invalidate()
        try check(probe.update == nil,
                  "no tracking at \(center) in \(window.contentView?.bounds ?? .zero), button \(send.visibleRect)")
    }

    private static func checkActionPress(_ body: Workspace) throws {
        let button = body.strip.more
        try check(button.accessibilityRole() == .button && button.isAccessibilityElement() &&
                  button.isEnabled && !button.isHiddenOrHasHiddenAncestor && !body.backdrop.coveredByPanel,
                  "theme control is not exposed as an available button")
        var count = 0
        let previous = button.perform
        defer {
            button.perform = previous
            button.isEnabled = true
            button.isHidden = false
            body.strip.isHidden = false
            button.setAccessibilityElement(true)
            body.backdrop.coveredByPanel = false
        }
        button.perform = { count += 1 }
        try check(button.accessibilityPerformPress() && count == 1, "AX button did not report one press")
        func blocked(_ state: String) throws {
            let accepted = button.accessibilityPerformPress()
            try check(!accepted && count == 1, "AX press when \(state): accepted \(accepted), count \(count)")
        }
        button.isEnabled = false
        try blocked("disabled")
        button.isEnabled = true
        button.isHidden = true
        try blocked("hidden")
        button.isHidden = false
        body.strip.isHidden = true
        try blocked("ancestor hidden")
        body.strip.isHidden = false
        button.setAccessibilityElement(false)
        try blocked("not accessible")
        button.setAccessibilityElement(true)
        body.backdrop.coveredByPanel = true
        try blocked("panel covered the workspace")
        body.backdrop.coveredByPanel = false
        try check(button.accessibilityPerformPress() && count == 2, "recovered AX button lost or duplicated a press")
    }

    static func checkSendTarget(_ body: Workspace) throws {
        try checkActionPress(body)
        let editor = body.editor, button = editor.send
        let saved = (body.state, editor.input.string, editor.onSubmit, editor.onCancel)
        defer {
            body.update(saved.0)
            editor.replace(saved.1)
            editor.onSubmit = saved.2
            editor.onCancel = saved.3
        }
        var submissions = [String](), stops = 0
        editor.onSubmit = { submissions.append($0) }
        editor.onCancel = { stops += 1 }
        func screen(_ conversation: String, turn: String? = nil) throws -> WorkspaceState {
            var ready = try state()
            ready.selected = conversation
            ready.rights = .edit
            ready.canSend = turn == nil
            if let turn {
                let raw: [String: Any] = ["id": turn, "conversation": conversation, "seq": 1, "state": "running"]
                ready.active = try JSONDecoder().decode(Run.self, from: JSONSerialization.data(withJSONObject: raw))
            }
            return ready
        }
        let a = try screen("a"), b = try screen("b")
        let first = try screen("b", turn: "one"), second = try screen("b", turn: "two")
        body.update(a)
        editor.replace("待发")
        body.layoutSubtreeIfNeeded()
        try clickSend(button) { body.update(b) }
        try check(submissions.isEmpty && stops == 0, "a press sent the draft in another conversation")
        try clickSend(button) { body.update(a); body.update(b) }
        try check(submissions.isEmpty && stops == 0, "returning to the same conversation revived a stale send")
        try clickSend(button) { body.update(b) }
        try check(submissions == ["待发"] && stops == 0, "refreshing the same conversation invalidated send")
        body.update(first)
        body.layoutSubtreeIfNeeded()
        try clickSend(button) { body.update(second) }
        try check(stops == 0, "a stop press interrupted the next run")
        try clickSend(button) { body.update(first); body.update(second) }
        try check(stops == 0, "returning to a run revived a stale stop")
        try clickSend(button) { body.update(second) }
        try check(stops == 1 && submissions == ["待发"], "refreshing the same run lost or duplicated a stop")
    }

    static func checkSendPointer(_ look: DesktopAppearance) throws {
        let moving = look.motion
        if moving { look.toggleMotion() }
        defer { if look.motion != moving { look.toggleMotion() } }
        let window = FocusedWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 148),
                                   styleMask: [.borderless], backing: .buffered, defer: false)
        let editor = Composer(look, workspace: look.directory, branch: "")
        window.contentView = editor
        defer { window.contentView = nil }
        var messages = [String](), stops = 0
        editor.onSubmit = { messages.append($0) }
        editor.onCancel = { stops += 1 }
        let send = editor.send
        func present(_ active: Bool, ready: Bool = true) {
            editor.update(welcome: true, editable: true, ready: ready, active: active, stopping: false,
                          model: "loopback", placeholder: "")
        }
        present(false)
        editor.replace("原稿")
        editor.layoutSubtreeIfNeeded()
        try clickSend(send) { present(true) }
        try check(stops == 0 && messages.isEmpty, "send press became a stop on release")
        try clickSend(send) { present(false) }
        try check(stops == 0 && messages.isEmpty, "stop press became a send on release")
        try clickSend(send) { present(true); present(false) }
        try clickSend(send) { present(false, ready: false); present(false) }
        try check(stops == 0 && messages.isEmpty, "stale press survived an intervening action or disabled state")
        try clickSend(send)
        try check(messages == ["原稿"] && stops == 0, "stable send was lost or duplicated")
        editor.replace("后续")
        if moving { look.toggleMotion() }
        present(true)
        if look.animatesControls {
            try clickSend(send)
            try check(stops == 0 && messages == ["原稿"], "fading send icon accepted a stop click")
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.40))
        }
        try clickSend(send)
        try check(stops == 1 && messages == ["原稿"], "stable stop was lost or duplicated")
        present(false)
        if look.animatesControls {
            try clickSend(send)
            try check(stops == 1 && messages == ["原稿"], "fading stop icon sent a draft")
        }
        editor.input.keyDown(with: key(36, "\r"))
        try check(messages == ["原稿", "后续"] && stops == 1, "cross-fade delayed a keyboard submit")
        present(true)
        let accepted = send.accessibilityPerformPress()
        try check(accepted && stops == 2 && messages == ["原稿", "后续"],
                  "cross-fade AX stop accepted \(accepted), total stops \(stops), submissions \(messages.count)")
    }
}
