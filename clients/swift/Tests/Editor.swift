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

    static func editorSize(_ body: Workspace) throws -> [Int] {
        let input = try start(body, text: "")
        try checkEditorEmphasis(body)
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
            try check(actual > initial && actual <= min(256, floor(Double(height) * 0.26)), "editor height \(actual)")
            input.scrollRangeToVisible(input.selectedRange())
            try check(input.visibleRect.minY > 0 && input.visibleRect.maxY >= input.bounds.maxY - 6, "last line not visible")
            body.editor.replace("")
            body.layoutSubtreeIfNeeded()
            try check(scroll.contentSize.height == initial && input.visibleRect.minY == 0, "empty draft scrolled")
            widths.append(Int(body.bounds.width))
        }
        return widths
    }

    private static func checkEditorEmphasis(_ body: Workspace) throws {
        let editor = body.editor, send = editor.send
        func buttonFill() throws -> NSColor {
            let area = NSRect(x: 5, y: send.bounds.midY, width: 1, height: 1)
            guard let pixels = send.bitmapImageRepForCachingDisplay(in: area) else {
                throw InspectionFailure("missing send surface")
            }
            send.cacheDisplay(in: area, to: pixels)
            guard let c = pixels.colorAt(x: 0, y: 0)?.usingColorSpace(.sRGB), c.alphaComponent > 0.5
            else { throw InspectionFailure("invisible send surface") }
            return c
        }
        let original = body.look.options.theme.mode
        defer { body.look.setTheme(original) }
        for mode in [DesktopTheme.Mode.dark, .light] {
            body.look.setTheme(mode)
            body.layoutSubtreeIfNeeded()
            let empty = try buttonFill()
            editor.replace("发送")
            let active = try buttonFill()
            try check(send.isEnabled && contrast(active, empty) >= 3, "send emphasis \(mode) \(empty), \(active)")
            editor.replace("")
            let reset = try buttonFill()
            try check(!send.isEnabled && reset == empty, "clearing draft left active send color")
            guard let tray = editor.subviews.compactMap({ $0 as? Panel }).first(where: { !$0.embedded && !$0.isHidden }),
                  let layer = tray.layer, let window = body.window else { throw InspectionFailure("missing tray") }
            try check(window.makeFirstResponder(nil), "resign input")
            let resting = layer.shadowOpacity
            try check(window.makeFirstResponder(editor.input) && tray.focused && layer.shadowOpacity > resting &&
                      layer.shadowColor == body.look.palette.accent.cgColor && layer.borderWidth > 0,
                      "editor shadow did not distinguish keyboard focus")
            let middle = CGPoint(x: tray.bounds.midX, y: tray.bounds.midY)
            try check(layer.shadowPath?.contains(middle) == !body.look.usesGlass, "editor shadow ignores material")
        }
        var readOnly = try state()
        readOnly.selected = "只读"
        readOnly.rights = .observe
        body.update(readOnly)
        try check(editor.bar.rootView.choose == nil && editor.bar.rootView.model == "loopback", "model button in read-only conversation")
        body.update(try state())
        try check(editor.bar.rootView.choose != nil && body.window?.makeFirstResponder(editor.input) == true, "model or focus lost")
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
        try check(abs(history.search.frame.midY - 25) <= 0.5 && history.search.focusRingType == .none &&
                  abs(history.search.frame.height - history.search.intrinsicContentSize.height) <= 1,
                  "history field retained the overlapping title and system focus bezel")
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
        try check(body.handle(key(40, "k", .command)), "switcher")
        try query("乙")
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
