import AppKit
import OmpClient

struct InspectionFailure: Error, CustomStringConvertible {
    let description: String
    init(_ text: String, line: Int = #line) { description = "line \(line): \(text)" }
}

@MainActor
func check(_ condition: Bool, _ text: String, line: Int = #line) throws {
    if !condition { throw InspectionFailure(text, line: line) }
}

@MainActor
func key(_ code: UInt16, _ text: String, _ modifiers: NSEvent.ModifierFlags = [], repeated: Bool = false) -> NSEvent {
    NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers, timestamp: 0, windowNumber: 0,
                     context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: repeated, keyCode: code)!
}

@main @MainActor
struct ShellChecks {
    static func main() async {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[1], isDirectory: true)
        let assets = URL(fileURLWithPath: args[3], isDirectory: true)
        do {
            let result: Any
            switch args[2] {
            case "dialogue", "archive", "archive-append", "stream", "feedback", "drain", "request-stop":
                result = try await journey(args[2], root: root, assets: assets)
            default:
                result = try await inspect(args[2], root: root, assets: assets)
            }
            let data = try JSONSerialization.data(withJSONObject: result, options: .sortedKeys)
            FileHandle.standardOutput.write(data)
        } catch {
            FileHandle.standardError.write(Data("检查失败 \(args[2]) \(error)\n".utf8))
            exit(1)
        }
    }

    static func inspect(_ action: String, root: URL, assets: URL) async throws -> Any {
        let defaults = DesktopDefaults(root: root)
        let theme = try DesktopAppearance(directory: assets, defaults: defaults)
        let path = root.appendingPathComponent(String(repeating: "项目与目录", count: 23))
        let body = Workspace(theme, workspace: path, branch: String(repeating: "修复/分支", count: 24))
        let window = AppWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 680),
                               styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.contentView = body
        body.layoutSubtreeIfNeeded()
        switch action {
        case "rails": return try materials(body)
        case "drawer": return try await appearanceDrawer(body)
        case "personal": return try localLaunch(root, body)
        case "guidance": return try guidance(body)
        case "size": return try await size(body)
        case "error": return try errors(body)
        case "drafts": return try drafts(body)
        case "composition": return try composition(body)
        case "disclosure": return try inspectDisclosure(theme)
        case "scroll": return try inspectScrolling(theme)
        case "guard": return try approval(body)
        case "review": return try review(body)
        case "panels": return try await panels(body)
        case "stage": return try await stage(body)
        default: throw InspectionFailure("unknown window check")
        }
    }

    static func state(_ configured: Bool = true) throws -> WorkspaceState {
        var report: [String: Any] = ["configured": configured, "running": false, "active": 0, "stopping": false]
        if configured { report["model"] = "loopback" }
        let data = try JSONSerialization.data(withJSONObject: report)
        let info = try JSONDecoder().decode(ServiceInfo.self, from: data)
        return WorkspaceState(connected: true, service: info, canSend: configured)
    }

    static func resize(_ view: Workspace, _ w: Int, _ h: Int) {
        view.window?.setContentSize(.init(width: w, height: h))
        view.setFrameSize(.init(width: w, height: h))
        view.layoutSubtreeIfNeeded()
    }

    static func guidance(_ view: Workspace) throws -> [String] {
        var submissions = 0
        view.editor.onSubmit = { _ in submissions += 1 }
        try check(view.card.isHidden, "reported missing configuration before connection")
        view.update(try state(false))
        try check(view.editor.model.title == "未配置模型", "missing model label")
        view.editor.replace("还没发的问题")
        var labels: [String] = []
        for _ in 0..<3 {
            guard let button = view.card.buttons.first else { throw InspectionFailure("missing setup action") }
            labels.append(button.title)
            button.performClick(nil)
            view.editor.send.performClick(nil)
        }
        view.look.toggleTheme()
        view.look.restoreScene()
        try check(view.look.hasScenery && view.look.isDark, "appearance blocked")
        try check(view.card.state == .setup(false) && !view.editor.send.isEnabled, "lost dismissed state")
        try check(submissions == 0 && view.editor.input.string == "还没发的问题", "modified draft")
        view.update(try state())
        try check(view.card.isHidden && view.editor.send.isEnabled, "no response to readiness")
        try check(view.editor.model.title == "loopback", "connected model label")
        return labels
    }

    // Offscreen SwiftUI has no AX children. Sample the actual hosting view and
    // exercise the bound commands here. Physical clicks are covered by L3.5.
    static func checkHeading(_ view: Workspace, expanded: Bool) throws {
        let host = view.heading
        host.layoutSubtreeIfNeeded()
        guard !host.isHiddenOrHasHiddenAncestor, host.rootView.expanded == expanded,
              let image = host.bitmapImageRepForCachingDisplay(in: host.bounds)
        else { throw InspectionFailure("missing or stale heading") }
        host.cacheDisplay(in: host.bounds, to: image)
        let scale = CGFloat(image.pixelsWide) / host.bounds.width
        let inkColor = view.look.palette.ink.rgba
        func ink(_ range: Range<Int>, icon: Bool = false) -> Int {
            var count = 0
            for x in range {
                for y in 4..<32 {
                    let u = Int(CGFloat(x) * scale), v = Int(CGFloat(y) * scale)
                    guard let color = image.colorAt(x: u, y: v), color.alphaComponent > 0.85 else { continue }
                    let diff = color.rgba - inkColor
                    if !icon || (diff * diff).sum() < 0.18 { count += 1 }
                }
            }
            return count
        }
        let width = Int(host.bounds.width)
        try check((expanded ? width >= 158 : (120...130).contains(width)), "button spacing \(width)")
        try check(ink(5..<25) > 50 && ink(32..<55) > 50 && ink(63..<83) > 50, "clipped wordmark")
        try check(ink((width - 25)..<(width - 7), icon: true) > 10, "missing sidebar toggle")
        if expanded { try check(ink((width - 57)..<(width - 39), icon: true) > 10, "missing window button") }
        for x in [6, 80, width - 16] + (expanded ? [width - 48] : []) {
            let point = host.convert(NSPoint(x: x, y: 17), to: view.superview)
            let hit = view.hitTest(point)
            try check(hit === host || hit?.isDescendant(of: host) == true, "heading hit at \(x) went to \(String(describing: hit))")
        }
    }

    static func checkPath(_ view: Workspace) throws {
        guard let strip = view.scenery.pickerAnchor?.superview,
              let path = strip.subviews.compactMap({ $0 as? NSTextField }).first,
              !path.isHiddenOrHasHiddenAncestor, path.stringValue.contains("   /   ") else {
            throw InspectionFailure("missing workspace and conversation title")
        }
        if let selected = view.state.selected {
            try check(path.stringValue.hasSuffix("夜雨 \(selected)") && path.toolTip == path.stringValue &&
                      path.lineBreakMode == .byTruncatingMiddle, "long project hid the conversation title")
        }
        let box = path.convert(path.bounds, to: view)
        let expected = view.transcript.isHidden ? view.editor.frame.minX :
            view.transcript.convert(view.transcript.readingRect, to: view).minX
        try check(abs(box.minX - expected) <= 1, "title x \(box.minX) vs content \(expected) at \(view.bounds.width)")
        let controls = [view.heading as NSView] + strip.subviews.filter { $0 is NSButton }
        try check(controls.allSatisfy { !box.intersects($0.convert($0.bounds, to: view)) }
                  && strip.bounds.contains(path.frame) && box.height >= path.intrinsicContentSize.height,
                  "overlapping or clipped title \(box)")
        let below = view.transcript.isHidden ? view.cat : view.transcript as NSView
        try check(box.maxY < below.frame.minY, "title covered content")
    }

    static func size(_ view: Workspace) async throws -> [Int] {
        var homes = 0, windows = 0
        view.onNewWindow = { windows += 1 }
        view.onHome = { homes += 1 }
        view.update(try state(false))
        var widths = [Int]()
        for (w, h) in [(1280, 820), (900, 640), (640, 480)] {
            resize(view, w, h)
            for _ in 0..<2 {
                try checkPath(view)
                let floor = view.status
                try check(floor.frame == NSRect(x: 0, y: h - 30, width: w, height: 30), "status strip")
                try check(floor.layer?.backgroundColor?.alpha == 1 && floor.subviews.count == 2, "strip opacity or controls")
                try check(floor.model.frame.minX == 14 && floor.memory.frame.maxX < CGFloat(w), "strip alignment")
                try check(!view.cat.isHidden && view.cat.frame.height > 50 && view.cat.frame.maxY < view.editor.frame.minY,
                          "cat overlap \(view.cat.frame) / \(view.editor.frame)")
                try check(view.editor.frame.maxY <= view.card.frame.minY && view.card.frame.maxY <= floor.frame.minY,
                          "composer overlap")
                try check(view.sidebar.frame.maxX == (w < 840 ? 0 : 252), "automatic sidebar at \(w): \(view.sidebar.frame)")
                view.toggleInspector()
                view.layoutSubtreeIfNeeded()
            }
            try check(view.handle(key(11, "b", .control)), "Ctrl+B")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.frame.maxX == (w < 840 ? 252 : 0), "sidebar toggle")
            if w >= 840 { try checkPath(view) }
            try checkHeading(view, expanded: w < 840)
            view.heading.rootView.toggleSidebar()
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.isHidden == (w < 840), "toggle action")
            try checkHeading(view, expanded: w >= 840)
            view.heading.rootView.home()
            if w >= 840 { view.heading.rootView.newWindow() }
            widths.append(Int(view.status.bounds.width))
            if w == 1280 { view.look.toggleTheme() } else { view.look.restoreScene() }
        }
        try check(homes == 3 && windows == 2, "heading actions")
        var chat = try state()
        chat.selected = "A"
        chat.rights = .edit
        chat.canSend = false
        view.update(chat)
        view.list([], titles: ["A": "夜雨 A"])
        for scene: String? in [nil, "unity"] {
            view.look.select(scene)
            for width in [1440, 1160, 640] {
                resize(view, width, 800)
                for _ in 0..<2 {
                    try checkPath(view)
                    view.toggleInspector()
                    view.layoutSubtreeIfNeeded()
                }
                if width >= 840 {
                    view.toggleSidebar()
                    view.layoutSubtreeIfNeeded()
                    for full in [false, true, false] {
                        view.setFullScreen(full)
                        view.layoutSubtreeIfNeeded()
                        try checkPath(view)
                    }
                    view.toggleSidebar()
                    view.layoutSubtreeIfNeeded()
                }
            }
        }
        resize(view, 640, 480)
        try checkPath(view)
        try await view.scenery.ready()
        view.scenery.triggerEgg()
        try check(view.handle(key(49, " ")) && !view.look.motion && view.editor.isHiddenOrHasHiddenAncestor,
                  "could not pause Paris")
        chat.approval = .approve(token: "paris", description: "需要确认")
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.card.isHiddenOrHasHiddenAncestor && !view.card.covered && !view.look.motion,
                  "approval hidden by paused Paris")
        try check(view.card.state == chat.approval && view.card.buttons.first?.isEnabled == false,
                  "resumed without approval guard")
        return widths
    }

    static func errors(_ view: Workspace) throws -> [String] {
        view.update(try state())
        resize(view, 640, 480)
        view.error.present(String(repeating: "需要处理的错误", count: 120))
        view.layoutSubtreeIfNeeded()
        let input = view.editor
        let panels = { input.subviews.compactMap { $0 as? Panel }.filter { !$0.isHidden } }
        try check(panels().count == 2 && panels().first?.frame == input.bounds, "missing workspace shell")
        for scenery in [false, true] {
            if scenery { view.look.restoreScene() }
            view.layoutSubtreeIfNeeded()
            guard let editor = panels().last, let layout = input.input.layoutManager,
                  let scroll = input.input.enclosingScrollView else { throw InspectionFailure("editor absent") }
            let edge: CGFloat = scenery ? 3 : 5
            try check(editor.frame.minX == edge && editor.frame.maxX == input.bounds.maxX - edge &&
                      editor.frame.maxY == input.bounds.maxY - edge && editor.frame.minY > input.branch.frame.maxY,
                      "welcome tray flush against editor: \(editor.frame) in \(input.bounds)")
            try check(scroll.contentSize.height >= 27 && abs(input.send.frame.midY - input.model.frame.midY) <= 0.5,
                      "single-line editor and controls out of alignment")
            input.replace(String(repeating: "编辑框\n", count: 20))
            view.layoutSubtreeIfNeeded()
            let line = layout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil)
            try check(input.input.font?.pointSize == (scenery ? 15 : 14) && line.height == (scenery ? 23 : 22),
                      "draft font or line height \(String(describing: input.input.font)) \(line.height)")
            try check(scroll.contentSize.height >= 100 && scroll.contentSize.height <= min(256, floor(view.bounds.height * 0.26)),
                      "long draft covered the conversation")
            resize(view, 1100, 1200)
            try check((180...256).contains(scroll.contentSize.height), "long draft ignored tall viewport cap")
            input.replace("")
            resize(view, 640, 480)
        }
        try check(input.workspace.frame.maxX < input.branch.frame.minX &&
                  input.branch.frame.maxX <= input.bounds.maxX, "long labels")
        try check(!input.send.isEnabled && input.send.pointer == NSCursor.arrow, "disabled cursor")
        try check(view.error.frame.minX == 16 && view.error.frame.maxX == 624 &&
                  view.error.frame.maxY < input.frame.minY, "banner margin")
        view.error.dismiss.performClick(nil)
        try check(view.error.isHidden, "dismiss")
        guard let button = panels().last?.subviews.compactMap({ $0 as? Action }).first(where: {
            $0.accessibilityLabel() == "插入示例提问"
        }), let menu = button.menu, menu.numberOfItems == 3 else { throw InspectionFailure("missing prompt menu") }
        var sent = false
        input.onSubmit = { _ in sent = true }
        input.replace("甲乙丙")
        input.input.setSelectedRange(NSRange(location: 1, length: 1))
        menu.performActionForItem(at: 0)
        let text = "甲" + menu.items[0].title + "丙"
        try check(input.input.string == text && !sent, "example overwrote draft or auto-submitted")
        input.replace("可以发送")
        try check(input.send.isEnabled && input.send.pointer == NSCursor.pointingHand, "enabled cursor")
        var chat = try state()
        chat.selected = "聊天"
        chat.rights = .edit
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(panels().count == 1 && input.workspace.isHidden, "second layer in conversation")
        chat.rights = .observe
        view.update(chat)
        menu.performActionForItem(at: 1)
        try check(!button.isEnabled && input.input.string == "可以发送" && !sent, "read-only example insertion")
        return [String(input.workspace.value.prefix(5)), String(input.branch.value.prefix(5))]
    }

    static func drafts(_ view: Workspace) throws -> [String] {
        var one = Drafts(), two = Drafts()
        one[nil] = "欢迎"
        two[nil] = "第二窗"
        one["A"] = "旧稿"
        one["B"] = "旧问题"
        two["B"] = "独立 B"
        two["A"] = "独立 A"
        guard let a = one.begin("A"), let b = one.begin("B") else { throw InspectionFailure("missing intent") }
        one["A"] = "新稿"
        one["B"] = "新问题"
        one.settle(b, accepted: false)
        one.settle(a, accepted: true)
        one.settle(b, accepted: false)
        var state = try state()
        state.selected = "A"
        state.canSend = false
        view.editor.replace(one["A"])
        view.update(state)
        try check(!view.editor.input.isEditable && view.editor.input.string == "新稿", "lost read-only draft")
        var sent = 0
        view.editor.onSubmit = { _ in sent += 1 }
        state.rights = .edit
        state.canSend = true
        view.update(state)
        try check(view.editor.input.isEditable && sent == 0, "automatic takeover submit")
        return [one["A"], one["B"], one[nil], two[nil], two["B"], two["A"]]
    }

    static func checkPlaceholder(_ view: Workspace) throws {
        let editor = view.editor, input = editor.input
        let clipboard = NSPasteboard.withUniqueName()
        defer { clipboard.releaseGlobally() }
        try check(clipboard.setString("粘贴", forType: .string), "private pasteboard")
        for conversation in ["会话", nil] {
            var page = try state()
            page.selected = conversation
            page.rights = .edit
            view.update(page)
            let hint = conversation == nil ? "输入你的问题…" : "输入后续问题…"
            guard let label = editor.subviews.flatMap(\.subviews).compactMap({ $0 as? NSTextField })
                .first(where: { $0.stringValue == hint }) else { throw InspectionFailure("missing \(hint)") }
            editor.replace("切换的草稿")
            try check(label.isHidden, "prompt covered existing draft")
            editor.replace("")
            try check(!label.isHiddenOrHasHiddenAncestor, "missing empty prompt")
            for marked in ["z", "zhong"] {
                input.setMarkedText(marked, selectedRange: NSRange(location: marked.count, length: 0),
                                    replacementRange: NSRange(location: NSNotFound, length: 0))
                try check(input.hasMarkedText() && input.string == marked, "missing marked input \(marked)")
                try check(label.isHidden, "marked text \(marked) overlapped \(hint)")
                try check(!editor.send.isEnabled, "marked text enabled send")
            }
            input.endComposition()
            try check(input.string.isEmpty && !label.isHidden, "prompt did not return on cancel")
            input.insertText("字", replacementRange: input.selectedRange())
            try check(input.string == "字" && label.isHidden, "prompt overlapped first character")
            input.deleteBackward(nil)
            try check(input.string.isEmpty && !label.isHidden, "prompt did not return on delete")
            try check(input.readSelection(from: clipboard, type: .string) && input.string == "粘贴" && label.isHidden,
                      "prompt overlapped pasted text")
        }
    }

    static func composition(_ view: Workspace) throws -> [String] {
        view.update(try state())
        let editor = view.editor
        let input = editor.input
        var sent: [String] = []
        editor.onSubmit = { sent.append($0) }
        try check(view.window?.makeFirstResponder(input) == true, "text focus")
        try checkPlaceholder(view)
        let middle = NSRange(location: 1, length: 1)
        for cancel in [true, false] {
            editor.replace("甲乙丙")
            input.setSelectedRange(middle)
            for marked in ["z", "zhong"] {
                input.setMarkedText(marked, selectedRange: NSRange(location: marked.count, length: 0),
                                    replacementRange: NSRange(location: NSNotFound, length: 0))
            }
            try check(input.hasMarkedText() && input.string == "甲zhong丙", "composition did not replace selection")
            if cancel { input.endComposition() }
            else { input.insertText("中", replacementRange: input.markedRange()) }
            try check(input.string == (cancel ? "甲乙丙" : "甲中丙") && !input.hasMarkedText() && sent.isEmpty,
                      "composition over selected text: \(input.string)")
        }
        editor.replace("首行")
        view.layoutSubtreeIfNeeded()
        let before = editor.preferredHeight
        input.setMarkedText("pinyin", selectedRange: NSRange(location: 6, length: 0),
                            replacementRange: NSRange(location: NSNotFound, length: 0))
        try check(input.hasMarkedText(), "missing marked text")
        try check(!view.handle(key(53, "\u{1b}")) && !view.handle(key(36, "\r")) &&
                  !view.handle(key(11, "b", .control)), "composer intercepted marked shortcut")
        input.onSubmit?()
        editor.send.performClick(nil)
        try check(sent.isEmpty, "submitted marked text")
        input.endComposition()
        try check(!input.hasMarkedText() && input.string == "首行", "lost draft on cancel")
        input.keyDown(with: key(36, "\r", .shift))
        input.insertText("次行", replacementRange: input.selectedRange())
        view.layoutSubtreeIfNeeded()
        try check(sent.isEmpty && editor.preferredHeight > before, "newline did not grow")
        input.keyDown(with: key(36, "\r"))
        return sent
    }

    static func approval(_ view: Workspace) throws -> [String] {
        let start = ContinuousClock.now
        var actions = [Choice]()
        var values = [String]()
        let card = view.card
        card.onChoice = { actions.append($0) }
        let first = Card.approve(token: "a", description: "bash\nprintf '示例'")
        let second = Card.approve(token: "b", description: "bash\nprintf '重入'")
        card.update(first)
        let old = card.buttons[0]
        card.buttons[1].performClick(nil)
        try check(actions == [.respond(.deny, "a")], "denial delayed")
        card.update(nil)
        card.update(second)
        old.performClick(nil)
        for ms in [499, 500] {
            let allowed = Approval.guardElapsed(visibleSince: start, now: start.advanced(by: .milliseconds(ms)))
            card.update(second, canApprove: allowed)
            let button = card.buttons[0]
            values.append("\(ms) \(button.isEnabled)")
            let before = actions
            _ = card.key(key(36, "\r", .control, repeated: true))
            try check(actions == before, "held shortcut authorized a tool")
            _ = card.key(key(36, "\r"))
            _ = card.key(key(36, "\r", [.control, .shift]))
            _ = card.key(key(36, "\r", .command))
            if allowed { _ = card.key(key(53, "\u{1b}", repeated: true)) }
            try check(actions == before, "unexpected approval shortcut")
            try check(card.key(key(36, "\r", .control)), "shortcut fell through to editor")
            try check(actions.count == before.count + (allowed ? 1 : 0), "approval timing")
            button.performClick(nil)
            card.update(second, canApprove: allowed)
            button.performClick(nil)
        }
        try check(actions == [.respond(.deny, "a"), .respond(.once, "b")], "stale or duplicate approval")
        card.update(nil)
        card.update(.approve(token: "c", description: "需要重新计时"))
        try check(!card.buttons[0].isEnabled, "inherited approval")
        resize(view, 640, 480)
        var ready = try state()
        ready.selected = "C"
        ready.rights = .edit
        ready.approval = first
        ready.canApprove = true
        view.update(ready)
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        let before = actions
        _ = view.handle(key(36, "\r", .control))
        try check(actions == before && !card.buttons[0].isEnabled, "obscured approval still active")
        try check(view.handle(key(53, "\u{1b}")) && actions == before, "hidden rejection")
        view.layoutSubtreeIfNeeded()
        try check(view.sidebar.frame.maxX == 0 && !card.buttons[0].isEnabled, "resumed without guard")
        for appearance in [false, true] {
            view.toggleInspector(appearance: appearance)
            view.layoutSubtreeIfNeeded()
            try check(view.handle(key(53, "\u{1b}")) && actions == before, "drawer Escape refused a tool")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.superview?.subviews.first(where: { $0 is Inspector })?.isHidden == true,
                      "drawer remained open")
        }
        return values
    }

    static func review(_ view: Workspace) throws -> [String] {
        resize(view, 640, 480)
        var state = try state()
        state.selected = "A"
        state.canSend = false
        state.rights = .locked
        view.update(state)
        view.layoutSubtreeIfNeeded()
        let card = view.card
        try check(card.state == .locked && !view.editor.input.isEditable && !view.editor.send.isEnabled,
                  "locked access")
        try check(card.frame.maxY <= view.transcript.frame.minY, "external lock must be a top banner")
        var actions = [Choice]()
        view.onChoice = { actions.append($0) }
        card.buttons[0].performClick(nil)
        state.rights = .observe
        view.update(state)
        card.buttons[0].performClick(nil)
        view.update(state)
        try check(card.state == .observer(true), "lost takeover confirmation")
        card.buttons[0].performClick(nil)
        state.rights = .edit
        let data = try JSONSerialization.data(withJSONObject: ["id": "r", "conversation": "A", "state": "uncertain", "seq": 1])
        state.active = try JSONDecoder().decode(Run.self, from: data)
        view.update(state)
        try check(!view.editor.input.isEditable && !view.editor.send.isEnabled, "uncertain access")
        card.buttons[0].performClick(nil)
        state.review = .review(id: "r", evidence: "核对原文", canRetry: true)
        view.update(state)
        let labels = card.buttons.map(\.title)
        for i in 0...2 { card.buttons[i].performClick(nil) }
        view.update(state)
        try check(card.state == .risk("r") && actions.count == 5, "missing repeat warning")
        let retry = card.buttons[0]
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        retry.performClick(nil)
        retry.perform?()
        try check(actions.count == 5 && !retry.isEnabled, "risk accepted behind overlay")
        view.dismissOverlay()
        view.layoutSubtreeIfNeeded()
        retry.performClick(nil)
        try check(actions == [.refreshLock, .takeover, .inspect("r"), .resolve(.confirm, "r", false),
                              .resolve(.abandon, "r", false), .resolve(.retry, "r", true)], "decision scope")
        state.connected = false
        view.update(state)
        try check(card.isHidden && !view.editor.send.isEnabled && view.editor.input.string.isEmpty, "disconnected")
        try check(view.editor.model.title == "未连接", "disconnected model label")
        return labels
    }

    static func frame(_ view: Workspace, _ message: String, when reached: () -> Bool) async throws {
        let limit = ContinuousClock.now.advanced(by: .seconds(2))
        repeat {
            view.layoutSubtreeIfNeeded()
            if reached() { return }
            try await Task.sleep(for: .milliseconds(5))
        } while ContinuousClock.now < limit
        throw InspectionFailure(message)
    }

    static func panels(_ view: Workspace) async throws -> [Int] {
        var live = try state()
        live.focused = true
        view.update(live)
        resize(view, 1280, 807)
        let regular = view.heading.frame.minX
        guard let window = view.window, let zoom = window.standardWindowButton(.zoomButton) else {
            throw InspectionFailure("missing window controls")
        }
        try check(regular > zoom.convert(zoom.bounds, to: nil).maxX && regular < 85, "traffic lights overlap or excess gap")
        live.focused = false
        view.update(live)
        view.setFullScreen(true)
        try await frame(view, "full screen skipped intermediate frames") {
            (9..<regular).contains(view.heading.frame.minX)
        }
        live.focused = true
        view.update(live)
        try await frame(view, "full screen did not reach the left edge") { view.heading.frame.minX == 8 }
        try checkHeading(view, expanded: true)
        view.setFullScreen(false)
        try await frame(view, "return skipped intermediate frames") {
            (9..<regular).contains(view.heading.frame.minX)
        }
        let midExit = view.heading.frame.minX
        live.focused = false
        view.update(live)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == midExit, "focus transition snapped title")
        live.focused = true
        view.update(live)
        try await frame(view, "return did not clear lights") { view.heading.frame.minX == regular }
        let left = view.sidebar
        guard let right = left.superview?.subviews.first(where: { $0 is Inspector }) else {
            throw InspectionFailure("missing inspector")
        }
        try check(view.handle(key(11, "b", .control)), "Ctrl+B")
        try await frame(view, "left panel skipped intermediate frames") {
            left.frame.maxX > 0 && left.frame.maxX < 252 && !left.isHidden
        }
        try checkPath(view)
        let pivot = left.frame.maxX
        try check(abs(view.editor.frame.midX - (1280 + pivot) / 2) <= 1, "composer left the moving center")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try check(abs(left.frame.maxX - pivot) <= 1, "reversal jumped")
        try await frame(view, "sidebar did not reopen") { left.frame.maxX == 252 && !left.isHidden }
        var edges = [Int(left.frame.maxX)]
        view.toggleInspector()
        try await frame(view, "right panel skipped intermediate frames") {
            right.frame.minX > 1028 && right.frame.minX < 1280 && !right.isHidden
        }
        try check(right.frame.width == 252 && abs(view.editor.frame.midX - (252 + right.frame.minX) / 2) <= 1,
                  "inspector shrank or overlapped editor")
        view.look.toggleMotion()
        view.layoutSubtreeIfNeeded()
        edges.append(Int(right.frame.minX))
        view.toggleSidebar()
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(left.isHidden && right.isHidden && view.editor.frame.midX == 640, "paused panels stayed visible")
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == 8, "paused title did not settle")
        try checkPath(view)
        try checkHeading(view, expanded: false)
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX == regular, "paused title did not restore")
        let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
        for lamp in lights { lamp.isHidden = true }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        try check(view.heading.frame.minX <= 16, "phantom traffic-light gap with sidebar collapsed")
        for lamp in lights { lamp.isHidden = false }
        view.look.toggleMotion()
        resize(view, 640, 480)
        live.selected = "审批"
        live.rights = .edit
        live.approval = .approve(token: "pending", description: "需要确认")
        live.canApprove = true
        view.update(live)
        view.layoutSubtreeIfNeeded()
        let card = view.card
        try check(card.buttons[0].isEnabled, "approval did not start enabled")
        view.editor.replace("保留")
        try check(view.window?.makeFirstResponder(view.editor.input) == true, "editor focus")
        let selection = NSRange(location: 0, length: 1)
        view.editor.input.setSelectedRange(selection)
        view.toggleSidebar()
        try check(card.covered && !card.buttons[0].isEnabled, "opening overlay left approval enabled")
        try await frame(view, "overlay did not unfold") { left.frame.maxX == 252 }
        view.window?.sendEvent(key(51, "\u{7f}"))
        view.window?.sendEvent(key(36, "\r"))
        try check(view.window?.firstResponder !== view.editor.input && view.editor.input.string == "保留",
                  "overlay passed keys to editor")
        let target = card.buttons[0]
        let point = target.convert(NSPoint(x: target.bounds.midX, y: target.bounds.midY), to: view.superview)
        guard let shield = view.hitTest(point) as? NSButton, shield !== target else {
            throw InspectionFailure("click reached the covered approval")
        }
        shield.performClick(nil)
        try check(card.covered && !target.isEnabled, "approval resumed during dismissal")
        try await frame(view, "overlay or its shadow remained") { left.isHidden && !card.covered }
        try check(!target.isEnabled && view.hitTest(point) === target, "approval guard or hit testing was not restored")
        try check(view.window?.firstResponder === view.editor.input && view.editor.input.selectedRange() == selection,
                  "lost editor selection")
        view.window?.sendEvent(key(51, "\u{7f}"))
        try check(view.editor.input.string == "留", "editor did not receive Delete")
        edges.append(Int(left.frame.maxX))
        return edges
    }

    static func stage(_ view: Workspace) async throws -> [String] {
        var live = try state()
        view.look.select("unity")
        try await view.scenery.ready()
        view.update(live)
        let editor = view.editor
        for (w, h, x, y, logo) in [(1280, 807, 393, 379, 270), (640, 480, 20, 244, 202)] {
            resize(view, w, h)
            try check(editor.frame == NSRect(x: x, y: y, width: w == 1280 ? 746 : 600, height: 133)
                      && Int(view.cat.frame.width) == logo,
                      "scenery spacing at \(w): \(view.cat.frame), \(editor.frame)")
            try check(view.cat.frame.midX == editor.frame.midX && editor.frame.maxY < view.status.frame.minY,
                      "logo and editor no longer aligned")
        }
        resize(view, 1280, 807)
        live.focused = true
        view.update(live)
        let single = editor.frame.height
        editor.replace("首行\n次行")
        view.layoutSubtreeIfNeeded()
        let target: CGFloat = 156
        try check(editor.preferredHeight == target && editor.frame.height == single, "missing multiline measurement")
        usleep(180_000)
        try await frame(view, "multiline editor jumped") {
            editor.frame.height > single && editor.frame.height < target
        }
        try await frame(view, "multiline editor did not settle") { editor.frame.height == target }
        let welcome = editor.frame
        var chat = live
        chat.selected = "A"
        chat.rights = .edit
        chat.waitingForReceipt = true
        view.update(chat)
        try check(view.transcript.alphaValue == 1, "first question hidden behind conversation fade")
        chat.waitingForReceipt = false
        view.update(chat)
        try await frame(view, "welcome switched without moving the editor") {
            editor.frame.maxY > welcome.maxY && editor.frame.maxY < view.status.frame.minY - 14
                && view.cat.alphaValue > 0 && view.cat.alphaValue < 1
        }
        view.update(live)
        try await frame(view, "welcome left stale content") {
            editor.frame == welcome && view.transcript.isHidden && !view.cat.isHidden && view.cat.alphaValue == 1
        }
        var results = [editor.input.string, view.cat.isHidden ? "会话" : "欢迎"]
        guard let chrome = editor.superview else { throw InspectionFailure("missing stage") }
        view.scenery.toggleImmersive()
        try await frame(view, "chrome did not fade away") { chrome.alphaValue > 0 && chrome.alphaValue < 1 }
        try check(view.card.covered && view.handle(key(53, "\u{1b}")), "Esc did not exit immersive mode")
        try await frame(view, "chrome did not return") { chrome.alphaValue == 1 && !view.card.covered }
        chat.focused = false
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.transcript.isHidden && view.transcript.alphaValue == 1
                  && editor.frame.maxY == 763, "inactive transition lingered")
        results.append(view.cat.isHidden ? "会话" : "欢迎")
        let transcript = view.transcript
        transcript.render([.init(id: "a", role: "user", text: "旧消息", thinking: nil)], conversation: "A", streamingID: nil)
        view.layoutSubtreeIfNeeded()
        guard let pane = transcript.subviews.first(where: { $0 is NSScrollView }) as? NSScrollView,
              let text = pane.documentView as? NSTextView, text.string.contains("旧消息")
        else { throw InspectionFailure("missing first conversation") }
        chat.focused = true
        chat.selected = "B"
        chat.loading = true
        view.update(chat)
        transcript.render([], conversation: "B", streamingID: nil)
        try await Task.sleep(for: .milliseconds(300))
        chat.loading = false
        view.update(chat)
        transcript.render([.init(id: "b", role: "user", text: "新消息", thinking: nil)], conversation: "B", streamingID: nil)
        try await frame(view, "conversation did not fade in") {
            transcript.alphaValue > 0.1 && transcript.alphaValue < 1
        }
        try check(text.string.contains("新消息") && !text.string.contains("旧消息"), "stale transcript")
        view.look.toggleMotion()
        try check(transcript.alphaValue == 1, "paused transition left muted text")
        view.look.toggleMotion()
        view.update(chat)
        try check(transcript.alphaValue == 1, "refresh repeated the fade")
        chat.selected = "C"
        view.update(chat)
        view.update(live)
        chat.selected = "D"
        chat.waitingForReceipt = true
        view.update(chat)
        try check(transcript.alphaValue == 1, "new question inherited the previous conversation fade")
        return results
    }
}

extension ShellChecks {
    static func materials(_ view: Workspace) throws -> [String] {
        resize(view, 1280, 820)
        view.update(try state())
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        let rails = view.sidebar.superview!.subviews.filter { $0 is Sidebar || $0 is Inspector }
        let panels = rails.flatMap(\.subviews).compactMap { $0 as? Panel }
        try check(panels.count == 2, "both rails")
        var seen = [String]()
        for id in ["toussaint", "unity", nil] {
            view.look.select(id)
            for _ in 0..<2 {
                view.layoutSubtreeIfNeeded()
                let glass = id != nil && !view.look.reduceTransparency &&
                    !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency &&
                    !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
                for panel in panels {
                    guard let real = panel.subviews.compactMap({ $0 as? NSVisualEffectView }).first,
                          let layer = panel.subviews.last(where: { $0 !== real })?.layer else { throw InspectionFailure("lost backdrop or tint") }
                    try check(real.isHidden != glass, "transparency override")
                    if glass {
                        try check(real.blendingMode == .withinWindow && real.frame == panel.bounds,
                                  "wrong source or incomplete backdrop")
                    }
                    let w = Int(panel.bounds.width), h = Int(panel.bounds.height)
                    let bitmap = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                           space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                    panel.displayIfNeeded()
                    try check(!layer.isHidden && layer.frame == panel.bounds, "tint does not cover rail")
                    layer.render(in: bitmap)
                    let bytes = bitmap.data!.assumingMemoryBound(to: UInt8.self)
                    func alpha(_ x: Int, _ y: Int) -> Int { Int(bytes[4 * (y * w + x) + 3]) }
                    let ends = [alpha(w/2, 32), alpha(w/2, h - 32)]
                    if glass {
                        try check(ends.min()! > 32 && ends.max()! < 230 && abs(ends[0] - ends[1]) > 6,
                                  "flat or opaque glass \(ends)")
                        try check(max(alpha(0, h/2), alpha(w - 1, h/2)) > alpha(w/2, h/2),
                                  "missing light along the inner edge")
                    } else {
                        try check(ends == [255, 255], "solid panel leaked artwork")
                    }
                }
                view.look.toggleTransparency()
            }
            try checkChrome(view)
            seen.append(view.look.sceneID ?? "plain")
        }
        view.list([], titles: [:])
        try check(view.window?.title == "catboy · 新建会话", "wrong app title")
        view.look.select("neon")
        view.layoutSubtreeIfNeeded()
        try checkChrome(view)
        resize(view, 640, 480)
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try checkChrome(view)
        return seen
    }

    static func checkChrome(_ view: Workspace) throws {
        let sidebar = view.sidebar
        guard !sidebar.isHiddenOrHasHiddenAncestor,
              let list = sidebar.subviews.first(where: { $0 is NSScrollView }),
              let strip = view.scenery.pickerAnchor?.superview
        else { throw InspectionFailure("missing sidebar, conversation list or title bar") }
        func actions(_ parent: NSView, by axis: KeyPath<NSRect, CGFloat>) throws -> [String] {
            let buttons = parent.subviews.compactMap { $0 as? NSButton }.filter { !$0.isHiddenOrHasHiddenAncestor }
            try check(buttons.allSatisfy { $0.image != nil && !$0.bounds.isEmpty }, "missing control icon or frame")
            return buttons.sorted { $0.frame[keyPath: axis] < $1.frame[keyPath: axis] }.map { $0.accessibilityLabel() ?? "" }
        }
        let top = try actions(strip, by: \.minX), left = try actions(sidebar, by: \.minY)
        try check(top == ["会话与服务", "选择风景", "切换明暗主题"], "unexpected toolbar \(top)")
        try check(left == ["新建会话", "外观设置"], "unexpected sidebar \(left)")
        let labels = sidebar.subviews.filter { ($0 is NSTextField || $0 is NSImageView) && !$0.isHiddenOrHasHiddenAncestor }
        try check(labels.map { ($0 as? NSTextField)?.stringValue } == ["项目", "会话", "暂无会话"],
                  "scene caption or emblem in sidebar")
        let gap = sidebar.settings.frame.minY - list.frame.maxY
        try check((0...12).contains(gap) && !list.isHiddenOrHasHiddenAncestor, "list to settings gap \(gap)")
        try checkHeading(view, expanded: true)
        view.list([], titles: [:])
        try check(view.window?.title.hasPrefix("catboy · ") == true, "window brand")
    }

    static func appearanceDrawer(_ view: Workspace) async throws -> [String] {
        resize(view, 640, 480)
        view.look.select("unity")
        view.update(try state())
        view.editor.replace("保留我的草稿")
        func switches(_ root: NSView) -> [NSButton] {
            let controls = root.subviews.compactMap { $0 as? NSButton }.filter { $0.accessibilityRole() == .checkBox }
            return controls + root.subviews.flatMap(switches)
        }
        let toggles = switches(view)
        try check(toggles.count == 3 && toggles.allSatisfy(\.isHiddenOrHasHiddenAncestor), "missing appearance drawer")
        view.toggleSidebar()
        view.sidebar.settings.performClick(nil)
        view.layoutSubtreeIfNeeded()
        var scenes = [view.look.sceneID ?? "plain"]
        guard let drawer = toggles.first?.superview as? AppearanceDrawer else { throw InspectionFailure("missing drawer") }
        let labels = drawer.subviews.compactMap { $0 as? NSTextField }.filter { !$0.isHiddenOrHasHiddenAncestor }
        try check(labels.contains { $0.stringValue == "巴黎暮钟" }, "missing drawer scene title")
        drawer.preview.performClick(nil)
        try check(view.scenery.immersive && view.handle(key(53, "\u{1b}")) && !view.scenery.immersive, "preview or Esc")
        try await view.scenery.ready()
        drawer.clue.performClick(nil)
        try check(view.look.clock.egg == 0 && view.handle(key(53, "\u{1b}")), "drawer scene action or Esc")
        try check(view.window?.makeFirstResponder(toggles[0]) == true && view.window?.firstResponder === toggles[0],
                  "cannot focus a drawer switch")
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.sceneID == "unity", "drawer navigation changed scenery")
        guard view.window?.makeFirstResponder(view.heading) == true,
              let focus = view.window?.firstResponder as? NSView,
              focus === view.heading || focus.isDescendant(of: view.heading) else {
            throw InspectionFailure("no heading focus \(String(describing: view.window?.firstResponder))")
        }
        try check(!view.handle(key(49, " ")) && !view.handle(key(124, "\u{f703}")) && view.look.motion
                  && view.look.sceneID == "unity", "heading navigation changed scenery")
        view.window?.makeFirstResponder(nil)
        try check(view.handle(key(49, " ")) && !view.look.motion && view.handle(key(49, " ")) && view.look.motion,
                  "lost scenery shortcuts outside controls")
        for name in ["显示风景", "显示风景", "播放动效", "减少透明度"] {
            guard let toggle = toggles.first(where: { $0.accessibilityLabel() == name }) else {
                throw InspectionFailure("missing toggle \(name)")
            }
            let box = toggle.convert(toggle.bounds, to: view)
            try check(!toggle.isHiddenOrHasHiddenAncestor && view.bounds.contains(box)
                      && !box.intersects(view.editor.frame), "toggle covered editor \(box)")
            let wasOn = toggle.state
            toggle.performClick(nil)
            view.layoutSubtreeIfNeeded()
            try check(wasOn != toggle.state, "switch did not change state")
            if name == "显示风景" { scenes.append(view.look.sceneID ?? "plain") }
        }
        try check(!view.look.motion && view.look.reduceTransparency, "motion / transparency did not take effect")
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(toggles.allSatisfy(\.isHiddenOrHasHiddenAncestor), "drawer overlap")
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(view.editor.input.string == "保留我的草稿" && view.look.sceneID == "unity",
                  "lost state on drawer changes")
        let input = view.editor.input
        try check(view.window?.makeFirstResponder(input) == true, "focus before overlay")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        view.window?.sendEvent(key(51, "\u{7f}"))
        try check(view.window?.firstResponder !== input && input.string == "保留我的草稿", "hidden draft changed")
        view.dismissOverlay()
        view.layoutSubtreeIfNeeded()
        try check(view.window?.firstResponder === input, "focus after overlay")
        view.window?.makeFirstResponder(nil)
        return scenes
    }

    static func localLaunch(_ home: URL, _ view: Workspace) throws -> [String] {
        let old = try ServiceLaunch.local(home: home, project: nil)
        let profile = old.root.deletingLastPathComponent().appendingPathComponent("kimi", isDirectory: true)
        try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        let personal = try ServiceLaunch.local(home: home, project: nil)
        let external = try ServiceLaunch.local(home: home, project: old.workspace)
        try check(personal.mode == .kimi && personal.root.path == profile.path && personal.workspace != old.workspace, "new launch reused the old service")
        try check(old.mode == .browse && external.mode == .browse && external.root == old.root, "explicit workspace inherited personal provider")
        let loop = try ServiceLaunch(root: home, workspace: old.workspace, mode: .loopback(12345))
        try check(loop.mode == .loopback(12345) && loop.root == home && loop.root != personal.root, "loopback changed profile")
        var live = try state()
        let service = #"{"configured":true,"running":false,"stopping":false,"active":0,"model":"测试模型","chatOnly":true}"#
        live.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(service.utf8))
        for (status, label) in [(live, "纯对话"), (try state(), "需确认")] {
            view.update(status)
            view.layoutSubtreeIfNeeded()
            let buttons = view.editor.subviews.flatMap(\.subviews).compactMap { $0 as? NSButton }
            try check(buttons.contains { $0.title == label && !$0.isHiddenOrHasHiddenAncestor && !$0.isEnabled },
                      "misleading capability, expected \(label)")
        }
        let away = home.appendingPathComponent("away")
        try FileManager.default.moveItem(at: profile, to: away)
        try FileManager.default.createSymbolicLink(at: profile, withDestinationURL: away)
        do {
            _ = try ServiceLaunch.local(home: home, project: nil)
            throw InspectionFailure("followed redirected model directory")
        } catch ClientError.unsafeProfile {}
        return [old.root.lastPathComponent, personal.root.lastPathComponent, personal.workspace.lastPathComponent]
    }
}
