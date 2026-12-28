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
            let defaults = DesktopDefaults(root: root)
            let theme = try DesktopAppearance(directory: assets, defaults: defaults)
            let path = root.appendingPathComponent(String(repeating: "项目与目录", count: 23))
            let body = Workspace(theme, workspace: path, branch: String(repeating: "修复/分支", count: 24))
            let window = AppWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 680),
                                   styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
            window.contentView = body
            body.layoutSubtreeIfNeeded()
            let result: Any
            switch args[2] {
            case "guidance": result = try guidance(body)
            case "size": result = try await size(body)
            case "error": result = try errors(body)
            case "drafts": result = try drafts(body)
            case "composition": result = try composition(body)
            case "disclosure": result = try inspectDisclosure(theme)
            case "scroll": result = try inspectScrolling(theme)
            case "guard": result = try approval(body)
            case "review": result = try review(body)
            default: result = try await journey(args[2], root: root, assets: assets)
            }
            let data = try JSONSerialization.data(withJSONObject: result, options: .sortedKeys)
            FileHandle.standardOutput.write(data)
        } catch {
            FileHandle.standardError.write(Data("检查失败 \(args[2]) \(error)\n".utf8))
            exit(1)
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

    static func size(_ view: Workspace) async throws -> [Int] {
        var homes = 0
        view.onHome = { homes += 1 }
        view.update(try state(false))
        var widths = [Int]()
        for (w, h) in [(1280, 820), (900, 640), (640, 480)] {
            resize(view, w, h)
            for _ in 0..<2 {
                let floor = view.status
                try check(floor.frame == NSRect(x: 0, y: h - 30, width: w, height: 30), "status strip")
                try check(floor.layer?.backgroundColor?.alpha == 1 && floor.subviews.count == 2, "strip opacity or controls")
                try check(floor.model.frame.minX == 14 && floor.memory.frame.maxX < CGFloat(w), "strip alignment")
                try check(!view.cat.isHidden && view.cat.frame.height > 50 && view.cat.frame.maxY < view.editor.frame.minY,
                          "cat overlap \(view.cat.frame) / \(view.editor.frame)")
                try check(view.editor.frame.maxY <= view.card.frame.minY && view.card.frame.maxY <= floor.frame.minY,
                          "composer overlap")
                try check(view.sidebar.frame.maxX == (w < 840 ? 0 : 252), "automatic sidebar layout")
                view.toggleInspector()
                view.layoutSubtreeIfNeeded()
            }
            try check(view.handle(key(11, "b", .control)), "Ctrl+B")
            view.layoutSubtreeIfNeeded()
            try check(view.sidebar.frame.maxX == (w < 840 ? 252 : 0), "sidebar toggle")
            view.collapse.performClick(nil)
            view.layoutSubtreeIfNeeded()
            view.home.performClick(nil)
            widths.append(Int(view.status.bounds.width))
            if w == 1280 { view.look.toggleTheme() } else { view.look.restoreScene() }
        }
        try check(homes == 3, "cat home")
        var chat = try state()
        chat.selected = "A"
        chat.rights = .edit
        chat.canSend = false
        view.update(chat)
        view.look.select("unity")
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
        try check(input.workspace.frame.maxX < input.branch.frame.minX &&
                  input.branch.frame.maxX <= input.bounds.maxX, "long labels")
        try check(!input.send.isEnabled && input.send.pointer == NSCursor.arrow, "disabled cursor")
        try check(view.error.frame.minX == 16 && view.error.frame.maxX == 624 &&
                  view.error.frame.maxY < input.frame.minY, "banner margin")
        view.error.dismiss.performClick(nil)
        try check(view.error.isHidden, "dismiss")
        input.replace("可以发送")
        try check(input.send.isEnabled && input.send.pointer == NSCursor.pointingHand, "enabled cursor")
        var chat = try state()
        chat.selected = "聊天"
        chat.rights = .edit
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(panels().count == 1 && input.workspace.isHidden, "second layer in conversation")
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

    static func composition(_ view: Workspace) throws -> [String] {
        view.update(try state())
        let editor = view.editor
        let input = editor.input
        var sent: [String] = []
        editor.onSubmit = { sent.append($0) }
        try check(view.window?.makeFirstResponder(input) == true, "text focus")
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
        card.buttons[0].performClick(nil)
        try check(actions == [.refreshLock, .takeover, .inspect("r"), .resolve(.confirm, "r", false),
                              .resolve(.abandon, "r", false), .resolve(.retry, "r", true)], "decision scope")
        state.connected = false
        view.update(state)
        try check(card.isHidden && !view.editor.send.isEnabled && view.editor.input.string.isEmpty, "disconnected")
        try check(view.editor.model.title == "未连接", "disconnected model label")
        return labels
    }
}
