import SwiftUI
import OmpClient

@MainActor
func runtimeSettingsCase(_ root: URL, _ assets: URL, _ action: String) async throws -> Any {
    let probe = try SettingsProbe(root, assets)
    try await probe.session.connect(root: root)
    defer { probe.finish() }
    let mode = String(action.dropFirst("runtime-settings-".count))
    if mode.hasPrefix("secret") { try await probe.session.select("a") }
    switch mode {
    case "options": return try await probe.options()
    case "record": return try await probe.shortcuts()
    case "layout": return try await probe.layout()
    case "browse", "publish", "reopen", "stale": return try await probe.browse(mode)
    case "policy", "policy-reopen", "readonly", "personal": return try await probe.policy(mode)
    case "secret-add", "secret-insert", "secret-revoke", "secret-remove", "secret-readonly", "secret-denied":
        return try await probe.secrets(mode)
    default: throw InspectionFailure("unknown settings check")
    }
}

@MainActor
private final class SettingsProbe {
    let session = DesktopSession()
    let root: URL, defaults: DesktopDefaults, look: DesktopAppearance
    private var window: NSWindow?
    private var host: NSView?
    private var panel: RuntimeSettings?
    private var keyboard: ((NSEvent) -> Bool)?
    private var closed = 0, refreshed = 0, appearances = 0
    private var routes = [SettingsRoute](), peek = [Bool]()
    private var references = [(ProtectedEntry, String)]()

    init(_ root: URL, _ assets: URL) throws {
        self.root = root
        defaults = DesktopDefaults(root: root)
        look = try DesktopAppearance(directory: assets, defaults: defaults)
        look.onChange = { [weak self] in self?.appearances += 1 }
    }

    func finish() {
        panel?.dispose()
        window?.contentView = nil
        window?.close()
        session.disconnect()
    }

    func open(_ access: Bool = false) async throws -> RuntimeSettings {
        panel?.dispose()
        window?.contentView = nil
        window?.close()
        keyboard = nil
        var context = SettingsContext(session: session, look: look, defaults: defaults,
            editing: { throw InspectionFailure("reading settings claimed editing rights") },
            show: { [weak self] route in self?.routes.append(route) },
            close: { [weak self] in self?.closed += 1 }, refresh: { [weak self] in self?.refreshed += 1 })
        context.insertSecret = { [weak self] item, conversation in self?.references.append((item, conversation)) }
        context.peek = { [weak self] pressed in self?.peek.append(pressed) }
        context.settingsKeys = { [weak self] handler in self?.keyboard = handler }
        let form = RuntimeSettings(context: context, access: access)
        let rect = NSRect(x: 0, y: 0, width: 1120, height: 700)
        let window = NSWindow(contentRect: rect, styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        // SwiftUI only composes its accessibility tree when enabled. Limit
        // this to the in-process view and never change system preferences.
        let host = NSHostingView(rootView: RuntimeSettingsView(form: form).environment(\.accessibilityEnabled, true))
        host.matchContainer()
        host.frame = rect
        window.contentView = host
        self.window = window
        self.host = host
        panel = form
        host.layoutSubtreeIfNeeded()
        try await wait { self.keyboard != nil && !form.busy }
        try check(!window.isVisible && form.loaded && form.listing != nil, "offscreen settings \(form.footer)")
        try check(form.section == (access ? .access : .general), "unexpected entry point")
        return form
    }

    func send(_ code: UInt16, _ text: String, _ flags: NSEvent.ModifierFlags = [], repeated: Bool = false) throws {
        try check(keyboard?(key(code, text, flags, repeated: repeated)) == true, "setting event escaped")
    }

    func settled(_ form: RuntimeSettings, line: Int = #line) async throws {
        try await wait(line) { !form.busy }
        try check(form.loaded, "failed \(form.footer)", line: line)
    }

    func revoke() async throws {
        try Data().write(to: root.appendingPathComponent("settings-ready"))
        let changed = root.appendingPathComponent("settings-changed").path
        try await wait { FileManager.default.fileExists(atPath: changed) }
    }

    func item(_ form: RuntimeSettings, _ id: String, line: Int = #line) throws -> SettingRow {
        guard let row = form.listing?.items.first(where: { $0.id == id }) else {
            throw InspectionFailure("missing \(id)", line: line)
        }
        return row
    }

    func options() async throws -> Any {
        let first = try await open()
        try check(first.canEditLocal && first.options == DesktopOptions(), "local start \(first.footer)")
        first.navigate(.appearance)
        first.change { $0.theme.mode = .system }
        try check(look.isDark == look.systemDark && first.options.theme.mode == .system, "system theme")
        first.change { $0.theme.mode = .dark }
        try check(look.isDark, "dark preview")
        first.change { options in
            options.theme.mode = .light
            options.controls.font = .geist
            options.controls.size = 19
            options.theme.reduceTransparency = true
        }
        try check(!look.isDark && look.reduceTransparency && !look.allowsMenuBlur && look.options.controls.size == 19 &&
                  look.options.controls.font == .geist && look.savedOptions == DesktopOptions(), "preview leaked")
        first.change { $0.reset(.transparency) }
        try check(!look.options.theme.reduceTransparency && !look.isDark &&
                  look.options.controls.size == 19, "reset affected other options")
        first.leave()
        try check(first.decision == .discard(nil) && closed == 0, "close dropped dirty appearance")
        first.dismissDecision()
        first.leave()
        first.exit()
        try check(closed == 1 && look.options == DesktopOptions() && !first.changedLocal, "cancel did not restore")
        try check(!FileManager.default.fileExists(atPath: root.appendingPathComponent("desktop.plist").path), "cancel wrote file")
        let next = try await open()
        next.change {
            $0.theme.mode = .dark
            $0.theme.motion = false
            $0.theme.reduceTransparency = true
            $0.controls.size = 16
            $0.controls.font = .ioskeleyMono
            $0.controls.sendKey = .commandEnter
            $0.controls.showContext = false
            $0.controls.showMemory = false
        }
        try check(look.savedOptions.controls.returnAction([], marked: false, repeating: false) == .send &&
                  !look.motion && !look.options.controls.showContext && !look.options.controls.showMemory, "live routing")
        let target = next.options
        next.apply()
        let saved = try DesktopDefaults(root: root).editPreferences().current
        try check(saved == target && closed == 2 && look.savedOptions == saved && look.isDark &&
                  saved.controls.returnAction([], marked: false, repeating: false) == .newline, "options commit")
        let fresh = try DesktopAppearance(directory: look.directory, defaults: DesktopDefaults(root: root))
        try check(fresh.options.theme.mode == .dark && fresh.isDark, "cold reopen lost dark mode")
        let reopened = try await open()
        try check(saved == reopened.options && look.isDark, "reopen appearance")
        reopened.change { $0.theme.mode = .light }
        try check(!look.isDark && look.savedOptions == saved, "light preview changed saved mode")
        reopened.change { $0.theme.mode = .dark }
        try check(look.isDark, "dark preview did not update")
        reopened.change { $0.controls.size = 13 }
        let rival = try DesktopDefaults(root: root).editPreferences()
        rival.preview.controls.size = 17
        try rival.apply()
        look.refreshPreferences()
        reopened.apply()
        try check(reopened.notice != nil && !reopened.disposed && look.savedOptions.controls.size == 17, "stale apply")
        let owner = UUID()
        var latest = saved
        latest.controls.size = 18
        look.previewOptions(latest, owner: owner)
        reopened.exit()
        try check(look.options.controls.size == 18, "one cancel erased a different preview")
        look.endPreview(owner: owner)
        try check(look.options.controls.size == 17 && appearances > 7, "restored stale preview")
        return ["closed": closed, "size": look.options.controls.size]
    }

    func shortcuts() async throws -> Any {
        let form = try await open()
        form.navigate(.keys)
        guard let recorder = form.recorder, let window, let host else { throw InspectionFailure("no key recorder") }
        let baseline = recorder.current
        form.beginRecording(.usage)
        try send(11, "b", .command, repeated: true)
        try check(recorder.preview == baseline && recorder.recording == .usage, "held key recorded")
        let input = NSTextView(frame: NSRect(x: 0, y: 0, width: 80, height: 22))
        host.addSubview(input)
        window.makeFirstResponder(input)
        input.setMarkedText("pin", selectedRange: NSRange(location: 3, length: 0), replacementRange: input.selectedRange())
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
            windowNumber: window.windowNumber, context: nil, characters: "b", charactersIgnoringModifiers: "b",
            isARepeat: false, keyCode: 11)!
        try check(input.hasMarkedText() && keyboard?(event) == false && recorder.preview == baseline, "IME key recorded")
        input.unmarkText()
        input.removeFromSuperview()
        try send(11, "b", .command)
        try await wait { form.keyWarning != nil && recorder.preview.conflicts(.usage).contains(.sidebar) }
        try check(!form.canApply && look.savedOptions.controls.shortcuts == nil, "conflict admitted")
        try send(53, "")
        try check(recorder.preview == baseline && form.keyWarning == nil, "conflict not cancelled")
        form.beginRecording(.usage)
        try send(35, "p", [.control, .shift])
        try await wait {
            form.keyWarning != nil && !recorder.preview.canApply &&
                recorder.preview[.usage].matches(key: "p", modifiers: [.control, .shift])
        }
        try send(53, "")
        form.beginRecording(.usage)
        try send(37, "l", [.command, .shift])
        try send(53, "")
        await Task.yield()
        try check(recorder.preview == baseline && !form.dirty, "late key overwrote cancel")
        form.beginRecording(.usage)
        try send(37, "l", [.command, .shift])
        try await wait { recorder.recording == nil && form.canApply }
        form.modifiedKeys = true
        try check(form.displayedActions == [.usage] && recorder.preview[.usage].key == "l", "modified filter")
        try check(!baseline[.usage].matches(key: "l", modifiers: [.command, .shift]), "unexpected default")
        form.restoreKeys(.usage)
        try await wait { !form.dirty && form.displayedActions.isEmpty }
        form.modifiedKeys = false
        form.beginRecording(.usage)
        try send(37, "l", [.command, .shift])
        try await wait { recorder.recording == nil && form.canApply }
        form.beginRecording(.settings)
        try send(38, "j", [.command, .shift])
        try await wait { recorder.recording == nil && recorder.preview[.settings].key == "j" && form.canApply }
        form.apply()
        let saved = look.savedOptions.controls.shortcuts
        try check(saved?.action(key: "l", modifiers: [.command, .shift], marked: false, repeating: false) == .usage,
                  "new binding not routed")
        let rebound = try await open()
        try check(rebound.recorder?.current == saved, "reopened changed shortcut")
        try check(keyboard?(key(43, ",", .command)) == false && !rebound.disposed, "obsolete settings chord closed page")
        try send(38, "j", [.command, .shift], repeated: true)
        try check(!rebound.disposed, "held settings chord closed page")
        try send(38, "j", [.command, .shift])
        try check(rebound.disposed && closed == 2, "saved settings chord did not close page")
        let next = try await open()
        next.restoreKeys()
        try await wait { next.recorder?.preview == baseline && next.canApply }
        next.apply()
        let reset = try defaults.editPreferences().current
        try check(reset.controls.shortcuts == nil, "not reset")
        let clean = try await open()
        try send(3, "f", .command)
        try check(clean.focusSearch == 1, "search focus")
        try send(43, ",", .command)
        try check(clean.disposed && closed == 4, "toggle settings")
        return ["closed": closed, "restored": reset.controls.shortcuts == nil] as [String: Any]
    }
}

extension SettingsProbe {
    func browse(_ mode: String) async throws -> Any {
        let form = try await open()
        let main = try item(form, "defaultThinkingLevel")
        let child = try item(form, "providers.autoThinkingMaxEffort")
        let steering = try item(form, "steeringTarget")
        try check(form.writable && form.listing?.tabs.count == 10, "catalogue \(form.footer)")
        form.navigate(.omp)
        form.selectTab(main.tab)
        if mode == "browse" {
            let review = try item(form, "advisor.enabled")
            try check(review.access == .policy && review.effective == nil &&
                      review.category == "按请求核对" && review.explanation.contains("单独计量"), "advisor activity inferred")
            try check(main.configured == .option("high") && main.source == .project && !child.visible, "project conditions")
            try send(3, "f", .command)
            form.query = "默认思考档位"
            try await wait { form.results?.contains(main) == true }
            try check(form.focusSearch == 1 && form.results?.contains(child) == false, "hidden hit")
            form.reveal(main)
            try check(form.section == .omp && form.expanded == main.id && form.query.isEmpty, "locate")
            form.onlyEditable = true
            try check(form.visibleSettings.contains(main) && !form.visibleSettings.contains { $0.access != .setting }, "filter")
            form.choose(main, "auto")
            try await settled(form)
            let shown = try item(form, child.id)
            guard shown.visible, let choice = shown.choices?.first(where: { .option($0) != shown.configured }) else {
                throw InspectionFailure("auto effort did not appear")
            }
            form.query = child.id
            try await wait { form.results?.contains(shown) == true }
            form.reveal(shown)
            form.choose(shown, choice)
            try await settled(form)
            try check(form.browser?.edits.count == 2, "dependent edits lost")
            form.choose(try item(form, main.id), "low")
            try await settled(form)
            let hidden = try item(form, child.id)
            try check(!hidden.visible && form.browser?.edits.map(\.key) == [main.id], "invisible edit applied")
            form.navigate(.appearance)
            form.leave(.models)
            form.leave()
            try check(form.decision == .discard(.models) && form.changedSDK, "second close dropped edits")
            try send(53, "")
            try check(form.decision == nil && form.changedSDK, "esc discarded")
            form.exit()
            try check(closed == 1 && routes.isEmpty && refreshed == 0, "cancel changed runtime")
            return ["cancelled": closed, "changes": refreshed]
        }
        if mode == "publish" {
            try check(!steering.stored && steering.configured == .option("steer"), "cancel changed settings")
            form.choose(steering, "aside")
            try await settled(form)
            form.change { $0.controls.size = 18 }
            form.apply()
            try check(form.decision == .domains && closed == 0 && refreshed == 0, "mixed write committed")
            form.applyDevice()
            try check(form.changedSDK && !form.changedLocal && form.decision == nil && closed == 0, "second domain lost")
            form.apply()
            try await settled(form)
            try check(refreshed == 1 && closed == 1 && look.savedOptions.controls.size == 18, "split commits")
            return ["applied": refreshed, "size": look.savedOptions.controls.size]
        }
        if mode == "reopen" {
            try check(steering.stored && steering.effective == .option("aside") && steering.source == .runtime, "runtime source")
            form.set(steering, value: nil)
            try await settled(form)
            let reset = try item(form, steering.id)
            try check(!reset.stored && reset.source == .project && reset.effective == .option("steer"), "reset backup")
            form.apply()
            try await settled(form)
            try check(refreshed == 1 && closed == 1 && look.options.controls.size == 18, "reset crossed domains")
            return ["reset": refreshed, "source": reset.source.rawValue] as [String: Any]
        }
        form.choose(steering, "aside")
        try await settled(form)
        try check(form.canApply, "cannot stage before change")
        try await revoke()
        form.apply()
        try await wait { !form.busy }
        try check(refreshed == 0 && closed == 0 && form.notice != nil && !form.canApply, "old permission admitted")
        form.reload()
        try await settled(form)
        let current = try item(form, steering.id)
        try check(!form.writable && !current.stored && current.effective == .option("steer"), "revoked re-read")
        session.disconnect()
        form.apply()
        try check(!form.canApply && form.listing == nil && refreshed == 0, "disconnected write")
        return ["applied": refreshed, "closed": closed]
    }

    func policy(_ mode: String) async throws -> Any {
        let form = try await open(true)
        if mode == "personal" {
            try check(!form.project && form.listing?.restrictions.isEmpty == true, "project tools in personal")
            let editable = form.listing?.items.filter { $0.access == .setting }.map(\.id)
            try check(editable == ["steeringTarget"], "personal write scope")
            return ["tools": form.listing?.restrictions.count ?? -1]
        }
        form.navigate(.access, access: .layers)
        try check(form.access == .layers && form.localItems.isEmpty, "local items")
        form.navigate(.access, access: .paths)
        try check(form.internalItems.count == 218, "internal count")
        form.pathFilter = .dedicated
        form.pathQuery = "model"
        guard let dedicated = form.internalItems.first else { throw InspectionFailure("dedicated filter empty") }
        try check(form.internalItems.allSatisfy { $0.access == .dedicated && $0.id.lowercased().contains("model") }, "bad filter")
        form.set(dedicated, value: .option("bad"))
        try check(!form.busy && !form.dirty, "dedicated routed through generic editor")
        form.navigate(.access)
        guard let rules = form.listing?.restrictions, let read = rules.first(where: { $0.tool == "read" }),
              let locked = rules.first(where: { $0.tool == "bash" }) else { throw InspectionFailure("policy unavailable") }
        try check(locked.effective == .deny && locked.choices.isEmpty, "denied tool exposed")
        form.restrict(locked, to: .prompt)
        try check(!form.busy && !form.dirty, "upper limit loosened")
        if mode == "readonly" {
            form.restrict(read, to: .deny)
            form.change { $0.controls.size = 19 }
            try check(!form.writable && !form.canEditLocal && !form.dirty && !form.busy, "read-only changed")
            return ["writable": form.writable]
        }
        if mode == "policy-reopen" {
            try check(read.restriction == .deny && read.effective == .deny, "uncommitted policy")
            form.restrict(read, to: .inherit)
            try await settled(form)
            try check(form.listing?.restrictions.first(where: { $0.tool == "read" })?.effective == .inherit, "inherit")
            form.apply()
            try check(form.decision == .policy, "missing reset confirmation")
            try await revoke()
            form.applyRuntime(confirmed: true)
            try await wait { !form.busy }
            try check(form.notice != nil && !form.canApply && refreshed == 0, "revoked policy published")
            return ["written": refreshed]
        }
        form.restrict(read, to: .deny)
        try await settled(form)
        let affected = form.listing?.restrictions.filter { $0.effective == .deny }.map(\.tool) ?? []
        try check(Set(affected) == ["read", "glob", "grep", "bash"] && form.changedPolicy, "read cascade")
        form.apply()
        try check(form.decision == .policy && form.policySummary.contains("搜索文件名") && refreshed == 0, "missing warning")
        form.dismissDecision()
        form.applyRuntime(confirmed: true)
        try check(form.canApply && form.changedPolicy && !form.busy && refreshed == 0, "cancelled confirmation saved")
        form.apply()
        form.applyRuntime(confirmed: true)
        try await settled(form)
        try check(refreshed == 1 && closed == 1, "approval not committed")
        return ["denied": affected.sorted(), "writes": refreshed] as [String: Any]
    }

    func secrets(_ mode: String) async throws -> Any {
        let form = try await open(true)
        form.navigate(.access, access: .secrets)
        try await settled(form)
        if mode == "secret-readonly" || mode == "secret-denied" {
            try check(form.aliases?.items.isEmpty != false && form.reference == nil && !form.canApply, "unauthorized alias")
            return ["inserts": references.count]
        }
        guard let alias = form.aliases?.items.first, form.aliases?.items.count == 1, form.canManage else {
            throw InspectionFailure("wrong alias scope \(form.secretNotice ?? form.footer)")
        }
        if mode == "secret-add" || mode == "secret-remove" {
            let action: SecretAction = mode == "secret-add" ? .add : .remove
            try check(alias.manage && alias.stored == (action == .remove), "alias storage state")
            form.stageSecret(alias, action: action)
            try await settled(form)
            form.apply()
            try check(form.decision == .secret(action) && refreshed == 0 && references.isEmpty, "implicit secret write")
            form.dismissDecision()
            form.cancelSecret()
            try await settled(form)
            try check(!form.dirty && form.aliases?.items.first?.stored == alias.stored && refreshed == 0, "secret cancel")
            form.stageSecret(alias, action: action)
            try await settled(form)
            form.apply()
            form.confirmSecret()
            try await settled(form)
            try check(form.aliases?.items.first?.stored == !alias.stored && refreshed == 1 && references.isEmpty,
                      "secret not changed")
            return ["writes": refreshed, "inserts": references.count]
        }
        try check(alias.stored && alias.delegate && !alias.manage, "delegation granted management")
        form.stageSecret(alias, action: .delegate)
        try await settled(form)
        try check(form.decision == .secret(.delegate) && form.reference == nil, "automatic delegation")
        try send(53, "")
        try await settled(form)
        try check(!form.dirty && form.reference == nil && references.isEmpty, "cancelled grant")
        form.stageSecret(alias, action: .delegate)
        try await settled(form)
        form.scheduleExpiry(0)
        try await wait { form.expired }
        form.confirmSecret()
        try check(form.reference == nil && !form.canApply, "expired confirmation")
        form.cancelSecret()
        try await settled(form)
        form.stageSecret(alias, action: .delegate)
        try await settled(form)
        form.confirmSecret()
        try await settled(form)
        guard let granted = form.reference else { throw InspectionFailure("delegation missing") }
        try check(references.isEmpty && !form.dirty && granted.title == alias.title, "auto-insertion")
        if mode == "secret-revoke" { try await revoke() }
        form.insertSecret()
        try await wait { !form.busy }
        if mode == "secret-insert" {
            try check(closed == 1 && references.count == 1 && references.first?.1 == "a" &&
                      references.first?.0.grant == granted.grant && refreshed == 0, "wrong insert")
            let next = try await open(true)
            next.navigate(.access, access: .secrets)
            try await settled(next)
            next.stageSecret(alias, action: .delegate)
            try await settled(next)
            try await session.select("b")
            next.confirmSecret()
            next.insertSecret()
            try check(!next.canManage && !next.canApply && references.count == 1, "wrong conversation")
        } else {
            try check(references.isEmpty && closed == 0 && form.reference == nil && form.notice != nil, "revoked insertion")
        }
        return ["inserts": references.count, "writes": refreshed]
    }
}

extension SettingsProbe {
    private func render(_ width: Int, _ height: Int, locating control: String? = nil) async throws -> (Int, [String: AnyObject]) {
        guard let host, let window else { throw InspectionFailure("no host") }
        let size = NSSize(width: width, height: height)
        window.setContentSize(size)
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(35))
        host.layoutSubtreeIfNeeded()
        guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds), pixels.pixelsWide > 0 else {
            throw InspectionFailure("empty settings frame")
        }
        host.cacheDisplay(in: host.bounds, to: pixels)
        try check(!window.isVisible && host.bounds.size == size, "unexpected settings geometry")
        var ids: [String: AnyObject] = [:]
        _ = panelControl(in: host, hitTest: false) { element in
            if let id = element.accessibilityIdentifier?() as? String, id.hasPrefix("settings.") { ids[id] = element }
            return false
        }
        if let control, ids[control] == nil { ids[control] = panelControl(in: host, named: control) }
        if let form = panel, form.expanded != nil {
            func scrolls(_ view: NSView) -> [NSScrollView] {
                if let scroll = view as? NSScrollView { return [scroll] }
                return view.subviews.flatMap { scrolls($0) }
            }
            guard let scroll = scrolls(host).max(by: { $0.bounds.width < $1.bounds.width }),
                  let document = scroll.documentView else { throw InspectionFailure("missing content viewport") }
            if document.bounds.height > scroll.contentSize.height {
                try check(scroll.documentVisibleRect.minY > 0, "expanded row never scrolled")
            }
        }
        guard let data = pixels.bitmapData else { throw InspectionFailure("settings bitmap data") }
        var hasher = Hasher()
        hasher.combine(bytes: UnsafeRawBufferPointer(start: data, count: pixels.bytesPerRow * pixels.pixelsHigh))
        return (hasher.finalize(), ids)
    }

    func layout() async throws -> Any {
        let form = try await open()
        guard let tabs = form.listing?.tabs else { throw InspectionFailure("missing pages") }
        func checkSelection(_ controls: [String: AnyObject], _ page: PreferenceSection?, line: Int = #line) throws {
            for section in PreferenceSection.allCases {
                let row = controls["settings.category." + section.id]
                try check(row?.isAccessibilitySelected?() == (section == page),
                          "incorrect AX selection for \(section) on \(page?.id ?? "search")", line: line)
            }
        }
        func trustJump(line: Int = #line) throws -> AnyObject {
            let title = PreferenceSection.access.heading.title
            guard let host, let button = panelControl(in: host, matching: {
                $0.accessibilityRole?() == .button &&
                    ($0.accessibilityIdentifier?() as? String) != "settings.category.access" &&
                    $0.accessibilityLabel?()?.hasPrefix(title) == true
            }) else { throw InspectionFailure("missing permissions jump button", line: line) }
            try check(button.isAccessibilityEnabled?() == true, "disabled permissions jump button", line: line)
            try check(button.isAccessibilitySelected?() != true, "selected permissions jump button", line: line)
            return button
        }
        func checkCompactSelection(_ label: String, line: Int = #line) async throws {
            let (_, controls) = try await render(616, 700)
            let actual: String? = controls["settings.categories"]?.accessibilityLabel?()
            try check(actual == label, "incorrect compact category label \(actual ?? "missing")", line: line)
        }
        let first = try await render(1120, 700)
        try checkSelection(first.1, .general)
        try check(first.1["settings.title"] != nil && first.1["settings.status"] != nil &&
                  first.1["settings.close"] != nil && first.1["settings.search"] != nil, "AX settings \(first.1.keys)")
        _ = try trustJump()
        try await checkCompactSelection("当前分类，常规")
        let jump = try trustJump()
        try check(jump.accessibilityPerformPress?() == true, "permissions jump button did not activate")
        try await wait { form.section == .access }
        try await checkCompactSelection("当前分类，权限与信任")
        form.query = "omp"
        try await checkCompactSelection("搜索结果")
        form.navigate(.general)
        let reopenedGeneral = try await render(1120, 700)
        try check(reopenedGeneral.1["settings.category.access"]?.accessibilityPerformPress?() == true, "open permissions")
        try await wait { form.section == .access }
        let permissions = try await render(1120, 700)
        try checkSelection(permissions.1, .access)
        form.query = "omp"
        let results = try await render(1120, 700)
        try checkSelection(results.1, nil)
        form.query = ""
        let restored = try await render(1120, 700)
        try checkSelection(restored.1, .access)
        guard let appearance = restored.1["settings.category.appearance"] else { throw InspectionFailure("no AX appearance") }
        try check(appearance.accessibilityLabel?() == "外观" && appearance.accessibilityPerformPress?() == true,
                  "AX navigation rejected \(appearance.accessibilityLabel?() ?? "missing")")
        try await wait { form.section == .appearance }
        let light = try await render(608, 448, locating: "深色")
        try check(!look.isDark && light.1["深色"]?.accessibilityPerformPress?() == true, "inactive dark mode")
        try await wait { self.look.isDark }
        let dark = try await render(608, 448, locating: "浅色")
        guard let mounted = self.host else { throw InspectionFailure("unmounted appearance preview") }
        let pending = form.options, wasDirty = form.dirty
        try await checkDisplayUpdates(mounted, form.objectWillChange)
        try check(form.section == .appearance && form.options == pending && form.dirty == wasDirty,
                  "accessibility update discarded the current preview")
        try check(light.0 != dark.0 && dark.1["浅色"] != nil, "unchanged appearance or missing light mode")
        let narrow = try await render(616, 438, locating: "settings.reset.外观模式")
        let present = ["settings.categories", "settings.title", "settings.search", "settings.apply",
                       "settings.cancel", "settings.reset.外观模式"]
        for id in present {
            guard let element = narrow.1[id], let frame = element.accessibilityFrame?(), let window else {
                throw InspectionFailure("narrow missing \(id) in \(narrow.1.keys)")
            }
            try check(!frame.isEmpty && window.frame.insetBy(dx: -1, dy: -1).contains(frame),
                      "narrow clipped \(id) \(frame) in \(window.frame)")
        }
        try check(narrow.1["settings.reset.外观模式"]?.accessibilityPerformPress?() == true, "inactive reset")
        try await wait { !self.look.isDark && form.options.theme.mode == .light }
        form.change { $0.controls.size = 15 }
        let sized = try await render(1120, 860, locating: "settings.reset.字号")
        try checkSelection(sized.1, .appearance)
        try check(look.composerFont.pointSize == 15 && look.chatFont(.readingBody).pointSize == 15, "size preview not applied")
        guard let reset = sized.1["settings.reset.字号"] else { throw InspectionFailure("size reset not visible") }
        try check(reset.isAccessibilityEnabled?() == true && reset.accessibilityPerformPress?() == true,
                  "explicit size cannot reset")
        try await wait { form.options.controls.customSize == nil }
        try check(look.composerFont.pointSize == DesktopTextRole.input.size &&
                  look.chatFont(.readingBody).pointSize == DesktopTextRole.readingBody.size, "lost type roles after reset")
        // Both the colour and the size are back at their saved values.
        let clean = try await render(800, 600)
        try check(!form.dirty && clean.1["settings.finish"]?.isAccessibilityEnabled?() == true,
                  "reset did not restore Done: \(clean.1.keys)")
        try check(clean.1["settings.apply"] == nil && clean.1["settings.cancel"] == nil,
                  "clean preferences still offer Apply or Cancel")
        form.change { $0.controls.showMemory.toggle() }
        try check(form.changedLocal && form.canApply, "missing pending preference for navigation")
        form.navigate(.keys)
        form.navigate(.general)
        form.navigate(.keys)
        let keys = try await render(1120, 700, locating: "settings.record.usage")
        try checkSelection(keys.1, .keys)
        try check(keys.1["settings.record.usage"] != nil, "shortcut missing")
        form.peek(true)
        form.peek(true)
        form.peek(false)
        try check(peek == [true, false], "unbalanced preview")
        for destination in [PreferenceSection.agent, .config, .omp] {
            form.navigate(destination)
            let next = try await render(608, 448)
            try check(form.section == destination && next.0 != keys.0, "did not render \(destination)")
            try check(next.1["settings.title"] != nil, "missing title for \(destination)")
            try check(form.changedLocal && next.1["settings.apply"]?.isAccessibilityEnabled?() == true &&
                      next.1["settings.cancel"]?.isAccessibilityEnabled?() == true &&
                      next.1["settings.finish"] == nil, "lost edits on \(destination): \(next.1.keys)")
        }
        var frames = Set<Int>()
        for tab in tabs {
            form.selectTab(tab)
            let shot = try await render(608, 448, locating: "settings.tab." + tab)
            try check(shot.1["settings.tab." + tab] != nil && shot.1["settings.apply"] != nil,
                      "no tab \(tab) in narrow panel")
            try check(!form.visibleSettings.isEmpty && frames.insert(shot.0).inserted, "duplicate tab")
        }
        guard let last = form.visibleSettings.last else { throw InspectionFailure("missing last setting") }
        form.reveal(last)
        let expanded = try await render(1120, 700, locating: "settings.row." + last.id)
        try check(expanded.1["settings.row." + last.id] != nil && form.expanded == last.id, "did not reach last row")
        try check(expanded.1["settings.cancel"]?.accessibilityPerformPress?() == true, "cancel inaccessible")
        try await wait { form.decision == .discard(nil) }
        let dialog = try await render(608, 448)
        try check(dialog.1["settings.confirm"] != nil && dialog.1["settings.apply"] == nil, "dialog leaked controls")
        try check(dialog.1["settings.confirm"]?.accessibilityPerformPress?() == true, "confirmation inaccessible")
        try await wait { self.closed == 1 }
        try check(routes.isEmpty && !window!.isVisible && look.options == DesktopOptions(), "visible window")
        return ["tabs": frames.count, "widths": [608, 616, 1120], "peek": peek] as [String: Any]
    }
}
