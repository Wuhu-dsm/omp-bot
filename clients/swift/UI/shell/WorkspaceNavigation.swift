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
        cat.onPress = profile
        rail.avatar.onPress = profile
        nameplate.perform = profile
        strip.activity.perform = profile
        rail.activity.perform = profile
        strip.openSide.perform = { [weak self] in self?.toggleSidebar() }
        rail.chat.perform = strip.openSide.perform
        rail.search.perform = { [weak self] in
            guard let self, !backdrop.coveredByPanel, !editor.input.hasMarkedText(),
                  state.approval == nil, state.review == nil else { return }
            dismissOverlay()
            openShortcuts(.sessions)
        }
        strip.find.perform = rail.search.perform
        rail.aside.perform = { [weak self] in
            guard let self else { return }
            if aside.presented { aside.close() } else { aside.open() }
        }
        rail.compose.perform = { [weak self] in self?.onHome?() }
        rail.settings.perform = { [weak self] in self?.sidebar.onSettings?() }
        sidebar.onWindow = { [weak self] in self?.onNewWindow?() }
        sidebar.onFilterFocus = { [weak self] in self?.completions.dismiss() }
        inspector.onPage = { [weak self] in self?.syncNavigation() }
        inspector.onSelect = { [weak self] key in self?.sidebar.onSelect?(key) }
    }

    func syncNavigation() {
        rail.chat.selected = showSidebar
        rail.chat.identify(showSidebar ? "对话，收起会话栏" : "对话，展开会话栏")
        let canBrowse = state.approval == nil && state.review == nil
        rail.search.isEnabled = canBrowse
        strip.find.isEnabled = canBrowse
        rail.aside.isEnabled = state.connected && canBrowse
        rail.aside.selected = aside.presented
        rail.activity.selected = showInspector && !inspector.showingAppearance
        rail.settings.selected = showInspector && inspector.showingAppearance
        rail.settings.identify(sidebar.settingsAvailable ? "设置" : "外观设置")
        sidebar.settingsSelected = rail.settings.selected
        for button in [rail.search, rail.aside] { button.refresh() }
        nameplate.waiting = state.approval != nil
        if !showSidebar, sidebar.filtering {
            window?.makeFirstResponder(editor.input.isEditable ? editor.input : nil)
        }
        if !showInspector, let first = window?.firstResponder as? NSView, first.isDescendant(of: inspector) {
            window?.makeFirstResponder(nil)
        }
    }

    func updatePortrait(finished: Bool = false) {
        portraitActivity.update(self, finished: finished)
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
        let start: NSView = coverRight ? profileVeil : veil
        var view = (window.firstResponder as? NSView) ?? start
        var visited = Set<ObjectIdentifier>()
        while visited.insert(ObjectIdentifier(view)).inserted {
            let target = back ? view.previousValidKeyView : view.nextValidKeyView
            guard let next = target else { break }
            view = next
            let allowed = coverRight ? next.isDescendant(of: inspector)
                : next.isDescendant(of: rail) || next.isDescendant(of: sidebar)
            if (allowed || next === start) && window.makeFirstResponder(next) { break }
        }
        return true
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
        let canPlay = state.focused && body.look.animatesControls && !waiting
        if changed || target != pose || !canPlay {
            transition?.cancel()
            transition = nil
            pose = target
            body.cat.pose = target
            body.rail.avatar.pose = target == .wave ? .idle : target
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
                body.rail.avatar.pose = .rest
            }
        }
    }
}
