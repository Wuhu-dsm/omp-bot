import AppKit
import SwiftUI
import Combine
import OmpClient

// Drive the same mounted page. Replacing rootView in a test would conceal
// a page that stopped observing external display preference changes.
@MainActor
func checkDisplayUpdates(_ host: NSView, _ changes: ObservableObjectPublisher,
                         appearance: (() -> Void)? = nil, line: Int = #line) async throws {
    guard let window = host.window, window.contentView === host else {
        throw InspectionFailure("settings page not mounted", line: line)
    }
    var revisions = 0
    let observation = changes.sink { revisions += 1 }
    defer { observation.cancel() }
    func expectUpdate(_ trigger: () -> Void) async throws {
        let before = revisions
        trigger()
        try await wait(line) { revisions > before }
        host.layoutSubtreeIfNeeded()
        try check(window.contentView === host, "display change replaced the page", line: line)
    }
    if let appearance { try await expectUpdate(appearance) }
    try await expectUpdate {
        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,
                                                   object: nil)
    }
}

// Offscreen NSScrollView omits SwiftUI buttons from its accessibility
// children. Hit-test the viewport through the hosting view, never a copy.
@MainActor
func panelControl(in root: NSView, named label: String, enabled: Bool = false) -> AnyObject? {
    panelControl(in: root) { element in
        (element.accessibilityLabel?() == label || element.accessibilityIdentifier?() == label) &&
            (!enabled || element.isAccessibilityEnabled?() == true)
    }
}

@MainActor
func panelControl(in root: NSView, hitTest: Bool = true, matching matches: (AnyObject) -> Bool) -> AnyObject? {
    var seen = Set<ObjectIdentifier>()
    var viewports = [NSRect]()
    func find(_ element: AnyObject) -> AnyObject? {
        guard seen.insert(ObjectIdentifier(element)).inserted else { return nil }
        if matches(element) { return element }
        if let scroll = element as? NSScrollView {
            viewports.append(scroll.accessibilityFrame().intersection(root.accessibilityFrame()))
        }
        for child in element.accessibilityChildren?() ?? [] {
            if let match = find(child as AnyObject) { return match }
        }
        return nil
    }
    if let match = find(root) { return match }
    guard hitTest else { return nil }
    for rect in viewports.reversed() where !rect.isEmpty {
        for y in stride(from: rect.maxY - 6, to: rect.minY, by: -12) {
            for x in stride(from: rect.minX + 9, to: rect.maxX, by: 18) {
                if let target = root.accessibilityHitTest(NSPoint(x: x, y: y)),
                   let match = find(target as AnyObject) { return match }
            }
        }
    }
    return nil
}

@MainActor
private func pressSegment(in root: NSView, named label: String) -> Bool {
    if let picker = root as? NSSegmentedControl, picker.isEnabled,
       let index = (0..<picker.segmentCount).first(where: { picker.label(forSegment: $0) == label }),
       picker.isEnabled(forSegment: index) {
        picker.selectedSegment = index
        return picker.sendAction(picker.action, to: picker.target)
    }
    return root.subviews.contains { !$0.isHiddenOrHasHiddenAncestor && pressSegment(in: $0, named: label) }
}

@MainActor
private func checkSheetSurface(_ sheet: SettingsPanel) throws {
    let children = sheet.card.subviews
    try check(sheet.subviews.compactMap { $0 as? Panel } == [sheet.card], "duplicate settings frame")
    try check(children.compactMap { $0 as? DesktopHost }.count == 1 &&
              children.compactMap { $0 as? NSHostingView<AnyView> }.count == 1,
              "missing or duplicated settings material or page")
}

@MainActor
func checkPanelCoverage(_ body: Workspace, _ panels: [Panel], line: Int = #line) throws {
    let workspace = body.backdrop
    func nodes(_ elements: [Any]) -> Set<ObjectIdentifier> {
        Set(elements.map { ObjectIdentifier($0 as AnyObject) })
    }
    let controls = nodes(NSAccessibility.unignoredChildren(from: [body.editor.bar, body.status.usageButton]))
    let tree = nodes(body.window!.accessibilityChildren() ?? [])
    let order = nodes(body.accessibilityChildrenInNavigationOrder() ?? [])
    try check(controls.count >= 2, "no composer and status accessibility controls", line: line)
    if body.subviews.contains(where: { $0 is DesktopOverlay }) {
        try check(controls.isDisjoint(with: tree) && controls.isDisjoint(with: order),
                  "covered controls reachable through accessibility", line: line)
        let overlay = nodes(NSAccessibility.unignoredChildren(from: body.subviews.filter { $0 is DesktopOverlay }))
        try check(!overlay.isDisjoint(with: tree) && !overlay.isDisjoint(with: order),
                  "modal controls missing from accessibility", line: line)
    } else {
        try check(controls.isSubset(of: tree) && controls.isSubset(of: order),
                  "composer or status missing when uncovered", line: line)
    }
    try check(workspace.layer?.mask == nil, "stale cutout underneath modal content", line: line)
    for panel in panels where !panel.isHidden {
        let surfaces = panel.subviews.compactMap { $0 as? DesktopHost }.filter { !$0.isHiddenOrHasHiddenAncestor }
        guard surfaces.count == 1, let host = surfaces.first else {
            throw InspectionFailure("missing or stacked modal surface", line: line)
        }
        try check(host.frame == panel.bounds && host.alphaValue == 1 && panel.alphaValue == 1 && workspace.coveredByPanel,
                  "detached or transparent panel", line: line)
        let effects = host.subviews.compactMap { $0 as? NSVisualEffectView }
        if host.role == .menu && body.look.palette.allowsMenuBlur {
            try check(host.paintedColor == nil && effects.count == 1 && effects.first?.material == .menu &&
                      effects.first?.frame == host.bounds, "missing or stacked menu backdrop", line: line)
        } else {
            try check(effects.isEmpty && host.paintedColor?.alphaComponent == 1,
                      "workspace can show through a solid panel", line: line)
        }
    }
}

@MainActor
func inspectSettingsPanels(_ client: ChatWindow) async throws -> [String] {
    let body = client.body, menu = body.completions
    let editor = body.editor, input = editor.input
    var opened = [String]()
    func press(_ code: UInt16) throws {
        try check(body.handle(key(code, "")), "route ignored \(code)")
    }
    func type(_ text: String) {
        editor.replace("")
        client.window.makeFirstResponder(input)
        input.insertText(text, replacementRange: input.selectedRange())
    }
    func sheet(_ route: SettingsRoute) throws -> SettingsPanel {
        guard let view = body.settingsPanel, view.route == route, body.quickPicker == nil else {
            throw InspectionFailure("missing signed panel \(route)")
        }
        body.layoutSubtreeIfNeeded()
        view.layoutSubtreeIfNeeded()
        try checkSheetSurface(view)
        try checkPanelCoverage(body, [view.card])
        try check(view.bounds.contains(view.card.frame) && view.card.frame.width > 300, "sheet outside viewport")
        try check(view.card.subviews.last?.bounds.width ?? 0 > 290, "empty settings content")
        return view
    }
    try await wait { editor.badge.preset == "日常" }
    try checkPanelCoverage(body, [])
    type("草稿和光标")
    let range = NSRange(location: 1, length: 2)
    input.setSelectedRange(range)
    let send = editor.send
    guard let selectHome = body.onHome, let selectSession = body.sidebar.onSelect else {
        throw InspectionFailure("session actions unavailable")
    }
    try check(send.isEnabled, "send unavailable before opening presets")
    editor.bar.rootView.pickPreset?()
    body.look.setTheme(.light)
    let panel = try sheet(.presets)
    try check(panel.action == "switch" && !panel.card.frame.intersects(editor.frame), "wrong default preset popup")
    // SwiftUI does not export the composer buttons to an AX client while
    // offscreen. Invoke the same Button action independently of hit testing.
    guard let choose = editor.bar.rootView.choose, editor.bar.rootView.canChoose else {
        throw InspectionFailure("missing model action under the presets panel")
    }
    let rect = editor.bar.convert(editor.bar.bounds, to: body.superview)
    let point = NSPoint(x: rect.minX + 56, y: rect.midY)
    try check(rect.contains(point) && body.hitTest(point) === panel, "pointer reached through preset panel")
    choose()
    try check(body.settingsPanel === panel && body.quickPicker == nil, "model button stacked a picker above presets")
    body.status.usageButton.performClick(nil)
    try check(body.status.overlay == nil && body.settingsPanel === panel, "usage stacked above presets")
    body.status.usage.onContext?()
    try check(body.status.overlay == nil && body.settingsPanel === panel,
              "covered usage or context control remained actionable under the preset panel")
    send.performClick(nil)
    try check(body.settingsPanel === panel && input.string == "草稿和光标", "stale send submitted under preset")
    selectHome()
    await Task.yield()
    try check(client.session.selection == "main" && body.settingsPanel === panel, "stale home switched sessions")
    try checkPanelCoverage(body, [panel.card])
    try press(53)
    try check(body.settingsPanel == nil && input.string == "草稿和光标" && input.selectedRange() == range &&
              client.window.firstResponder === input, "preset dismissal lost draft or caret")
    try checkPanelCoverage(body, [])
    choose()
    try check(body.settingsPanel == nil && body.quickPicker != nil, "model button suppressed after closing panel")
    send.performClick(nil)
    try check(body.quickPicker != nil && input.string == "草稿和光标", "stale send submitted under picker")
    selectSession("missing")
    await Task.yield()
    try check(client.session.selection == "main" && body.quickPicker != nil, "stale sidebar switched sessions")
    try press(53)
    try check(input.string == "草稿和光标" && input.selectedRange() == range && body.quickPicker == nil,
              "quick picker dismissal lost draft or selection")
    opened.append("预设")
    type("/modelpreset")
    try await wait { menu.rows.first?.value == "/modelpreset" }
    try press(48)
    try await wait { menu.rows.count == 5 }
    let actions = ["list", "save", "switch", "clear", "delete"]
    try check(input.string == "/modelpreset " && menu.rows.map(\.value) == actions.map { "/modelpreset " + $0 },
              "tab omitted SDK preset operations")
    for (index, action) in actions.enumerated() {
        if index > 0 { type("/modelpreset "); try await wait { menu.rows.count == actions.count } }
        menu.select(index, execute: true)
        if ["save", "switch", "delete"].contains(action) {
            try check(input.string == "/modelpreset \(action) " && body.settingsPanel == nil, "did not wait for a name")
            if action == "delete" {
                try await wait { menu.rows.first?.disabled == true }
                try press(36)
                try check(body.settingsPanel == nil && !input.string.isEmpty, "workspace preset was deletable")
                try check(client.present(.presets, action: action), "could not open delete view")
            } else {
                if action == "save" { input.insertText("day", replacementRange: input.selectedRange()) }
                try await wait { menu.rows.first?.disabled == false }
                try press(36)
            }
        }
        let view = try sheet(.presets)
        try check(view.action == action, "wrong preset operation \(action)")
        if action == "switch" { try check(view.name == "日常", "lost selected preset identity") }
        if action == "save" { try check(view.name == "day", "lost entered preset name") }
        opened.append(view.action)
        view.close()
    }
    for text in ["/model", "/models"] {
        type(text)
        try await wait { menu.rows.first?.value == "/model" }
        try press(36)
        let view = try sheet(.models)
        try check(input.string.isEmpty, "model command left in draft")
        ShellChecks.resize(body, 640, 480)
        body.look.setTheme(.dark)
        _ = try sheet(.models)
        body.look.setTheme(.light)
        _ = try sheet(.models)
        view.close()
        try checkPanelCoverage(body, [])
        opened.append("模型中心")
    }
    type("/switch")
    try await wait { menu.rows.first?.value == "/switch" }
    try press(36)
    try check(body.settingsPanel == nil && body.quickPicker != nil && input.string.isEmpty, "switch opened settings")
    try press(53)
    opened.append("快选")
    type("/modelpreset clear bad")
    try await wait { menu.rows.first?.disabled == true }
    try press(53)
    editor.submit()
    try check(input.string == "/modelpreset clear bad" && body.settingsPanel == nil, "invalid command leaked")
    type("/modelpreset")
    try await wait { menu.rows.first?.value == "/modelpreset" }
    try press(36)
    _ = try sheet(.presets)
    try await client.session.select(nil)
    try check(body.settingsPanel == nil, "sheet retained across sessions")
    try await wait { menu.modelsMenu.options.count == 3 }
    type("/models")
    try await wait { menu.rows.first?.value == "/model" }
    try press(36)
    let home = try sheet(.models)
    try check(client.session.selection == nil, "viewing models claimed an empty conversation")
    home.close()
    return opened
}

extension ProjectDriver {
    func desktopControls(restored: Bool) async throws -> [String] {
        try await session.focus(true)
        guard let connection = session.connection else { throw InspectionFailure("missing desktop link") }
        let previousSelection = session.selection
        let owner = UUID(), look = body.look
        let draft = try client.defaults.editPreferences()
        let start = draft.current.controls
        let original = try await connection.desktopShortcuts()
        var seen = [String]()
        func action(_ k: UInt16, _ letter: String, _ flags: NSEvent.ModifierFlags, repeated: Bool = false) -> Bool {
            body.handle(key(k, letter, flags, repeated: repeated))
        }
        func expectPage(_ page: SettingsRoute, name: String) throws {
            guard let sheet = body.settingsPanel, sheet.route == page, body.quickPicker == nil else {
                throw InspectionFailure("not on \(name)")
            }
            try checkSheetSurface(sheet)
            body.layoutSubtreeIfNeeded()
            sheet.layoutSubtreeIfNeeded()
            try checkPanelCoverage(body, [sheet.card])
            sheet.peek(true)
            sheet.needsLayout = true
            sheet.layoutSubtreeIfNeeded()
            try check(sheet.alphaValue < 0.1 && sheet.alphaValue > 0, "preview lost the release target")
            try checkPanelCoverage(body, [])
            sheet.peek(false)
            try checkPanelCoverage(body, [sheet.card])
            try check(!client.window.isVisible && session.selection == previousSelection, "settings changed selection or presented the window")
            sheet.close()
            seen.append(name)
        }
        func actual() throws {
            try check(input.font?.pointSize == 19 && input.font?.fontName == NSFont.monospacedSystemFont(ofSize: 19, weight: .regular).fontName,
                      "custom text face not applied")
            try check(body.status.memory.isHidden && editor.bar.rootView.usage == nil, "status controls not applied")
            try check(!action(43, ",", .command), "previous binding still active")
            try check(!action(38, "j", [.command, .shift], repeated: true) || body.settingsPanel == nil, "repeated key opened settings")
            try check(action(38, "j", [.command, .shift]), "new binding not active")
            try expectPage(.settings, name: "settings")
        }
        func checkTranscript(_ pointSize: CGFloat, face: String) throws {
            body.layoutSubtreeIfNeeded()
            let doc = try projectChild(body.transcript, TranscriptDocument.self)
            guard let storage = doc.textStorage else { throw InspectionFailure("no text storage") }
            // TextKit resolves CJK runs through the cascade. Check the chosen
            // face on Latin glyphs and actual sizes on both scripts.
            for marker in ["保留第二行", "Message", "正文", "Example"] {
                let offset = (storage.string as NSString).range(of: marker).location
                guard offset != NSNotFound, let font = storage.attribute(.font, at: offset, effectiveRange: nil) as? NSFont,
                      let paragraph = storage.attribute(.paragraphStyle, at: offset, effectiveRange: nil) as? NSParagraphStyle
                else { throw InspectionFailure("missing transcript \(marker) style") }
                let matchesFace = !marker.allSatisfy(\.isASCII) || font.fontName == face
                try check(font.pointSize == pointSize && matchesFace &&
                          paragraph.minimumLineHeight >= pointSize + 8, "wrong \(marker) \(font) / \(paragraph.minimumLineHeight)")
            }
        }
        if restored {
            try check(start.size == 19 && start.sendKey == .commandEnter, "desktop settings lost on restart")
            try actual()
            return ["restored"]
        }
        try check(start.shortcuts == nil && original.canApply, "dirty desktop profile")
        draft.preview.controls.font = .ioskeleyMono
        draft.preview.controls.size = 19
        draft.preview.controls.showMemory = false
        draft.preview.controls.showContext = false
        draft.preview.controls.sendKey = .commandEnter
        draft.preview.controls.shortcuts = try await connection.desktopShortcuts([.settings: "super+shift+j"])
        look.previewOptions(draft.preview, owner: owner)
        try check(body.status.memory.isHidden && editor.bar.rootView.usage == nil && input.font?.pointSize == 19,
                  "preview missed real chat controls")
        try check(!action(38, "j", [.command, .shift]), "preview activated unsaved binding")
        look.endPreview(owner: owner)
        try check(!body.status.memory.isHidden && editor.bar.rootView.usage != nil && input.font?.pointSize != 19,
                  "cancel did not restore actual controls")
        try draft.apply()
        look.refreshPreferences()
        try actual()
        input.setMarkedText("sh", selectedRange: NSRange(location: 2, length: 0), replacementRange: input.selectedRange())
        try check(!action(38, "j", [.command, .shift]) && body.settingsPanel == nil, "shortcut consumed IME")
        input.endComposition()
        editor.replace("")
        client.window.makeFirstResponder(input)
        type("/login")
        try await wait { body.completions.rows.first?.value == "/login" }
        try tap(36)
        try expectPage(.login, name: "login")
        body.sidebar.host.rootView.account?()
        try expectPage(.accounts, name: "accounts")
        try check(action(32, "u", [.command, .shift]), "usage key")
        try expectPage(.usage, name: "usage")
        try check(action(46, "m", [.command, .shift]), "models key")
        try expectPage(.models, name: "models")
        try check(action(46, "m", .control) && body.quickPicker != nil, "one turn key")
        try tap(53)
        seen.append("temporary")
        try check(action(35, "p", .option) && body.quickPicker != nil, "quick key")
        try tap(53)
        seen.append("quick")
        type("第一行")
        input.keyDown(with: key(36, "\r"))
        try check(input.string == "第一行\n" && session.selection == nil, "return submitted with command-return preference")
        type("保留第二行 Message")
        let text = input.string
        input.keyDown(with: key(36, "\r", .command, repeated: true))
        try check(input.string == text && session.selection == nil, "repeat sent message")
        input.keyDown(with: key(36, "\r", .command))
        try await wait { session.active?.state.isTerminal == true }
        try check(session.active?.state == .completed, "explicit send failed")
        try checkTranscript(19, face: NSFont.monospacedSystemFont(ofSize: 19, weight: .regular).fontName)
        var preview = draft.preview
        preview.controls.font = .geist
        preview.controls.size = 15
        look.previewOptions(preview, owner: owner)
        guard let rounded = NSFont.systemFont(ofSize: 15).fontDescriptor.withDesign(.rounded),
              let face = NSFont(descriptor: rounded, size: 15) else { throw InspectionFailure("no system rounded face") }
        try checkTranscript(15, face: face.fontName)
        preview.controls.font = .system
        look.previewOptions(preview, owner: owner)
        try checkTranscript(15, face: NSFont.systemFont(ofSize: 15).fontName)
        look.endPreview(owner: owner)
        try checkTranscript(19, face: NSFont.monospacedSystemFont(ofSize: 19, weight: .regular).fontName)
        seen.append("send")
        return seen
    }
}

extension ProjectDriver {
    private func selectCommand(_ text: String, model: String, effort: String?) async throws {
        let command = String(text.prefix { !$0.isWhitespace })
        type(text)
        try await wait { body.completions.rows.first?.value == command }
        try tap(36)
        try await wait { input.string.isEmpty && editor.modelReady && models.selected?.model == model }
        try check(models.selected?.effort == effort, "unexpected effort for \(text)")
    }

    func selectorEffort() async throws -> [String] {
        try check(models.selected?.effort == "low", "missing source effort")
        try await selectCommand("/switch @reviewer", model: "k3.1-pro", effort: "low")
        try await selectCommand("/model ^kimi-code/k3.2-flash:max", model: "k3.2-flash", effort: "max")
        try await selectCommand("/switch openai/gpt-5.4-mini", model: "gpt-5.4-mini", effort: "xhigh")
        try await selectCommand("/model openai/gpt-4.1-nano", model: "gpt-4.1-nano", effort: nil)
        try check(session.selection == nil && session.conversations.isEmpty, "selector created an empty session")
        return [models.initial?.model ?? "", input.string]
    }

    func checkSelector(missing: Bool) async throws -> [Any] {
        let pro = "k3.1-pro"
        if missing {
            let draft = "手动恢复可用模型"
            type(draft)
            try check(models.sessionModel == nil && !editor.modelReady && !editor.send.isEnabled &&
                      editor.bar.rootView.canChoose, "withdrawn default was selected or blocked recovery")
            editor.submit()
            try check(session.selection == nil && input.string == draft, "missing model silently sent draft")
            try await pick(pro)
            try check(session.selection == nil && input.string == draft && models.initial?.model == pro,
                      "welcome choice claimed a lease or replaced the draft")
            editor.submit()
            try await wait { session.active?.state.isTerminal == true }
            guard let run = session.active, run.state == .completed, run.model == pro else {
                throw InspectionFailure("explicit selection failed to recover the conversation")
            }
            return [pro, !models.options.isEmpty]
        }
        let bad = "/switch unavailable/not-authorized"
        type(bad)
        try await wait { body.completions.rows.first?.value == "/switch" }
        try tap(36)
        try await wait { !body.error.isHidden }
        try check(input.string == bad && models.initial == nil && session.selection == nil, "invalid selector consumed")
        body.error.present(nil)
        editor.replace("")
        try await selectCommand("/switch @slow", model: pro, effort: "high")
        try check(models.initial?.model == pro && session.selection == nil, "role did not resolve on welcome")
        let actual = "按角色指定模型"
        try submit(actual)
        let run = try await finish(actual, model: pro, effort: "high")
        try await selectCommand("/model kimi-code/k3.2-flash", model: "k3.2-flash", effort: "high")
        let again = "保留会话档位"
        try submit(again)
        let next = try await finish(again, model: "k3.2-flash", effort: "high")
        return [run.model ?? "", run.effort ?? "", next.model ?? "", next.effort ?? ""]
    }
}

extension ProjectDriver {
    func taskOverride() async throws -> [String] {
        let flash = "k3.2-flash", pro = "k3.1-pro"
        let text = "只验证任务选择"
        type(text)
        editor.bar.rootView.choose?()
        guard let panel = body.quickPicker else { throw InspectionFailure("missing quick picker") }
        func toggle() throws {
            try check(body.handle(key(35, "p", .option)), "scope key ignored")
        }
        try toggle()
        try check(panel.scope == .task && panel.ribbon.isHidden && panel.highlighted?.model == flash,
                  "unexpected initial Task override")
        try toggle()
        try check(panel.scope == .session && !panel.ribbon.isHidden, "Task key did not return")
        panel.rail.rootView.toggleTask()
        try check(panel.scope == .task, "Task button opened the wrong chooser")
        try tap(53)
        try check(models.taskModel == nil && input.string == text, "cancelled Task choice leaked")
        editor.bar.rootView.choose?()
        guard let picker = body.quickPicker else { throw InspectionFailure("missing second quick picker") }
        picker.rail.rootView.toggleTask()
        picker.search.stringValue = pro
        picker.controlTextDidChange(Notification(name: .init("changed")))
        try await wait { picker.highlighted?.model == pro }
        try tap(36)
        try check(models.taskModel == pro && models.sessionModel == flash && models.initial == nil &&
                  models.once == nil && session.selection == nil && input.string == text, "Task choice changed main role")
        editor.submit()
        let run = try await finish(text, model: flash, effort: "low")
        guard let original = session.selection, models.taskModel == pro else {
            throw InspectionFailure("Task choice was not carried into the selected session")
        }
        try await session.select("fresh")
        try await wait { self.editor.modelReady && self.models.sessionModel == flash }
        try check(models.taskModel == nil, "Task choice leaked across sessions")
        try await session.select(original)
        try await wait { self.editor.modelReady && self.models.sessionModel == flash }
        try check(models.taskModel == pro, "Task override did not return with its own conversation")
        return [run.model ?? "", models.taskModel ?? ""]
    }
}

extension ChatWindow {
    // A hidden AppKit window has no system accessibility client. Enable local
    // SwiftUI accessibility before the first async load, just like the hub probes.
    func enableSettingsAccess() throws {
        guard let view = body.settingsPanel?.card.subviews.last as? NSHostingView<AnyView>
        else { throw InspectionFailure("missing live settings content") }
        view.rootView = AnyView(view.rootView.environment(\.accessibilityEnabled, true))
        body.layoutSubtreeIfNeeded()
    }

    func pressSetting(_ label: String, line: Int = #line, activate: Bool = true) async throws {
        var button: AnyObject?
        try await wait(line) {
            body.layoutSubtreeIfNeeded()
            guard let host = body.settingsPanel?.card.subviews.last else { return false }
            button = panelControl(in: host, named: label, enabled: true)
            return button != nil
        }
        if activate {
            let tapped = body.settingsPanel.map { pressSegment(in: $0.card, named: label) } ?? false
            try check(tapped || button?.accessibilityPerformPress?() == true, "inactive setting \(label)", line: line)
        }
        try check(!window.isVisible, "settings presented a visible window", line: line)
    }

}

extension ProjectDriver {
    func settingsJourney(_ action: String) async throws -> [String] {
        client.window.setContentSize(NSSize(width: 1120, height: 760))
        if action.hasSuffix("-secret") { try await session.select("native") }
        try await session.focus(true)
        try await wait { editor.modelReady && session.canSend }
        client.window.makeFirstResponder(input)
        if action.hasSuffix("-secret") {
            type("草稿前替换内容草稿后")
            input.setSelectedRange((input.string as NSString).range(of: "替换内容"))
            try check(client.present(.access), "cannot present permissions")
            try client.enableSettingsAccess()
            try await client.pressSetting("命名密钥")
            try await client.pressSetting("委托…")
            try await client.pressSetting("创建引用")
            try await client.pressSetting("settings.secret.insert")
            try await wait { body.settingsPanel == nil && !input.string.contains("替换内容") }
            let chips = editor.attachments.composition(input.string).chips
            guard chips.count == 1, let ref = chips.first?.reference, ref.grant != nil,
                  session.active == nil, input.string.hasPrefix("草稿前"), input.string.hasSuffix("草稿后")
            else { throw InspectionFailure("did not preserve selection and reference grant") }
            editor.submit()
            try await wait { session.active?.state == .completed }
            return [ref.title]
        }

        let first = "k3.2-flash", other = "k3.1-pro"
        let initial = action.hasSuffix("-wizard")
        if initial {
            type("/setup")
            try await wait { body.completions.rows.first?.value == "/setup" }
            try tap(36)
            try check(body.settingsPanel?.route == .setup, "setup command missed wizard")
            try client.enableSettingsAccess()
            try await client.pressSetting("下一步", activate: false)
            try tap(125)
            try tap(36)
            try tap(125)
            try tap(36)
            try check(session.selection == nil && models.sessionModel == first, "draft committed before confirmation")
            try tap(36)
            try await wait { body.settingsPanel == nil && models.sessionModel == other && editor.modelReady }
            try check(session.selection != nil && session.access == .edit && session.active == nil &&
                      session.snapshot.items.isEmpty && session.conversations.isEmpty, "expected one unsent draft")
            try check(client.window.title == "catboy · 新建会话" && body.state.placeholder == "输入你的问题…" &&
                      !editor.location.isHidden && body.transcript.isHidden, "setup moved the unsent draft to follow-up")
            var readonly = body.state
            readonly.rights = .observe
            try check(!readonly.editable && readonly.card(expanded: false) == .observer(false),
                      "first question presentation bypassed the editing lease")
            try check(body.handle(key(46, "m", .control)), "turn picker did not open")
            body.layoutSubtreeIfNeeded()
            guard let firstPicker = body.quickPicker, firstPicker.card.frame.minY > editor.frame.maxY else {
                throw InspectionFailure("first question picker did not open below the draft")
            }
            try tap(53)
            try check(models.once == nil && body.quickPicker == nil && client.window.firstResponder === input,
                      "one-turn cancel stole focus or bound a model")
            type("临时提问")
            try check(body.handle(key(46, "m", .control)), "turn shortcut unavailable")
            guard let panel = body.quickPicker else { throw InspectionFailure("one-turn picker absent") }
            panel.search.stringValue = first
            panel.controlTextDidChange(Notification(name: .init("changed")))
            try await wait { panel.highlighted?.model == first }
            try tap(36)
            try check(models.once?.model == first && models.sessionModel == other, "one-turn changed session")
            editor.submit()
        } else {
            try check(models.sessionModel == other && models.once == nil, "preference lost on reopen")
            try submit("再次提问")
        }
        let expected = initial ? "只发一轮" : "重新打开"
        try await wait { session.canSend && session.snapshot.items.last?.text == expected }
        guard let id = session.selection, let run = session.active, run.state == .completed, models.once == nil,
              let account = session.snapshot.usage?.account, let sent = run.model, let saved = models.sessionModel
        else { throw InspectionFailure("missing model or account readback") }
        try check(client.window.title != "catboy · 新建会话" && body.state.placeholder == "输入后续问题…" &&
                  editor.location.isHidden && !body.transcript.isHidden, "sent message kept welcome layout")
        try check(body.handle(key(46, "m", .control)), "follow-up picker unavailable")
        body.layoutSubtreeIfNeeded()
        guard let followUp = body.quickPicker, followUp.card.frame.maxY < editor.frame.minY else {
            throw InspectionFailure("follow-up picker did not open above the draft")
        }
        try tap(53)
        if !initial {
            let draft = "额度不足时保留的追问"
            try submit(draft)
            try await wait { !body.error.isHidden && input.isEditable && !body.outbox.busy }
            try check(body.error.text.stringValue.contains("额度") && input.string == draft,
                      "quota rejection lost the draft or did not explain recovery")
            try await pick(first, confirm: false)
            try check(!body.error.isHidden && models.sessionModel == other, "cancel cleared a valid quota notice")
            try await pick(first)
            try check(body.error.isHidden && input.string == draft, "new model retained the depleted model's notice")
            body.error.present("请重新核对审批")
            try await pick(other)
            try check(!body.error.isHidden && body.error.text.stringValue == "请重新核对审批" && input.string == draft,
                      "switch discarded an unrelated warning or sent the draft")
            models.confirm(.init(model: first, effort: "unsupported-fixture-effort"))
            try await wait { body.error.text.stringValue.contains("无法更改会话模型") }
            try check(!body.error.isHidden && models.sessionModel == other && input.string == draft,
                      "rejected choice changed the selected model or draft")
            try await pick(first)
            try check(body.error.isHidden && input.string == draft, "recovered selection retained the model error")
            try await pick(other)
        }
        return [id, account, sent, saved]
    }
}
