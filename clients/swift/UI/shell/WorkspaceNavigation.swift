import AppKit

extension Workspace {
    func bindNavigation() {
        for button in [veil, profileVeil] {
            button.isBordered = false
            button.isTransparent = true
            button.wantsLayer = true
            button.setAccessibilityLabel(button === veil ? "关闭侧边栏" : "关闭年糕资料")
            button.target = self
            button.action = #selector(dismissOverlay)
            button.isHidden = true
        }
        let profile: () -> Void = { [weak self] in self?.toggleInspector() }
        cat.onPress = { [weak self] in self?.activatePortrait() }
        nameplate.perform = profile
        rail.activity.perform = profile
        strip.openSide.perform = { [weak self] in self?.toggleSidebar() }
        rail.chat.perform = strip.openSide.perform
        rail.search.perform = { [weak self] in
            guard let self, !backdrop.coveredByPanel, !editor.input.hasMarkedText(),
                  state.approval == nil, state.review == nil else { return }
            dismissOverlay()
            openShortcuts(.sessions)
        }
        strip.stop.perform = { [weak self] in
            guard let self, editor.interruptible else { return }
            editor.send.performClick(nil)
        }
        strip.more.perform = { [weak self] in
            guard let self else { return }
            sidebar.showMenu(from: strip.more)
        }
        rail.more.perform = { [weak self] in
            guard let self else { return }
            sidebar.showMenu(from: rail.more)
        }
        sidebar.onWindow = { [weak self] in self?.onNewWindow?() }
        sidebar.onFilterFocus = { [weak self] in self?.completions.dismiss() }
        inspector.onPage = { [weak self] in
            self?.syncNavigation()
            self?.needsLayout = true
        }
        inspector.onSelect = { [weak self] key in self?.sidebar.onSelect?(key) }
    }

    func syncNavigation() {
        let activePanel = showInspector || content?.presented == true
        rail.chat.selected = !activePanel
        rail.chat.identify(showSidebar ? "对话，收起会话栏" : "对话，展开会话栏")
        strip.openSide.identify(showSidebar ? "收起会话栏" : "展开会话栏")
        rail.search.isEnabled = state.approval == nil && state.review == nil
        rail.search.refresh()
        rail.activity.selected = activePanel
        if !showSidebar, sidebar.filtering {
            window?.makeFirstResponder(editor.input.isEditable ? editor.input : nil)
        }
        if !showInspector, let first = window?.firstResponder as? NSView,
           first.isDescendant(of: inspector) || first === inspector.profileEdit {
            window?.makeFirstResponder(nil)
        }
    }

    func toggleInspector(appearance: Bool = false) {
        guard !backdrop.coveredByPanel, !editor.input.hasMarkedText() else { return }
        divider.cancelDrag()
        if showInspector {
            if inspector.showingAppearance != appearance {
                inspector.page = appearance ? .appearance : .activity
            } else { closeInspector() }
            return
        }
        if let content, content.presented, content.coversInput {
            if content.expanded { content.restoreSplit() }
            else { content.onClose?() }
            return
        }

        inspectorFloats = content?.presented == true
        if inspectorFloats { previewFocus.remember(in: self) }
        showInspector = true
        inspector.page = appearance ? .appearance : .activity
        inspector.permission(editor.permission)
        refreshInspectorActivity()
        if narrow { overlay = false; previewSidebar(0) }
        revealPanels()
        updatePortrait()
        if profileIsFloating {
            completions.dismiss()
            if !previewFocus.active(in: self) { window?.makeFirstResponder(inspector.host) }
        }
    }

    func activatePortrait() {
        if showInspector { closeInspector() }
        else { toggleInspector() }
    }

    func closeInspector(duration: TimeInterval = 0.46) {
        guard showInspector || drawer > 0 else { return }
        showInspector = false
        animate(duration, (\.drawer, 0))
        updatePortrait()
        syncNavigation()
        protectControls()
    }

    func closeInspectorIfFloating() {
        if profileIsFloating { closeInspector(duration: 0) }
    }

    func keepFloatingProfile(in width: CGFloat) {
        if profileIsFloating && (width < 300 || content?.coversInput == true) {
            closeInspector(duration: 0)
        }
    }

    func updatePortrait(finished: Bool = false) {
        portraitActivity.update(self, finished: finished)
    }

    func handleProfileKeys(_ event: NSEvent) -> Bool {
        guard profileIsFloating || coverRight,
              (window?.firstResponder as? NSTextView)?.hasMarkedText() != true else { return false }
        if event.keyCode == 53 {
            if !inspector.slideBack() { dismissOverlay() }
            return true
        }
        if event.keyCode == 48 && !previewFocus.active(in: self) {
            return moveOverlayFocus(back: event.modifierFlags.contains(.shift))
        }
        return false
    }

    func handleNavigation(_ event: NSEvent) -> Bool {
        if divider.handle(event) { return true }
        if coverRight && sidebar.filtering {
            if event.keyCode == 53 { dismissOverlay() }
            return true
        }
        if shielded && event.keyCode == 48 { return moveOverlayFocus(back: event.modifierFlags.contains(.shift)) }
        return false
    }

    private func moveOverlayFocus(back: Bool) -> Bool {
        guard let window else { return false }
        let profile = coverRight || profileIsFloating
        let start: NSView = profile ? profileVeil : veil
        var view = (window.firstResponder as? NSView) ?? start
        var visited = Set<ObjectIdentifier>()
        while visited.insert(ObjectIdentifier(view)).inserted {
            let target = back ? view.previousValidKeyView : view.nextValidKeyView
            guard let next = target else { break }
            view = next
            let allowed = profile ? next.isDescendant(of: inspector) || next === inspector.profileEdit || next === cat
                : next.isDescendant(of: rail) || next.isDescendant(of: sidebar)
            if (allowed || next === start) && window.makeFirstResponder(next) { break }
        }
        return true
    }
}

/// The sheet occupies the conversation column. Its temporary key focus
/// must not steal focus inside a still-present reading or side-chat drawer.
@MainActor
final class PreviewFocus {
    private weak var responder: NSView?
    private weak var pane: ContentDrawer?

    func active(in workspace: Workspace) -> Bool {
        guard let content = workspace.content, content.presented,
              let current = workspace.window?.firstResponder as? NSView else { return false }
        return current === content || current.isDescendant(of: content)
    }

    func remember(in workspace: Workspace) {
        if active(in: workspace) {
            responder = workspace.window?.firstResponder as? NSView
            pane = workspace.content
        } else if workspace.drawer == 0 || pane !== workspace.content {
            // Reversing a closing sheet keeps the original reader's focus.
            responder = nil
            pane = nil
        }
    }

    func restoreIfReady(in workspace: Workspace) {
        guard !workspace.showInspector, workspace.drawer == 0, pane != nil else { return }
        defer {
            responder = nil
            pane = nil
        }
        guard let pane, pane === workspace.content, pane.presented,
              let responder, !responder.isHiddenOrHasHiddenAncestor,
              let window = workspace.window, responder.window === window,
              !workspace.backdrop.coveredByPanel, !workspace.coverLeft,
              window.firstResponder == nil || window.firstResponder === window else { return }
        window.makeFirstResponder(responder)
    }
}

/// Only visual timers live here. Service refreshes with the same state must
/// neither replay a completed turn nor postpone an idle character's nap.
@MainActor
final class PortraitActivity {
    private var pose: NianGaoPose?
    private var selection: String?
    private var completed: String?
    private var transition: Task<Void, Never>?

    deinit { transition?.cancel() }

    func update(_ body: Workspace, finished: Bool) {
        let state = body.state
        let changed = selection != state.selected
        selection = state.selected
        if changed || completed != state.active?.id { completed = nil }
        if finished && state.focused && state.connected { completed = state.active?.id }

        var target = state.portrait
        let waiting = state.approval != nil || state.review != nil
        if !waiting && (target == .idle || target == .wave) {
            if state.editable && !body.editor.input.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                target = .listen
            } else if completed != nil {
                target = .done
            }
        }
        if target != .done { completed = nil }
        if body.showInspector && !waiting && state.connected {
            target = state.active?.state.inFlight == true ? .work : .idle
        }
        let canPlay = state.focused && body.look.animatesControls && !waiting
        if !canPlay { body.nameplate.broadcast.pause() }
        if changed || target != pose || !canPlay {
            transition?.cancel()
            transition = nil
            pose = target
            body.cat.pose = target
        }
        guard canPlay, transition == nil else { return }
        let delay: Duration
        switch target {
        case .wave: delay = .seconds(12)
        case .idle: delay = .seconds(60)
        case .done: delay = .milliseconds(3500)
        default: return
        }
        transition = Task { [weak self, weak body] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self, let body else { return }
            if self.pose == .done {
                self.completed = nil
                self.transition = nil
                self.update(body, finished: false)
            } else {
                body.cat.pose = .rest
            }
        }
    }
}
