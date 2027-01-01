import AppKit
import SwiftUI
import OmpClient

extension ShellChecks {
    static func panels(_ view: Workspace) async throws -> [Int] {
        var live = try state()
        live.focused = true
        view.update(live)
        resize(view, 1280, 807)
        let rail = view.rail
        let regular = rail.portraitFrame.minY
        guard let window = view.window, let zoom = window.standardWindowButton(.zoomButton) else {
            throw InspectionFailure("missing window controls")
        }
        try check(regular >= zoom.convert(zoom.bounds, to: view.rail).maxY && regular == 36, "traffic lights overlap or excess gap")
        live.focused = false
        view.update(live)
        view.setFullScreen(true)
        try await frame(view, "full screen skipped intermediate frames") {
            (27..<regular).contains(rail.portraitFrame.minY)
        }
        live.focused = true
        view.update(live)
        try await frame(view, "full screen avatar did not settle") { rail.portraitFrame.minY == 26 }
        try checkHeading(view, expanded: true)
        view.setFullScreen(false)
        try await frame(view, "return skipped intermediate frames") {
            (27..<regular).contains(rail.portraitFrame.minY)
        }
        let midExit = rail.portraitFrame.minY
        live.focused = false
        view.update(live)
        view.layoutSubtreeIfNeeded()
        try check(rail.portraitFrame.minY == midExit, "focus transition snapped title")
        live.focused = true
        view.update(live)
        try await frame(view, "return did not clear lights") { rail.portraitFrame.minY == regular }
        view.setFullScreen(true)
        try await frame(view, "missed second full-screen entry") { rail.portraitFrame.minY == 26 }
        view.changingSpace = true
        view.setFullScreen(false)
        view.restoreWindowedTitle()
        view.layoutSubtreeIfNeeded()
        try check(rail.portraitFrame.minY == regular && !view.changingSpace, "stalled display link left title on lights")
        let left = view.sidebar
        guard let right = left.superview?.subviews.first(where: { $0 is Inspector }) else {
            throw InspectionFailure("missing inspector")
        }
        try check(view.handle(key(11, "b", .control)), "Ctrl+B")
        try await frame(view, "left panel skipped intermediate frames") {
            left.frame.maxX > 78 && left.frame.maxX < 320 && !left.isHidden
        }
        try checkPath(view)
        let pivot = left.frame.maxX
        try check(abs(view.editor.frame.midX - (1280 + pivot) / 2) <= 1, "composer left the moving center")
        view.toggleSidebar()
        view.layoutSubtreeIfNeeded()
        try check(abs(left.frame.maxX - pivot) <= 1, "reversal jumped")
        try await frame(view, "sidebar did not reopen") { left.frame.maxX == 320 && !left.isHidden }
        var edges = [Int(left.frame.maxX)]
        view.toggleInspector()
        try await frame(view, "right panel skipped intermediate frames") {
            right.frame.minX > 920 && right.frame.minX < 1280 && !right.isHidden
        }
        try check(right.frame.width == 360 && abs(view.editor.frame.midX - (320 + right.frame.minX) / 2) <= 1,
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
        try check(rail.portraitFrame.minY == 26, "paused title did not settle")
        try checkPath(view)
        try checkHeading(view, expanded: false)
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(rail.portraitFrame.minY == regular, "paused title did not restore")
        let lights = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap { window.standardWindowButton($0) }
        // The title bar may detach before the desktop space transition completes.
        view.setFullScreen(true)
        view.layoutSubtreeIfNeeded()
        view.changingSpace = true
        for lamp in lights { lamp.isHidden = true }
        view.setFullScreen(false)
        view.layoutSubtreeIfNeeded()
        try check(rail.portraitFrame.minY == regular, "lost window clearance while leaving full screen")
        view.changingSpace = false
        for lamp in lights { lamp.isHidden = false }
        // Titlebar fades can temporarily set alpha to zero, without removing its controls.
        for lamp in lights { lamp.alphaValue = 0 }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        for lamp in lights { lamp.alphaValue = 1 }
        try check(rail.portraitFrame.minY == regular,
                  "title under traffic lights after fade: \(rail.portraitFrame.minY), expected \(regular)")
        for lamp in lights { lamp.isHidden = true }
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
        try check(rail.portraitFrame.minY == 26, "phantom traffic-light gap with sidebar collapsed")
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
        try await frame(view, "overlay did not unfold") { left.frame.maxX == 320 }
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
        try await portraitContinuity(view)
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

    private static func portraitContinuity(_ view: Workspace) async throws {
        var chat = try state()
        chat.selected = "portrait"
        chat.rights = .edit
        chat.focused = true
        chat.active = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"turn","conversation":"portrait","seq":1,"state":"running"}"#.utf8))
        view.update(chat)
        resize(view, 1440, 900)
        view.layoutSubtreeIfNeeded()
        let actor = view.cat
        // Exercise a fresh four-character stage, the foreground truncation case.
        view.updateActivity(active: chat.active, tools: [], bytes: 3, sequence: 1)
        view.layoutSubtreeIfNeeded()
        let broadcast = view.nameplate.broadcast
        guard let stageLabel = broadcast.subviews.compactMap({ $0 as? NSTextField }).first,
              let font = stageLabel.font else { throw InspectionFailure("missing broadcast label") }
        let width = (stageLabel.stringValue as NSString).size(withAttributes: [.font: font]).width
        try check(stageLabel.stringValue == "正在回复" && stageLabel.frame.width >= ceil(width) + 6,
                  "short Chinese broadcast clipped to \(stageLabel.frame.width) pt for \(width) pt of text")
        let running = Data(#"{"id":"turn","conversation":"portrait","toolCallId":"one","tool":"read","summary":"read · 处理中","seq":1,"state":"running"}"#.utf8)
        let event = try JSONDecoder().decode(ToolProgress.self, from: running)
        view.updateActivity(active: chat.active, tools: [event], bytes: 0, sequence: 0)
        try check(broadcast.stage?.text == event.summary && broadcast.stage?.tone == .active,
                  "broadcast ignored the public tool stage")
        if view.look.animatesControls {
            let started = CACurrentMediaTime()
            broadcast.tick(at: started)
            let before = broadcast.layer?.opacity
            broadcast.tick(at: started + 0.05)
            let middle = broadcast.layer?.opacity
            try check(before.map { start in middle.map { $0 > start && $0 < 1 } ?? false } == true,
                      "broadcast stage skipped the entering frame")
            view.updateActivity(active: chat.active, tools: [event], bytes: 0, sequence: 0)
            try check(broadcast.layer?.opacity == middle, "same call restarted broadcast")
            broadcast.pause()
            broadcast.tick(at: started + 0.4)
            try check(broadcast.layer?.opacity == 1, "active pulse restarted the completed transition")
        }

        func actors(in parent: NSView) -> [CatboyView] {
            parent.subviews.flatMap { child -> [CatboyView] in
                if let live = child as? CatboyView { return [live] }
                return actors(in: child)
            }
        }
        view.toggleInspector()
        if view.look.animatesControls {
            try await frame(view, "portrait teleported into the inspector") {
                actor.frame.width > 56 && actor.frame.width < 128
            }
            let progress = view.drawer
            view.drawer = 0.9
            view.layoutSubtreeIfNeeded()
            let edit = view.inspector.profileEdit
            try check(!edit.isHidden && abs(edit.frame.midX - actor.frame.midX - actor.frame.width * 0.4) <= 1 &&
                      abs(edit.frame.midY - actor.frame.minY - actor.frame.height * 0.9) <= 1,
                      "appearance button detached from the moving portrait")
            view.drawer = progress
        }
        try await frame(view, "portrait did not reach the inspector") { view.drawer == 1 }
        try check(actors(in: view) == [actor] && actor.frame.width == 128 &&
                  abs(actor.frame.midX - view.inspector.frame.midX) <= 1,
                  "more than one portrait or wrong inspector position")
        view.activatePortrait()
        try await frame(view, "inspector did not close") { view.drawer == 0 }

        guard let url = URL(string: "local://picked-portrait/guide.md") else {
            throw InspectionFailure("invalid preview fixture")
        }
        let original = view.reading.localText
        view.reading.localText = { target in target == url ? "会话资料预览\n保持原阅览位置" : original?(target) }
        defer { view.reading.localText = original }
        view.openReadingURL(url)
        let reader = view.reading.drawer
        try await frame(view, "preview failed to split") { view.exposure == 1 }
        try check(reader.presented && !reader.coversInput && !reader.text.string.isEmpty &&
                  actor.frame.width == 56, "split preview lost its chat portrait")
        try check(view.window?.makeFirstResponder(reader.text) == true, "right reader did not accept focus")
        reader.text.setSelectedRange(.init(location: 1, length: 1))
        let before = reader.frame
        let selected = reader.text.selectedRange()
        let scroll = reader.text.enclosingScrollView?.contentView.bounds.origin
        view.activatePortrait()
        try await frame(view, "preview profile did not float") { view.drawer == 1 }
        try check(view.profileIsFloating && view.inspector.frame.width == 444 &&
                  view.inspector.frame.maxX < reader.frame.minX && view.profileVeil.frame.maxX == reader.frame.minX &&
                  actors(in: view) == [actor] && actor.frame.width == 128 &&
                  reader.frame == before && reader.text.selectedRange() == selected &&
                  view.window?.firstResponder === reader.text,
                  "floating profile took focus, reflowed or replaced the right preview")
        try check(view.window?.makeFirstResponder(view.inspector.host) == true, "profile did not accept focus")
        try check(view.handle(key(53, "")), "Escape did not shut the profile")
        if view.look.animatesControls {
            try await frame(view, "profile did not animate closed") { view.drawer > 0 && view.drawer < 1 }
            view.activatePortrait()
            try await frame(view, "profile did not reverse opening") { view.showInspector && view.drawer == 1 }
            try check(view.handle(key(53, "")), "Escape did not shut the reopened profile")
        }
        try await frame(view, "profile remained visible") { view.drawer == 0 }
        try check(reader.presented && reader.frame == before && reader.text.selectedRange() == selected &&
                  reader.text.enclosingScrollView?.contentView.bounds.origin == scroll &&
                  view.window?.firstResponder === reader.text, "preview lost focus or reading state")

        reader.zoom.performClick(nil)
        try await frame(view, "full preview did not rehome the portrait") { view.enlargement == 1 }
        try check(actors(in: view) == [actor] && actor.frame.width == 48 &&
                  actor.frame.midX == view.rail.frame.midX && view.nameplate.isHidden, "full preview left the portrait in chat")
        view.activatePortrait()
        try await frame(view, "portrait did not restore the split preview") { view.enlargement == 0 }
        try check(reader.presented && actors(in: view) == [actor], "restoring split opened a new pane")
        view.reading.close()
        try await frame(view, "closing reader did not return the portrait") { view.exposure == 0 }

        chat.active = try JSONDecoder().decode(Run.self, from: Data(
            #"{"id":"turn","conversation":"portrait","seq":2,"state":"completed"}"#.utf8))
        view.update(chat)
        try check(broadcast.stage?.tone == .complete, "received terminal run did not complete the broadcast")
        broadcast.tick(at: CACurrentMediaTime())
        broadcast.tick(at: CACurrentMediaTime() + 1)
        try check(!broadcast.isMoving, "completion kept the running loop")
        chat.selected = "other"
        chat.active = nil
        view.update(chat)
        view.updateActivity(active: nil, tools: [event], bytes: 0, sequence: 0)
        try check(broadcast.stage == nil, "previous conversation's tool leaked into the new stage")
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
        guard let jump = transcript.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == "回到底部" })
        else { throw InspectionFailure("missing return to latest action") }
        let tray = view.editor.frame, history = pane.documentVisibleRect.minY
        let reader = transcript.frame, jumpY = jump.frame.minY
        try check(view.window?.makeFirstResponder(view.editor.input) == true && view.handle(key(48, "\t")),
                  "cannot visit conversation tools while reading")
        try check(view.editor.toolFocus == .model, "model not focused")
        try check(view.editor.frame == tray && transcript.frame == reader &&
                  jump.frame.minY == jumpY && !jump.isHidden, "tools covered the return to latest action")
        try check(transcript.readingID == anchor && abs(pane.documentVisibleRect.minY - history) <= 1,
                  "tool focus jumped away from history")
        jump.performClick(nil)
        try check(transcript.readingID == nil && abs(pane.documentVisibleRect.maxY - doc.bounds.maxY) <= 1,
                  "return to latest missed the tail while browsing tools")
        try check(view.handle(key(53, "\u{1b}")) && view.window?.firstResponder === view.editor.input,
                  "Escape failed to return to the draft")
        try check(view.editor.toolFocus == nil, "Escape left toolbar focused")
        try check(transcript.frame == reader && view.editor.frame == tray && transcript.readingID == nil &&
                  abs(pane.documentVisibleRect.maxY - doc.bounds.maxY) <= 1, "leaving tools lost the pinned tail")
        transcript.reveal("12")
        let selection = NSRange(location: row.range.location, length: 3)
        doc.setSelectedRange(selection)
        let observer = ReflowCounter()
        let profileColumn: CGFloat = 430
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
                transcript.frame.width != start && (side ? !view.sidebar.isHidden : transcript.frame.width > profileColumn)
            }
            try check(transcript.frame.width == view.editor.frame.width - 18 && pane.frame.width <= transcript.bounds.width &&
                      abs(view.editor.frame.midX - pane.convert(pane.bounds, to: view).midX) <= 1,
                      "reading column drifted from input")
            try await frame(view, "reading column did not settle") {
                (side ? view.sidebar.isHidden : transcript.frame.width == profileColumn) && pane.frame.width == transcript.bounds.width
            }
            try check(observer.count <= 1, "panel slide rewrote fixed history \(observer.count) times")
            try check(doc.selectedRange() == selection && transcript.readingID == anchor, "reflow lost selection or anchor")
            observer.count = 0
            if !side {
                toggle()
                try await frame(view, "missed panel reversal") {
                    transcript.frame.width > profileColumn && transcript.frame.width < start
                }
                toggle()
                try await frame(view, "reversal missed the narrow column") { transcript.frame.width == profileColumn }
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
                view.sidebar.frame.maxX > 78 && view.sidebar.frame.maxX < 320
            }
            try check(pane.frame.width >= docked && drawer.coversInput && view.editor.covered,
                      "drawer over-compressed the transcript or left a covered editor active")
            try await frame(view, "drawer did not change modes with sidebar") {
                (opening ? view.sidebar.frame.maxX == 320 : view.sidebar.isHidden) &&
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

    private static func welcomeTools(_ view: Workspace, _ window: NSWindow) async throws {
        let editor = view.editor, location = editor.location
        let tray = editor.frame, title = view.greeting.frame, avatar = view.cat.frame
        let over = NSPoint(x: tray.width - 20, y: tray.height / 2)
        try check(window.makeFirstResponder(location.disclosure) && location.disclosure.accessibilityPerformPress(),
                  "work location not keyboard or accessibility reachable")
        view.layoutSubtreeIfNeeded()
        guard let card = location.card else { throw InspectionFailure("missing work location details") }
        try check(location.isExpanded && card.superview === view.backdrop && view.bounds.contains(card.frame) &&
                  card.frame.minY >= location.convert(location.bounds, to: view).maxY,
                  "work location escaped the title or window")
        let fields = card.subviews.compactMap { $0 as? NSScrollView }.first?.documentView?.subviews
            .compactMap { $0 as? NSTextField }.filter(\.isSelectable).map(\.stringValue)
        try check(fields == ["本机", editor.workspace.value, editor.branch.value], "work location truncated its values")
        try check(editor.toolFocus == nil && view.handle(key(53, "\u{1b}")) && !location.isExpanded &&
                  window.firstResponder === location.disclosure, "location lost focus or activated the tools")
        try check(view.handle(key(36, "\r")) && location.isExpanded, "Return did not reopen the work location")
        guard let click = NSEvent.mouseEvent(with: .leftMouseDown, location: editor.convert(over, to: nil),
                modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
                eventNumber: 0, clickCount: 1, pressure: 1) else { throw InspectionFailure("outside click") }
        location.dismissIfOutside(click)
        try check(!location.isExpanded && window.makeFirstResponder(editor.input), "outside click kept location open")
        let input = editor.input
        let bar = editor.bar
        let start = bar.frame
        guard let scroll = input.enclosingScrollView else { throw InspectionFailure("missing editor scroll view") }
        try check(start.minY == 67 && start.height == 32 && !bar.isHiddenOrHasHiddenAncestor &&
                  scroll.frame.maxY < start.minY, "pinned actions overlap the text line")
        try check(view.handle(key(48, "\t")) && editor.toolFocus == .model, "keyboard missed pinned model")
        try await Task.sleep(for: .milliseconds(310))
        view.layoutSubtreeIfNeeded()
        try check(bar.frame == start && editor.frame == tray && view.greeting.frame == title && view.cat.frame == avatar,
                  "toolbar focus moved welcome content")
        try check(view.handle(key(53, "\u{1b}")) && window.firstResponder === input, "could not leave toolbar")
        input.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0), replacementRange: input.selectedRange())
        try check(input.hasMarkedText() && editor.toolFocus == nil && !view.handle(key(48, "\t")), "tools captured IME")
        input.endComposition()
        view.layoutSubtreeIfNeeded()
        try check(view.greeting.frame == title && view.cat.frame == avatar && editor.frame == tray &&
                  bar.frame == start, "composition moved the toolbar")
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
            try checkPath(view)
            try check(editor.frame.size == NSSize(width: width, height: 112) && !editor.bar.isHiddenOrHasHiddenAncestor &&
                      view.cat === avatar && avatar.frame.width == avatar.frame.height && !avatar.isHidden &&
                      (w == 1280 ? avatar.frame.width == 128 : (44...128).contains(avatar.frame.width)),
                      "welcome spacing at \(w): \(avatar.frame), \(editor.frame)")
            try check(avatar.frame.midX == editor.frame.midX && avatar.frame.maxY < editor.frame.minY &&
                      editor.frame.maxY < view.status.frame.minY, "avatar and editor no longer aligned")
        }
        resize(view, 1280, 807)
        live.focused = true
        view.update(live)
        try await welcomeTools(view, window)
        let single = editor.frame.height
        editor.replace("首行\n次行")
        view.layoutSubtreeIfNeeded()
        let target: CGFloat = 136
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
        chat.waitingForReceipt = false
        chat.approval = .approve(token: "pending", description: "需要确认")
        view.update(chat)
        resize(view, 640, 480)
        let card = view.card
        let tray = view.editor.frame, approval = card.frame
        try check(tray.minY - approval.maxY == 12, "incorrect spacing above the pinned tools")
        view.look.toggleMotion()
        view.layoutSubtreeIfNeeded()
        try check(!editor.bar.rootView.canInspect && editor.frame == tray && !editor.bar.isHiddenOrHasHiddenAncestor &&
                  card.frame == approval && card.frame.maxY < editor.frame.minY,
                  "pinned controls covered or shifted the approval")
        try check(window.makeFirstResponder(editor.input), "approval draft could not take focus")
        editor.input.insertText("字", replacementRange: editor.input.selectedRange())
        view.layoutSubtreeIfNeeded()
        try check(view.editor.toolFocus == nil && view.editor.frame == tray && card.frame == approval &&
                  card.state == chat.approval && !card.buttons[0].isEnabled,
                  "typing changed the approval with motion disabled")
        view.look.toggleMotion()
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
        try at(242)
        try drag([40, 100, 65])
        try at(307)
        try drag([500])
        try at(420)
        resize(view, 840, 680)
        try at(342)
        resize(view, 1280, 820)
        try at(420)
        try drag([-160], cancel: true)
        try at(420)
        try drag([-195])
        try at(242)
        try drag([-223])
        try at(0)
        try drag([63])
        try at(0)
        try drag([64])
        try at(242)
        try drag([2])
        try at(0)
        view.rail.chat.performClick(nil)
        try at(242)
        try check(window.makeFirstResponder(divider), "resize handle cannot take focus")
        divider.keyDown(with: key(124, "\u{f703}"))
        try at(266)
        divider.keyDown(with: key(124, "\u{f703}", .shift))
        try at(362)
        divider.keyDown(with: key(115, "\u{f729}"))
        try at(242)
        divider.keyDown(with: key(49, " "))
        try at(0)
        divider.keyDown(with: key(36, "\r"))
        try at(242)
        try check(divider.accessibilityRole() == .splitter && divider.accessibilityPerformIncrement(),
                  "resize handle inaccessible to VoiceOver")
        try at(266)
        try check(divider.accessibilityPerformDecrement(), "VoiceOver decrement unavailable")
        try at(242)
        try check(divider.accessibilityPerformPress(), "VoiceOver collapse unavailable")
        try at(0)
        try check(divider.accessibilityPerformPress(), "VoiceOver expand unavailable")
        try at(242)
        window.makeFirstResponder(nil)
        resize(view, 839, 680)
        try check(divider.isHidden && view.sidebar.isHidden && view.rail.isHidden, "narrow drag target blocked the editor")
        try check(!divider.accessibilityPerformIncrement(), "hidden splitter accepted resize")
        resize(view, 840, 680)
        try at(242)
        resize(view, 1280, 820)
    }
}
