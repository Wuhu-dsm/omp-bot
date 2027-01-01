import AppKit
import SwiftUI
import OmpClient

extension ShellChecks {
    static func panels(_ view: Workspace) async throws -> [Int] {
        var live = try state()
        live.focused = true
        view.update(live)
        resize(view, 1280, 807)
        let avatar = view.rail.avatar
        let regular = avatar.frame.minY
        guard let window = view.window, let zoom = window.standardWindowButton(.zoomButton) else {
            throw InspectionFailure("missing window controls")
        }
        try check(regular >= zoom.convert(zoom.bounds, to: view.rail).maxY && regular == 36, "traffic lights overlap or excess gap")
        live.focused = false
        view.update(live)
        view.setFullScreen(true)
        try await frame(view, "full screen skipped intermediate frames") {
            (27..<regular).contains(avatar.frame.minY)
        }
        live.focused = true
        view.update(live)
        try await frame(view, "full screen avatar did not settle") { avatar.frame.minY == 26 }
        try checkHeading(view, expanded: true)
        view.setFullScreen(false)
        try await frame(view, "return skipped intermediate frames") {
            (27..<regular).contains(avatar.frame.minY)
        }
        let midExit = avatar.frame.minY
        live.focused = false
        view.update(live)
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == midExit, "focus transition snapped title")
        live.focused = true
        view.update(live)
        try await frame(view, "return did not clear lights") { avatar.frame.minY == regular }
        view.setFullScreen(true)
        try await frame(view, "missed second full-screen entry") { avatar.frame.minY == 26 }
        view.changingSpace = true
        view.setFullScreen(false)
        view.restoreWindowedTitle()
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == regular && !view.changingSpace, "stalled display link left title on lights")
        let left = view.sidebar
        guard let right = left.superview?.subviews.first(where: { $0 is Inspector }) else {
            throw InspectionFailure("missing inspector")
        }
        try check(view.handle(key(11, "b", .control)), "Ctrl+B")
        try await frame(view, "left panel skipped intermediate frames") {
            left.frame.maxX > 78 && left.frame.maxX < 318 && !left.isHidden
        }
        try checkPath(view)
        let pivot = left.frame.maxX
        try check(abs(view.editor.frame.midX - (1280 + pivot) / 2) <= 1, "composer left the moving center")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try check(abs(left.frame.maxX - pivot) <= 1, "reversal jumped")
        try await frame(view, "sidebar did not reopen") { left.frame.maxX == 318 && !left.isHidden }
        var edges = [Int(left.frame.maxX)]
        view.toggleInspector()
        try await frame(view, "right panel skipped intermediate frames") {
            right.frame.minX > 920 && right.frame.minX < 1280 && !right.isHidden
        }
        try check(right.frame.width == 360 && abs(view.editor.frame.midX - (318 + right.frame.minX) / 2) <= 1,
                  "inspector shrank or overlapped editor")
        view.look.toggleMotion()
        view.layoutSubtreeIfNeeded()
        edges.append(Int(right.frame.minX))
        view.toggleSidebar()
        view.toggleInspector()
        view.layoutSubtreeIfNeeded()
        try check(left.isHidden && right.isHidden && view.editor.frame.midX == 679, "paused panels stayed visible")
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == 26, "paused title did not settle")
        try checkPath(view)
        try checkHeading(view, expanded: false)
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == regular, "paused title did not restore")
        let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
        // The title bar may detach before the desktop space transition completes.
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        view.changingSpace = true
        for lamp in lights { lamp.isHidden = true }
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == regular, "lost window clearance while leaving full screen")
        view.changingSpace = false
        for lamp in lights { lamp.isHidden = false }
        // Titlebar fades can temporarily set alpha to zero, without removing its controls.
        for lamp in lights { lamp.alphaValue = 0 }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        for lamp in lights { lamp.alphaValue = 1 }
        try check(avatar.frame.minY == regular,
                  "title under traffic lights after fade: \(avatar.frame.minY), expected \(regular)")
        for lamp in lights { lamp.isHidden = true }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        try check(avatar.frame.minY == 26, "phantom traffic-light gap with sidebar collapsed")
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
        try await frame(view, "overlay did not unfold") { left.frame.maxX == 318 }
        view.window?.sendEvent(key(51, "\u{7f}"))
        view.window?.sendEvent(key(36, "\r"))
        try check(view.window?.firstResponder !== view.editor.input && view.editor.input.string == "保留",
                  "overlay passed keys to editor")
        let target = card.buttons[0]
        let point = target.convert(NSPoint(x: target.bounds.midX, y: target.bounds.midY), to: view.superview)
        let exposed = view.convert(NSPoint(x: view.bounds.maxX - 24, y: view.bounds.midY), to: view.superview)
        try check(view.hitTest(point) !== target && view.hitTest(exposed) === view.veil,
                  "approval leaked through the sidebar or the outside dismissal target disappeared")
        view.veil.performClick(nil)
        try check(card.covered && !target.isEnabled, "approval resumed during dismissal")
        try await frame(view, "overlay or its shadow remained") { left.isHidden && !card.covered }
        try check(!target.isEnabled && view.hitTest(point) === target, "approval guard or hit testing was not restored")
        try check(view.window?.firstResponder === view.editor.input && view.editor.input.selectedRange() == selection,
                  "lost editor selection")
        view.window?.sendEvent(key(51, "\u{7f}"))
        try check(view.editor.input.string == "留", "editor did not receive Delete")
        edges.append(Int(left.frame.maxX))
        try await panelReflow(view)
        return edges
    }

    @MainActor private final class ReflowCounter: NSObject {
        var count = 0
        @objc func edited(_ notice: Notification) {
            if let storage = notice.object as? NSTextStorage, storage.editedMask.contains(.editedCharacters) {
                count += 1
            }
        }
    }

    private static func panelReflow(_ view: Workspace) async throws {
        var chat = try state()
        chat.selected = "阅读"
        chat.rights = .edit
        view.update(chat)
        resize(view, 1160, 680)
        if view.sidebar.isHidden { view.toggleSidebar() }
        let transcript = view.transcript
        let lines = (0..<36).map { i in
            TranscriptLine(id: String(i), role: i.isMultiple(of: 2) ? "user" : "assistant",
                           text: String(repeating: "确认折展中保持 `代码` 与选区。", count: 4), thinking: nil)
        }
        transcript.render(lines, conversation: chat.selected, streamingID: nil)
        transcript.reveal("12")
        chat.focused = true
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        guard let pane = transcript.subviews.compactMap({ $0 as? NSScrollView }).first,
              let doc = pane.documentView as? TranscriptDocument, let storage = doc.textStorage,
              let row = doc.blocks.first(where: { $0.id == "12" }), let anchor = transcript.readingID
        else { throw InspectionFailure("missing panel transcript or reading anchor") }
        let selection = NSRange(location: row.range.location, length: 3)
        doc.setSelectedRange(selection)
        let observer = ReflowCounter()
        NotificationCenter.default.addObserver(observer, selector: #selector(ReflowCounter.edited),
                                               name: NSTextStorage.willProcessEditingNotification, object: storage)
        defer { NotificationCenter.default.removeObserver(observer) }
        for side in [false, true] {
            // At 1160 both sidebar positions already reach the 768 pt cap.
            if side { resize(view, 960, 680) }
            func toggle() { if side { view.toggleSidebar() } else { view.toggleInspector() } }
            let start = transcript.frame.width
            observer.count = 0
            toggle()
            try await frame(view, "missing middle column") {
                transcript.frame.width != start && (side ? !view.sidebar.isHidden : transcript.frame.width > 450)
            }
            try check(transcript.frame.width == view.editor.frame.width && pane.frame.width <= transcript.bounds.width &&
                      abs(view.editor.frame.midX - pane.convert(pane.bounds, to: view).midX) <= 1,
                      "reading column drifted from input")
            try await frame(view, "reading column did not settle") {
                (side ? view.sidebar.isHidden : transcript.frame.width == 450) && pane.frame.width == transcript.bounds.width
            }
            try check(observer.count <= 1, "panel slide rewrote fixed history \(observer.count) times")
            try check(doc.selectedRange() == selection && transcript.readingID == anchor, "reflow lost selection or anchor")
            observer.count = 0
            if !side {
                toggle()
                try await frame(view, "missed panel reversal") {
                    transcript.frame.width > 450 && transcript.frame.width < start
                }
                toggle()
                try await frame(view, "reversal missed the narrow column") { transcript.frame.width == 450 }
                try check(observer.count == 0, "reversal rebuilt an unchanged narrow column")
            }
            toggle()
            try await frame(view, "reading width not restored") {
                transcript.frame.width == start && pane.frame.width == start
            }
            try check(observer.count <= 1, "reverse slide rewrote fixed history \(observer.count) times")
            try check(doc.selectedRange() == selection && transcript.readingID == anchor, "return lost selection or anchor")
        }
        resize(view, 960, 680)
        view.toggleSidebar()
        try await frame(view, "sidebar remained visible") { view.sidebar.isHidden }
        let drawer = view.reading.drawer
        drawer.present()
        try await frame(view, "reading drawer never docked") { drawer.alphaValue == 1 && !drawer.coversInput }
        let docked = pane.frame.width
        for opening in [true, false] {
            observer.count = 0
            view.toggleSidebar()
            try await frame(view, "missing intermediate drawer width") {
                view.sidebar.frame.maxX > 78 && view.sidebar.frame.maxX < 318
            }
            try check(pane.frame.width >= docked && drawer.coversInput && view.editor.covered,
                      "drawer over-compressed the transcript or left a covered editor active")
            try await frame(view, "drawer did not change modes with sidebar") {
                (opening ? view.sidebar.frame.maxX == 318 : view.sidebar.isHidden) &&
                    drawer.coversInput == opening && pane.frame.width == transcript.bounds.width
            }
            try check(observer.count <= 1, "drawer threshold rewrote fixed history \(observer.count) times")
            try check((opening ? pane.frame.width > docked : pane.frame.width == docked) &&
                      doc.selectedRange() == selection && transcript.readingID == anchor,
                      "drawer mode change lost column, selection or anchor")
        }
        chat.approval = .approve(token: "overlap", description: "抽屉不得批准")
        chat.canApprove = true
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        var actions = [Choice]()
        view.card.onChoice = { actions.append($0) }
        func blocked() throws {
            try check(view.card.covered && !view.card.buttons[0].isEnabled, "partly covered approval enabled")
            _ = view.handle(key(36, "\r", .control))
            try check(actions.isEmpty, "approval shortcut escaped through a moving drawer")
        }
        drawer.dismissDrawer()
        try await frame(view, "drawer skipped closing frame") { view.exposure > 0.1 && view.exposure < 0.95 }
        try blocked()
        drawer.present()
        view.layoutSubtreeIfNeeded()
        try blocked()
        try await frame(view, "drawer reversal did not settle") { view.exposure == 1 && !view.card.covered }
        drawer.dismissDrawer()
        try await frame(view, "second drawer close skipped motion") { view.exposure > 0 && view.exposure < 1 }
        try blocked()
        try await frame(view, "closed drawer kept approval covered") { view.exposure == 0 && !view.card.covered }
        try check(!view.card.buttons[0].isEnabled, "approval timer survived a moving drawer")
    }

    static func stage(_ view: Workspace) async throws -> [String] {
        var live = try state()
        view.look.setTheme(.dark)
        view.update(live)
        let editor = view.editor
        let avatar = view.cat
        guard let window = view.window, window.makeFirstResponder(editor.input) else {
            throw InspectionFailure("expected welcome focus")
        }
        for (w, h, width) in [(1280, 807, 720), (640, 480, 608)] {
            resize(view, w, h)
            try check(editor.frame.size == NSSize(width: width, height: 148) &&
                      view.cat === avatar && avatar.frame.width == avatar.frame.height && !avatar.isHidden &&
                      (w == 1280 ? avatar.frame.width == 128 : (44...128).contains(avatar.frame.width)),
                      "welcome spacing at \(w): \(avatar.frame), \(editor.frame)")
            try check(avatar.frame.midX == editor.frame.midX && avatar.frame.maxY < editor.frame.minY &&
                      editor.frame.maxY < view.status.frame.minY, "avatar and editor no longer aligned")
        }
        resize(view, 1280, 807)
        live.focused = true
        view.update(live)
        let single = editor.frame.height
        let top = editor.frame.minY
        try check(window.makeFirstResponder(nil), "cannot blur the welcome tray")
        view.layoutSubtreeIfNeeded()
        try await frame(view, "no intermediate frame while blurring") {
            editor.frame.height > 94 && editor.frame.height < 148 && editor.frame.minY == top
        }
        try check(window.makeFirstResponder(editor.input), "cannot refocus the moving tray")
        view.layoutSubtreeIfNeeded()
        try await frame(view, "rapid reversal left a compact or displaced tray") {
            editor.frame.height == single && editor.frame.minY == top && editor.bar.rootView.expanded
        }
        editor.replace("首行\n次行")
        view.layoutSubtreeIfNeeded()
        let target: CGFloat = 172
        try check(editor.preferredHeight == target && editor.frame.height == single, "missing multiline measurement")
        usleep(180_000)
        try await frame(view, "multiline editor jumped") {
            editor.frame.height > single && editor.frame.height < target
        }
        try await frame(view, "multiline editor did not settle") { editor.frame.height == target }
        let welcome = editor.frame
        let logo = view.cat.frame
        editor.replace("")
        try await frame(view, "draft did not shrink") { editor.frame.height == single }
        try check(editor.frame.origin == welcome.origin && view.cat.frame == logo && view.cat.alphaValue == 1,
                  "line growth shifted the welcome tray before send")
        editor.pasteText(String(repeating: "样例\n", count: 100))
        try await frame(view, "attachment shelf never appeared") { editor.frame.height > single }
        try check(!editor.attachments.items.isEmpty && editor.frame.origin == welcome.origin &&
                  view.cat.frame == logo && view.cat.alphaValue == 1, "attachment shifted the welcome tray")
        editor.attachments.items = []
        editor.replace("首行\n次行")
        try await frame(view, "welcome draft did not return") { editor.frame.height == target }
        var chat = live
        chat.selected = "A"
        chat.rights = .edit
        chat.waitingForReceipt = true
        view.update(chat)
        try check(view.transcript.alphaValue == 1, "first question hidden behind conversation fade")
        chat.waitingForReceipt = false
        view.update(chat)
        try await frame(view, "welcome switched without moving the editor") {
            editor.frame.maxY > welcome.maxY && editor.frame.maxY < view.status.frame.minY - 16 &&
                view.cat === avatar && !avatar.isHidden && avatar.frame.width > 56 && avatar.frame.width < logo.width
        }
        view.update(live)
        try await frame(view, "welcome left stale content") {
            editor.frame == welcome && view.transcript.isHidden && !view.cat.isHidden && view.cat.alphaValue == 1 &&
                avatar.frame == logo && avatar.alphaValue == 1
        }
        var results = [editor.input.string, view.transcript.isHidden ? "欢迎" : "会话"]
        chat.focused = false
        view.update(chat)
        view.layoutSubtreeIfNeeded()
        try check(!view.transcript.isHidden && view.transcript.alphaValue == 1
                  && editor.frame.maxY == view.status.frame.minY - 16, "inactive transition lingered")
        try check(view.cat === avatar && !avatar.isHidden && avatar.frame.size == NSSize(width: 56, height: 56) &&
                  avatar.frame.midX == editor.frame.midX && avatar.frame.maxY < view.transcript.frame.minY,
                  "conversation avatar missing or outside the header")
        results.append(view.transcript.isHidden ? "欢迎" : "会话")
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

    static func interruptResize(_ view: Workspace, with key: NSEvent) throws {
        let divider = view.divider
        guard let window = view.window, !divider.isHidden else { throw InspectionFailure("missing resize handle") }
        let before = view.sidebar.frame
        let start = divider.convert(NSPoint(x: divider.bounds.midX, y: divider.bounds.midY), to: nil)
        func mouse(_ type: NSEvent.EventType, _ dx: CGFloat) throws -> NSEvent {
            let point = NSPoint(x: start.x + dx, y: start.y)
            guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)
            else { throw InspectionFailure("cannot create resize event") }
            return event
        }
        divider.mouseDown(with: try mouse(.leftMouseDown, 0))
        divider.mouseDragged(with: try mouse(.leftMouseDragged, 48))
        view.layoutSubtreeIfNeeded()
        try check(divider.dragging && view.sidebar.frame.width > before.width, "drag did not preview a wider list")
        window.sendEvent(key)
        try check(!divider.dragging, "shortcut \(key.keyCode) did not cancel the drag")
        divider.mouseUp(with: try mouse(.leftMouseUp, 48))
        view.layoutSubtreeIfNeeded()
        try check(view.sidebar.frame == before, "key interruption committed a resize")
    }

    static func checkDivider(_ view: Workspace) throws {
        guard let window = view.window else { throw InspectionFailure("missing divider window") }
        let divider = view.divider
        let editor = view.editor
        let original = editor.input.string
        editor.replace("拖动时保留")
        defer { editor.replace(original) }
        func at(_ width: CGFloat) throws {
            view.layoutSubtreeIfNeeded()
            let right = 78 + width
            try check(view.sidebar.frame.maxX == right && view.sidebar.isHidden == (width == 0),
                      "expected \(width) pt list, got \(view.sidebar.frame)")
            try check(divider.frame.width == 16 && divider.frame.midX == right &&
                      !divider.isHiddenOrHasHiddenAncestor && view.rail.frame.maxX == 78,
                      "divider left the visible edge \(divider.frame)")
            try check(abs(editor.frame.midX - (right + view.bounds.width) / 2) <= 1 &&
                      editor.input.string == "拖动时保留", "drag shifted draft or content center")
        }
        func drag(_ offsets: [CGFloat], cancel: Bool = false) throws {
            let start = divider.convert(NSPoint(x: divider.bounds.midX, y: divider.bounds.midY), to: nil)
            try check(view.hitTest(start) === divider, "divider lost its hit target")
            func event(_ type: NSEvent.EventType, _ delta: CGFloat) throws -> NSEvent {
                let point = NSPoint(x: start.x + delta, y: start.y)
                guard let mouse = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                    context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)
                else { throw InspectionFailure("cannot create resize event") }
                return mouse
            }
            let down = try event(.leftMouseDown, 0)
            try check(divider.acceptsFirstMouse(for: down), "first drag only activated the window")
            let right = try event(.rightMouseDown, 0)
            try check(!divider.acceptsFirstMouse(for: right), "divider intercepted unrelated activation")
            divider.mouseDown(with: down)
            for offset in offsets {
                divider.mouseDragged(with: try event(.leftMouseDragged, offset))
                view.layoutSubtreeIfNeeded()
            }
            if cancel { try check(view.handle(key(53, "")), "Escape ignored during resize") }
            divider.mouseUp(with: try event(.leftMouseUp, offsets.last ?? 0))
        }
        try at(240)
        try drag([40, 100, 65])
        try at(305)
        try drag([500])
        try at(420)
        resize(view, 840, 680)
        try at(342)
        resize(view, 1280, 820)
        try at(420)
        try drag([-160], cancel: true)
        try at(420)
        try drag([-195])
        try at(240)
        try drag([-221])
        try at(0)
        try drag([63])
        try at(0)
        try drag([64])
        try at(240)
        try drag([2])
        try at(0)
        view.rail.chat.performClick(nil)
        try at(240)
        try check(window.makeFirstResponder(divider), "resize handle cannot take focus")
        divider.keyDown(with: key(124, "\u{f703}"))
        try at(264)
        divider.keyDown(with: key(124, "\u{f703}", .shift))
        try at(360)
        divider.keyDown(with: key(115, "\u{f729}"))
        try at(240)
        divider.keyDown(with: key(49, " "))
        try at(0)
        divider.keyDown(with: key(36, "\r"))
        try at(240)
        try check(divider.accessibilityRole() == .splitter && divider.accessibilityPerformIncrement(),
                  "resize handle inaccessible to VoiceOver")
        try at(264)
        try check(divider.accessibilityPerformDecrement(), "VoiceOver decrement unavailable")
        try at(240)
        try check(divider.accessibilityPerformPress(), "VoiceOver collapse unavailable")
        try at(0)
        try check(divider.accessibilityPerformPress(), "VoiceOver expand unavailable")
        try at(240)
        window.makeFirstResponder(nil)
        resize(view, 839, 680)
        try check(divider.isHidden && view.sidebar.isHidden && view.rail.isHidden, "narrow drag target blocked the editor")
        try check(!divider.accessibilityPerformIncrement(), "hidden splitter accepted resize")
        resize(view, 840, 680)
        try at(240)
        resize(view, 1280, 820)
    }
}
