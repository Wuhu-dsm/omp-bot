import AppKit
import SwiftUI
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

@MainActor
func checkComposerBar(_ editor: Composer, main: Bool) throws {
    let bar = editor.bar.rootView
    let choose: (() -> Void)? = bar.choose, steer: (() -> Void)? = bar.steer
    let usage: UsageState? = bar.usage
    try check(!bar.model.isEmpty && (choose != nil) == main, "misleading model action")
    try check((usage != nil) == main && (!main || usage?.onContext != nil), "wrong context entry")
    try check((steer != nil) == (main && editor.interruptible), "wrong queue entry")
    let label = "添加附件或插入示例提问"
    try check(bar.examples.accessibilityLabel() == label && bar.examples.toolTip == label, "incorrect plus label")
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
            case let action where action.hasPrefix("appearance-"):
                result = try await AppearanceTests.run(action, directory: assets, root: root)
            case let action where action.hasPrefix("provider-panel-") || action.hasPrefix("billing-panel-"):
                result = try await providerPanel(action, root: root, assets: assets)
            case let action where action.hasPrefix("runtime-settings-"): result = try await runtimeSettingsCase(root, assets, action)
            case let action where action.hasPrefix("model-hub-"):
                result = try await inspectModelHub(action, root: root, assets: assets)
            case "paired": result = try await pairedWindow(root, assets)
            case "session-cold": result = try await sessionCold(root, assets)
            case "session-transfer", "session-locked", "session-resume":
                result = try await runSessionOwner(args[2], root, assets)
            case "session-control": result = try await sessionControl(root, assets)
            case let project where project.hasPrefix("journey-project-"):
                result = try await projectJourney(project, root: root, assets: assets)
            case "project-panels", "project-quick", "project-choice", "project-vision", "project-reply", "project-usage", "project-usage-details", "personal-usage-details":
                result = try await projectWindow(args[2], root: root, assets: assets)
            case let action where action.hasPrefix("input-"):
                result = try await journey(action, root: root, assets: assets)
            case "mentions", "private-picker", "private-picker-reopen", "baseline-browse", "baseline-chat", "baseline-reopen",
                 "prediction", "queue-window", "queue-reopen", "aside-live", "aside-note", "aside-branch", "text-files", "raw-chips", "side-chips", "photo", "dialogue", "archive", "archive-append", "stream", "feedback", "drain", "request-stop":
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

    // AppKit installs the real insertion indicator only in a key window.
    final class FocusedWindow: NSWindow { override var isKeyWindow: Bool { true } }

    static func inspect(_ action: String, root: URL, assets: URL) async throws -> Any {
        let defaults = DesktopDefaults(root: root)
        let theme = try DesktopAppearance(directory: assets, defaults: defaults)
        let path = root.appendingPathComponent(action == "size" ? "workspace" : String(repeating: "项目与目录", count: 23))
        let body = Workspace(theme, workspace: path, branch: String(repeating: "修复/分支", count: 24))
        let rect = NSRect(x: 0, y: 0, width: 1100, height: 680)
        let style: NSWindow.StyleMask = [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView]
        let window: NSWindow = ["btw-command", "badges", "project-shell", "editor-size"].contains(action)
            ? FocusedWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
            : AppWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
        window.contentView = body
        body.layoutSubtreeIfNeeded()
        if action.hasPrefix("inspect-input-") { return try await inputChecks(body, String(action.dropFirst(14))) }
        switch action {
        case "queue-ui", "queue-retry": return try await queueChecks(body, action)
        case "predictions":
            let session = DesktopSession()
            try await session.connect(root: root)
            defer { session.disconnect() }
            body.completions.bind(session)
            return try await completionChecks(body, action)
        case "commands", "list-actions", "references", "completion-placement", "completion-theme", "btw-command":
            return try await completionChecks(body, action)
        case "badges": return try await badgeChecks(body, root: root)
        case "paste", "protect", "media": return try await attachmentChecks(body, action)
        case "usage", "stall": return try await usageChecks(body, action)
        case "rails": return try await materials(body)
        case "drawer": return try await appearanceDrawer(body)
        case "personal": return try localLaunch(root, body)
        case "session-owner": return try inspectSessionOwner(body)
        case "session-reading": return try await inspectSessionReading(body)
        case "project-shell": return try await inspectProjectShell(body, root: root)
        case "project-reading": return try await inspectProjectReading(body, root: root)
        case "project-preview": return try await inspectProjectPreview(body, root: root)
        case "project-picker": return try inspectProjectPicker(body, root: root)
        case "guidance":
            try await checkStartupChrome(root: root, assets: assets)
            return try guidance(body)
        case "size": return try await size(body)
        case "error": return try errors(body)
        case "drafts": return try drafts(body)
        case "composition": return try composition(body)
        case "editing": return try editing(body)
        case "recall": return try recall(body)
        case "editor-size": return try editorSize(body)
        case "clipboard": return try clipboard(body)
        case "aside-ui": return try inspectAside(body)
        case "reader-files": return try await inspectSelectedFiles(body, root: root)
        case "disclosure": return try inspectDisclosure(theme)
        case "scroll": return try await inspectScrolling(theme)
        case "code-cards", "table-cells", "rich-spacing", "bubble-copy": return try inspectCards(action, theme)
        case "markdown", "diagrams", "thumbnails", "categories": return try inspectRich(action, theme)
        case "artwork", "equations", "local-vector": return try inspectRich(action, theme)
        case "history-window", "reader-search", "reader-links", "reader-preview", "drawer-switch":
            return try await inspectReading(action, body)
        case "tool-guard": return try inspectToolGuard(body)
        case "tool-scope": return try inspectToolScope(body)
        case "tool-progress": return try await inspectToolProgress(body, root: root)
        case "guard": return try approval(body)
        case "review": return try review(body)
        case "panels": return try await panels(body)
        case "stage": return try await stage(body)
        case "run-states": return try runStates(body)
        default: throw InspectionFailure("unknown window check")
        }
    }

    static func runStates(_ view: Workspace) throws -> [String] {
        let states: [RunState] = [.queued, .preparing, .running, .waiting, .cancelling, .completed,
                                  .failed, .cancelled, .uncertain, .resolved]
        var result: [String] = []
        for state in states {
            let mark = RunStatusMark(state: state, palette: view.look.palette, motion: false)
            let host = NSHostingView(rootView: mark)
            host.frame = NSRect(x: 0, y: 0, width: RunStatusMark.slotWidth, height: RunStatusMark.slotWidth)
            host.layoutSubtreeIfNeeded()
            guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
                throw InspectionFailure("missing status bitmap \(state.rawValue)")
            }
            host.cacheDisplay(in: host.bounds, to: pixels)
            var ink = 0
            for x in 0..<pixels.pixelsWide {
                for y in 0..<pixels.pixelsHigh where (pixels.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.2 { ink += 1 }
            }
            let quiet = state == .completed || state == .resolved
            try check((ink > 8) != quiet, "missing or noisy status mark \(state.rawValue): \(ink)")
            result.append("\(state.rawValue):\(state.statusSymbol ?? (state == .running ? "dots" : "blank"))")
        }
        try check(RunStatusMark.slotWidth == 16, "status slot changes row geometry")
        view.sidebar.setFocused(true)
        try check(view.sidebar.host.rootView.motion == view.look.animatesControls, "focused status motion did not resume")
        view.sidebar.setFocused(false)
        try check(!view.sidebar.host.rootView.motion, "background status motion did not pause")
        return result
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
        try check(view.editor.bar.rootView.model == "未配置模型", "missing model label")
        view.editor.replace("还没发的问题")
        var labels: [String] = []
        for _ in 0..<3 {
            guard let button = view.card.buttons.first else { throw InspectionFailure("missing setup action") }
            labels.append(button.title)
            button.performClick(nil)
            view.editor.send.performClick(nil)
        }
        view.look.toggleTheme()
        try check(view.look.isDark, "appearance blocked")
        try check(view.card.state == .setup(false) && !view.editor.send.isEnabled, "lost dismissed state")
        try check(submissions == 0 && view.editor.input.string == "还没发的问题", "modified draft")
        view.update(try state())
        try check(view.card.isHidden && view.editor.send.isEnabled, "no response to readiness")
        try check(view.editor.bar.rootView.model == "loopback", "connected model label")
        return labels
    }

    static func errors(_ view: Workspace) throws -> [String] {
        try checkSendPointer(view.look)
        try checkSendTarget(view)
        view.update(try state())
        try check(view.window?.makeFirstResponder(view.editor.input) == true, "welcome input did not gain focus")
        resize(view, 640, 480)
        view.error.present(String(repeating: "需要处理的错误", count: 120))
        view.layoutSubtreeIfNeeded()
        let input = view.editor
        let panels = { input.subviews.compactMap { $0 as? Panel }.filter { !$0.isHidden } }
        func expectedSurface() -> NSRect {
            let top: CGFloat = input.location.isHidden ? 0 : 36
            return NSRect(x: 0, y: top, width: input.bounds.width, height: input.bounds.height - top)
        }
        try check(panels().count == 1 && panels().first?.frame == expectedSurface(), "incorrect composer surface")
        for mode: DesktopTheme.Mode in [.light, .dark] {
            view.look.setTheme(mode)
            view.layoutSubtreeIfNeeded()
            let sources = panels().flatMap(\.subviews).compactMap { $0 as? DesktopHost }.filter { !$0.isHidden }
            try check(sources.count == 1 && sources[0].paintedColor?.matches(view.look.palette.composer) == true,
                      "welcome surface stacked, stale or absent")
            guard let layout = input.input.layoutManager, let scroll = input.input.enclosingScrollView,
                  let editor = scroll.superview else { throw InspectionFailure("editor absent") }
            let project = input.workspace.subviews.compactMap { $0 as? NSTextField }.first
            try check(project?.font == view.look.font(.label), "workspace in welcome tray has the wrong font")
            let placeholder = editor.subviews.compactMap { $0 as? NSTextField }.first
            try check(placeholder.map { abs($0.frame.midY - scroll.frame.midY) <= 0.5 &&
                          abs($0.frame.height - $0.intrinsicContentSize.height) <= 1 } == true,
                      "prompt and input line are not vertically centered")
            try check(!(editor is Panel) && (editor.layer?.shadowOpacity ?? 0) == 0 &&
                      !editor.subviews.contains { $0 is DesktopHost || $0 is Panel },
                      "a second outline surrounds the draft within the welcome surface")
            try check(editor.frame.minX == 0 && editor.frame.maxX == input.bounds.maxX &&
                      editor.frame.maxY == input.bounds.maxY && editor.frame.minY == input.location.frame.maxY + 8,
                      "editor overlaps the project strip: \(editor.frame) in \(input.bounds)")
            try check(!input.send.isEnabled && !input.sendVisible, "empty send visible")
            input.replace("可发送")
            view.layoutSubtreeIfNeeded()
            let bar = input.bar
            let send = input.send.convert(input.send.bounds, to: bar)
            let plus = bar.rootView.examples.convert(bar.rootView.examples.bounds, to: bar)
            try check(scroll.contentSize.height == 32 && !bar.isHiddenOrHasHiddenAncestor &&
                      input.send.isDescendant(of: bar) && bar.rootView.examples.isDescendant(of: bar) &&
                      bar.bounds.contains(send) && bar.bounds.contains(plus) && send.width >= 32 &&
                      abs(send.midY - bar.bounds.midY) <= 1 && abs(send.midY - plus.midY) <= 1 &&
                      send.minX - plus.maxX >= 180 && bar.frame.minY > scroll.frame.maxY,
                      "single-line editor and controls out of alignment \(plus) \(send) \(bar.frame)")
            input.replace("Hello")
            view.layoutSubtreeIfNeeded()
            try check(matchesFace(input.input.font, expected: NSFont.systemFont(ofSize: 15), sample: "H"),
                      "a Latin draft inherited the previous CJK fallback \(String(describing: input.input.font))")
            input.replace(String(repeating: "编辑框\n", count: 20))
            view.layoutSubtreeIfNeeded()
            let line = layout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil)
            try check(matchesFace(input.input.font, expected: NSFont.systemFont(ofSize: 15), sample: "编") && line.height == 24,
                      "draft font or line height \(String(describing: input.input.font)) \(line.height)")
            try check(scroll.contentSize.height >= 100 && scroll.contentSize.height <= min(192, floor(view.bounds.height * 0.24)),
                      "long draft covered the conversation")
            resize(view, 1100, 1200)
            try check((180...192).contains(scroll.contentSize.height), "long draft ignored tall viewport cap")
            input.replace("")
            resize(view, 640, 480)
        }
        try check(input.workspace.superview === input.location && input.branch.superview === input.location &&
                  input.workspace.frame.maxX < input.branch.frame.minX &&
                  input.branch.frame.maxX <= input.location.bounds.maxX &&
                  input.location.frame.height == 28 && abs(input.location.frame.midX - input.bounds.midX) <= 0.5,
                  "long project and branch labels did not share a centered 28 pt group")
        try check(!input.send.isEnabled && input.send.pointer == NSCursor.arrow, "disabled cursor")
        input.replace("光标停在发送上")
        view.update(try state(false))
        view.layoutSubtreeIfNeeded()
        try check(input.sendVisible && input.sendPresentation == .send && !input.send.isEnabled,
                  "unavailable draft lost its disabled send action")
        let ready = try state()
        try checkHover(input.send) { view.update(ready) }
        try checkHover(input.bar.rootView.examples)
        try check(view.error.frame.minX == 16 && view.error.frame.maxX == 624 &&
                  view.error.frame.maxY < input.frame.minY, "banner margin")
        view.error.dismiss.performClick(nil)
        try check(view.error.isHidden, "dismiss")
        let button = input.bar.rootView.examples
        let label = "添加附件或插入示例提问"
        try check(button.accessibilityLabel() == label, "plus button omits attachments from accessibility")
        try check(button.toolTip == label, "plus button omits attachments on hover")
        guard button.isDescendant(of: input.bar),
              let menu = button.menu, menu.numberOfItems == 5 else { throw InspectionFailure("missing prompt menu") }
        let examples = ["检查深色模式下的文字对比度", "整理本周的项目更新", "给一张雨天的街巷照片取名"]
        try check(menu.items.prefix(3).map(\.title) == examples && menu.items[3].isSeparatorItem, "changed examples")
        let files = menu.items[4]
        try check(files.isEnabled && files.target === input && files.action == #selector(Composer.chooseAttachments)
                  && files.title.contains("添加图片"), "missing file action")
        var sent = false
        input.onSubmit = { _ in sent = true }
        for (index, example) in examples.enumerated() {
            input.replace("甲乙丙")
            input.input.setSelectedRange(NSRange(location: 1, length: 1))
            menu.performActionForItem(at: index)
            let text = "甲" + example + "丙"
            try check(input.input.string == text && !sent, "example overwrote draft or auto-submitted")
        }
        input.replace("可以发送")
        try check(input.send.isEnabled && input.send.pointer == NSCursor.pointingHand, "enabled cursor")
        guard let original = panels().first,
              let backing = original.subviews.compactMap({ $0 as? DesktopHost }).first,
              let window = input.window, window.makeFirstResponder(input.input) else {
            throw InspectionFailure("missing initial editor")
        }
        func stableSurface() throws {
            view.layoutSubtreeIfNeeded()
            try check(panels().first === original && !original.isHidden && original.frame == expectedSurface() &&
                      original.subviews == [backing] && !backing.isHidden && backing.frame == original.bounds &&
                      backing.paintedColor?.matches(view.look.palette.composer) == true &&
                      original.layer?.cornerRadius == 32 && backing.radius == 32,
                      "restoring a session replaced or detached the editor backing")
            try check(input.input.string == "可以发送" && window.firstResponder === input.input,
                      "surface switch reset the draft or insertion focus")
        }
        try stableSurface()
        view.look.toggleTheme()
        try stableSurface()
        view.look.toggleTransparency()
        try stableSurface()
        view.look.toggleTransparency()
        var chat = try state()
        chat.selected = "聊天"
        chat.rights = .edit
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try stableSurface()
        view.update(try state())
        try stableSurface()
        view.update(chat)
        try stableSurface()
        try check(panels().count == 1 && input.location.isHidden, "second layer in conversation")
        let sources = panels().flatMap(\.subviews).compactMap { $0 as? DesktopHost }.filter { !$0.isHidden }
        try check(sources.count == 1 && sources.first?.paintedColor?.matches(view.look.palette.composer) == true,
                  "chat lost single composer surface or retained the wrong theme")
        chat.rights = .observe
        view.update(chat)
        menu.performActionForItem(at: 1)
        try check(!button.isEnabled && input.input.string == "可以发送" && !sent, "read-only example insertion")
        try check(input.sendVisible && input.sendPresentation == .locked && !input.send.isEnabled,
                  "a read-only draft must remain visibly locked")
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
            let expected = NSFont.systemFont(ofSize: 15)
            try check(matchesFace(label.font, expected: expected, sample: "输") &&
                      matchesFace(input.font, expected: expected, sample: "输"),
                      "prompt \(String(describing: label.font)) and editor \(String(describing: input.font)) type differ")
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

    @available(macOS 14.0, *)
    static func checkCaret(_ look: DesktopAppearance) throws {
        let host = FocusedWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 133),
                                 styleMask: .titled, backing: .buffered, defer: false)
        let editor = Composer(look, workspace: URL(fileURLWithPath: "/"), branch: "")
        host.contentView = editor
        editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                      model: nil, placeholder: "")
        editor.layoutSubtreeIfNeeded()
        let input = editor.input
        try check(host.makeFirstResponder(input) && !host.isVisible, "offscreen editor focus")
        guard let point = input.subviews.first(where: { $0 is NSTextInsertionIndicator }), let layer = point.layer else {
            throw InspectionFailure("missing AppKit insertion indicator")
        }
        func move() -> CABasicAnimation? { layer.animation(forKey: "catboy.caret") as? CABasicAnimation }
        func startX() throws -> CGFloat {
            guard let motion = move(), motion.keyPath == "transform.translation.x",
                  let from = motion.fromValue as? NSNumber, (motion.toValue as? NSNumber) == 0,
                  motion.duration > 0 && motion.duration < 0.15 else { throw InspectionFailure("missing caret travel") }
            return point.frame.minX + from.doubleValue
        }
        // Advance the actual presentation layer without racing a busy test runner.
        layer.speed = 0
        layer.timeOffset = 1
        CATransaction.flush()
        let origin = point.frame.minX
        input.keyDown(with: key(13, "w"))
        let target = point.frame.minX
        try check(input.string == "w" && input.selectedRange() == NSRange(location: 1, length: 0)
                  && target > origin + 6, "delayed text or caret geometry")
        if !look.animatesControls {
            try check(move() == nil, "caret moved with reduced motion")
            return
        }
        try check(abs(try startX() - origin) < 0.5, "insertion jumped")
        CATransaction.flush()
        layer.timeOffset += 0.02
        CATransaction.flush()
        guard let displayed = layer.presentation()?.frame.minX else { throw InspectionFailure("missing caret presentation") }
        try check(displayed > origin && displayed < target, "missing intermediate caret")
        input.keyDown(with: key(51, "\u{7f}"))
        try check(input.string.isEmpty && input.selectedRange().location == 0 && point.frame.minX == origin,
                  "delayed deletion")
        try check(abs(try startX() - displayed) < 0.5, "backspace did not reverse at displayed caret")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(abs(try startX() - displayed) < 0.5, "typing did not resume at displayed caret")
        input.moveLeft(nil)
        try check(move() == nil, "arrow key inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.insertNewline(nil)
        try check(move() == nil, "newline inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.insertText("粘贴", replacementRange: input.selectedRange())
        try check(move() == nil, "paste inherited travel")
        editor.replace("W")
        editor.layoutSubtreeIfNeeded()
        input.deleteBackward(nil)
        try check(move() != nil, "missing backspace travel")
        input.deleteBackward(nil)
        try check(move() == nil, "empty backspace inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        input.setSelectedRange(NSRange(location: 0, length: 1))
        try check(move() == nil, "selection inherited travel")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() == nil, "replaced selection animated")
        input.insertText("W", replacementRange: input.selectedRange())
        input.setMarkedText("z", selectedRange: NSRange(location: 1, length: 0), replacementRange: input.selectedRange())
        try check(input.hasMarkedText() && move() == nil, "caret moved during composition")
        input.endComposition()
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() != nil, "missing travel after composition")
        look.toggleMotion()
        defer { if !look.motion { look.toggleMotion() } }
        editor.apply()
        try check(move() == nil, "motion not cancelled on pause")
        input.insertText("W", replacementRange: input.selectedRange())
        try check(point.superview === input && move() == nil, "disabled caret motion")
        look.toggleMotion()
        editor.apply()
        input.insertText("W", replacementRange: input.selectedRange())
        try check(move() != nil && host.makeFirstResponder(nil) && move() == nil, "caret kept moving after blur")
    }

    static func composition(_ view: Workspace) throws -> [String] {
        if #available(macOS 14.0, *) { try checkCaret(view.look) }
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
        try checkFilteredApproval(view)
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
        view.layoutSubtreeIfNeeded()
        let approve = card.buttons[0]
        let color = try sampleColor(in: approve, at: NSPoint(x: 6, y: approve.bounds.midY))
        try check(color.matches(view.look.palette.primary) && !color.matches(view.look.palette.send) &&
                  approve.bounds.height == 32, "approval action should be distinct blue, got \(color) in \(approve.bounds)")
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
        try check(view.editor.bar.rootView.model == "未连接", "disconnected model label")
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

    static func localLaunch(_ home: URL, _ view: Workspace) throws -> [String] {
        let environment = ["HOME": home.path]
        let regular = try ServiceLaunch.current([], environment: environment)
        let lab = home.appendingPathComponent("lab", isDirectory: true)
        try FileManager.default.createDirectory(at: lab, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        let isolated = try ServiceLaunch.current([], environment: ["HOME": lab.path])
        try check(regular.mode == .oauth && isolated.mode == regular.mode &&
                  isolated.root != regular.root && isolated.workspace != regular.workspace,
                  "a different home changed the personal login mode")

        let profile = regular.root.deletingLastPathComponent().appendingPathComponent("kimi", isDirectory: true)
        try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        let selector = "kimi-code/k3.2-flash"
        let personal = try ServiceLaunch.local(home: home, project: nil, selection: selector, profileName: profile.lastPathComponent)
        let reopened = try ServiceLaunch.current([], environment: environment)
        try check(personal.mode == .personal(selector) && personal.root == profile && reopened.root == regular.root &&
                  reopened.mode == regular.mode, "the legacy profile changed the default personal launch")
        let external = try ServiceLaunch.current(["--workspace", isolated.workspace.path], environment: environment)
        try check(external.mode == .browse && external.root != regular.root && external.root != isolated.root &&
                  external.workspace == isolated.workspace, "an explicit workspace inherited a personal provider")
        let loop = try ServiceLaunch(root: home, workspace: regular.workspace, mode: .loopback(12345))
        try check(loop.mode == .loopback(12345) && loop.root == home && loop.root != personal.root, "loopback changed profile")
        var live = try state()
        let service = #"{"configured":true,"running":false,"stopping":false,"active":0,"model":"测试模型","project":true}"#
        live.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(service.utf8))
        for (status, label) in [(live, "本地项目"), (try state(), "需确认")] {
            view.update(status)
            view.layoutSubtreeIfNeeded()
            let bar = view.editor.bar
            try check(!bar.isHiddenOrHasHiddenAncestor, "missing model bar")
            try check(bar.rootView.permission == label, "wrong capability, expected \(label)")
            try check(bar.rootView.model == status.service?.model, "service title replaced with \(bar.rootView.model)")
            if status.service?.project == true && status.service?.model == "测试模型" {
                let menu = view.completions.modelsMenu
                view.editor.input.insertText("保留草稿", replacementRange: NSRange(location: 0, length: 0))
                try check(menu.selected == nil && menu.options.isEmpty && !bar.rootView.canChoose,
                          "service title became a model identity")
                try check(view.editor.input.string == "保留草稿" && !view.editor.modelReady &&
                          !view.editor.send.isEnabled && !view.editor.attachments.vision,
                          "title alone enabled dispatch or images")
                view.editor.replace("")
            }
        }
        resize(view, 640, 480)
        let title = String(repeating: "长模型名称-", count: 32)
        var longName = try state()
        longName.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(service.replacingOccurrences(of: "测试模型", with: title).utf8))
        view.update(longName)
        view.layoutSubtreeIfNeeded()
        let editor = view.editor, bar = editor.bar
        let plus = bar.rootView.examples, send = editor.send
        try check(bar.rootView.model == title && !editor.sendVisible && !send.isEnabled && plus.isEnabled,
                  "long model changed the empty narrow toolbar")
        let draft = "保留草稿"
        editor.replace(draft)
        view.layoutSubtreeIfNeeded()
        let addBox = plus.convert(plus.bounds, to: bar)
        let sendBox = send.convert(send.bounds, to: bar)
        let size = NSSize(width: 32, height: 32)
        try check(bar.rootView.model == title && !bar.rootView.canChoose && !editor.modelReady &&
                  editor.sendVisible && !send.isEnabled && plus.isEnabled,
                  "a model title without a catalog enabled dispatch")
        try check(!plus.isHiddenOrHasHiddenAncestor && !send.isHiddenOrHasHiddenAncestor &&
                  bar.bounds.contains(addBox) && bar.bounds.contains(sendBox) &&
                  addBox.size == size && sendBox.size == size && sendBox.minX > addBox.maxX + 160 &&
                  abs(addBox.minX - 13) <= 1 && abs(bar.bounds.maxX - sendBox.maxX - 13) <= 1,
                  "long model pushed buttons off the narrow toolbar \(addBox), \(sendBox) in \(bar.bounds)")
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(view.coverRight && editor.covered && !plus.isEnabled && !send.isEnabled &&
                  !editor.input.isEditable && editor.input.string == draft,
                  "narrow profile left the covered toolbar active or lost the draft")
        view.dismissOverlay()
        view.layoutSubtreeIfNeeded()
        try check(!editor.covered && plus.isEnabled && !send.isEnabled && editor.input.isEditable &&
                  editor.input.string == draft && bar.rootView.model == title,
                  "closing the profile lost the model title, toolbar state or draft")
        let away = home.appendingPathComponent("away")
        try FileManager.default.moveItem(at: profile, to: away)
        try FileManager.default.createSymbolicLink(at: profile, withDestinationURL: away)
        do {
            _ = try ServiceLaunch.local(home: home, project: nil, selection: selector, profileName: profile.lastPathComponent)
            throw InspectionFailure("followed redirected model directory")
        } catch ClientError.unsafeProfile {}
        for name in [nil, "absent", "../away"] {
            do {
                _ = try ServiceLaunch.local(home: home, project: nil, selection: "unavailable", profileName: name)
                throw InspectionFailure("explicit model selection fell back to another profile")
            } catch ClientError.unsafeProfile {}
        }
        return [regular.root.lastPathComponent, isolated.root.lastPathComponent, personal.root.lastPathComponent,
                personal.workspace.lastPathComponent]
    }
}
