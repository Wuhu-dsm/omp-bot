import AppKit
import SwiftUI
import OmpClient

@MainActor
func inspectQuickPicker(_ client: ChatWindow) async throws -> [String] {
    let body = client.body, menu = body.completions.modelsMenu
    let input = body.editor.input, window = client.window
    let cursor = input.selectedRange()
    func tap(_ code: UInt16, _ modifiers: NSEvent.ModifierFlags = []) throws {
        try check(body.handle(key(code, "", modifiers)), "unhandled picker key \(code)")
    }
    func popup() throws -> QuickPicker {
        guard let panel = body.quickPicker else { throw InspectionFailure("missing anchored chooser") }
        body.layoutSubtreeIfNeeded()
        panel.layoutSubtreeIfNeeded()
        try check(body.shortcuts == nil && !body.editor.frame.intersects(panel.card.frame)
                  && panel.bounds.contains(panel.card.frame), "model chooser covers draft or falls outside workspace")
        return panel
    }
    func mouse(_ kind: NSEvent.EventType, _ view: NSView, _ x: CGFloat = 0.5, _ y: CGFloat = 0.5) throws -> NSEvent {
        let point = view.convert(NSPoint(x: view.bounds.width * x, y: view.bounds.height * y), to: nil)
        guard let event = NSEvent.mouseEvent(with: kind, location: point, modifierFlags: [], timestamp: 0,
            windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1) else {
            throw InspectionFailure("missing pointer input")
        }
        return event
    }
    func click(_ cell: CandidateRow) throws {
        try check(cell.frame.width > 0 && cell.frame.height > 0, "row has no hit area")
        cell.mouseDown(with: try mouse(.leftMouseDown, cell))
        cell.mouseUp(with: try mouse(.leftMouseUp, cell))
    }
    func travel(_ picker: QuickPicker) throws {
        let level = picker.ribbon.value, candidate = picker.focus, position = picker.ribbon.frame
        for cell in picker.results.cells.reversed() {
            cell.mouseMoved(with: try mouse(.mouseMoved, cell))
            try check(picker.focus == candidate && picker.ribbon.value == level && picker.ribbon.frame == position,
                      "passive motion changed choice, effort, or pointer target")
        }
    }

    let first = try popup()
    try check(first.subviews.compactMap { $0 as? Panel } == [first.card] &&
              first.detail.superview === first.card, "quick picker split into separate floating panels")
    do {
        let panel = first.card
        let outer = panel.ambient, inner = panel.contact
        guard let surface = panel.subviews.first as? DesktopHost, outer.superlayer === panel.layer,
              inner.superlayer === panel.layer else { throw InspectionFailure("missing model card surface") }
        try check(panel.radius == (first.bounds.height <= 500 ? 20 : 25) && surface.radius == panel.radius && surface.role == .menu,
                  "picker and its details have different contours")
        if !body.look.palette.highContrast {
            let pair = DesktopShadow.command(modal: false, dark: body.look.palette.dark)
            try check(outer.shadowOpacity > 0 && inner.shadowOpacity > 0 &&
                      outer.shadowRadius == pair.ambient.radius && inner.shadowRadius == pair.contact.radius,
                      "picker is missing its layered elevation")
        }
    }
    try await wait { first.page?.active == "日常" }
    first.layoutSubtreeIfNeeded()
    try check(first.focus == "first" && first.ribbon.value == "high" && !first.ribbon.isHidden,
              "current session model not focused")
    try check(first.results.cells.map { $0.rootView.entry.model } == ["first", "second", "opaque"]
              && first.results.cells[0].rootView.entry.recent, "lost SDK recent groups")
    let namesakes = [first.results.cells[0], first.results.cells[2]]
    try check(Set(namesakes.map { $0.rootView.entry.title }).count == 1 &&
              Set(namesakes.compactMap { $0.rootView.entry.option?.provider }).count == 2, "missing namesake fixture")
    try check(namesakes.allSatisfy {
        $0.isAccessibilityElement() && $0.accessibilityLabel()?.contains($0.rootView.entry.selector) == true
    } && namesakes.map { $0.isAccessibilitySelected() } == [true, false],
              "same model names have no accessible provider identity")
    let current = first.focus!
    try tap(48)
    guard let owner = first.rail.rootView.selected else { throw InspectionFailure("Tab ignored providers") }
    try check(!first.results.cells.isEmpty && first.results.cells.allSatisfy {
        $0.rootView.entry.option?.provider == owner
    }, "Tab did not filter the quick picker")
    try tap(48, .shift)
    try check(first.rail.rootView.selected == nil && first.focus == current, "Shift-Tab lost all providers")
    try tap(119)
    try check(first.focus == "opaque" && menu.sessionModel == current, "End committed or missed the last model")
    try tap(115)
    try check(first.focus == current && first.detail.rootView.entry?.id == current,
              "Home lost the first model preview")
    guard let point = first.page?.points.first, let route = point.routes.first else {
        throw InspectionFailure("missing chart route")
    }
    try tap(125)
    first.detail.rootView.select(route)
    try check(first.highlighted?.selector == route && body.quickPicker === first && menu.sessionModel == current,
              "chart point failed to focus a visible route or committed it")
    let replaced = first.results.cells[0]
    first.apply()
    try check(!replaced.accessibilityPerformPress() && body.quickPicker === first && first.focus == current,
              "replaced row accepted a stale press")
    try check(first.results.cells[1].accessibilityPerformPress() && first.focus == "second" &&
              first.results.cells[0].accessibilityPerformPress() && first.focus == current && body.quickPicker === first,
              "current rows no longer accept accessibility presses")
    try travel(first)
    let ribbon = first.ribbon
    ribbon.mouseDown(with: try mouse(.leftMouseDown, ribbon, 0.01))
    try check(ribbon.tracking && ribbon.value == "low", "pointer down did not take slider")
    ribbon.mouseDragged(with: try mouse(.leftMouseDragged, ribbon, 1.4, -3))
    try click(first.results.cells[1])
    try travel(first)
    try check(first.focus == current && ribbon.value == "max" && menu.selected?.effort == "high",
              "drag escaped the slider or changed the committed model")
    try tap(53)
    try check(!ribbon.tracking && ribbon.value == "high" && body.quickPicker === first, "drag cancel changed model")
    ribbon.mouseDown(with: try mouse(.leftMouseDown, ribbon, 0.01))
    // Cross the list, reverse past both edges and return without lifting.
    for (x, y, level) in [(0.93, -2.0, "max"), (-0.2, -3.0, "low"), (0.5, -1.0, "high"), (1.2, 1.0, "max")] {
        ribbon.mouseDragged(with: try mouse(.leftMouseDragged, ribbon, x, y))
        try check(ribbon.tracking && ribbon.value == level && first.focus == current &&
                  menu.selected?.effort == "high" && body.quickPicker === first,
                  "reversing one press changed model, lost capture or committed at \(level)")
    }
    ribbon.mouseUp(with: try mouse(.leftMouseUp, ribbon, 1.1, -1))
    try check(!ribbon.tracking && ribbon.value == "max" && first.focus == current, "drag release lost focus")
    try tap(53)
    try await wait { menu.selected?.effort == "max" && body.editor.modelReady }
    try check(body.quickPicker == nil && window.firstResponder === input && input.selectedRange() == cursor,
              "closing lost prompt selection")

    body.completions.pickModel(.turn)
    let temporary = try popup()
    try tap(123)
    try tap(53)
    try check(menu.once == nil && menu.selected?.effort == "max", "cancelled one-turn change leaked")
    body.editor.bar.rootView.choose?()
    let roles = try popup()
    try await wait { roles.page?.roles.count == 4 }
    let active = roles.ribbon.value
    roles.ribbon.cycle.performClick(nil)
    try check(roles.ribbon.value != active, "thinking button did not wrap")
    roles.search.stringValue = "@"
    roles.controlTextDidChange(Notification(name: .init("changed")))
    try check(roles.results.cells.map { $0.rootView.entry.id } == ["@slow", "@reviewer"] && roles.ribbon.isHidden && roles.rail.isHidden,
              "unexpected direct role choices \(roles.results.cells.map { $0.rootView.entry.id })")
    try check(roles.focus == "@reviewer" && roles.results.cells.map { $0.rootView.current } == [false, true],
              "roles on the same model lost the SDK cursor")
    try check(roles.results.cells.allSatisfy {
        let label = $0.accessibilityLabel() ?? ""
        return label.contains($0.rootView.entry.id) && label.contains($0.rootView.entry.selector)
    }, "roles targeting the same model cannot be distinguished")
    roles.layoutSubtreeIfNeeded()
    try check(roles.detail.isHidden && roles.card.frame.width <= 420, "roles retained the chart or provider space")
    roles.dismiss.performClick(nil)
    try check(roles.search.stringValue == "" && body.quickPicker === roles, "clear closed the role search")
    try tap(125)
    try tap(125)
    try check(roles.highlighted?.model == "opaque" && roles.ribbon.value == nil
              && !roles.ribbon.step(1), "fabricated unsupported thinking level")
    try tap(126)
    try tap(123)
    try tap(53)
    try check(menu.selected?.effort == "max" && menu.selected?.model == current,
              "escape applied another model")
    body.editor.bar.rootView.choose?()
    let filtered = try popup()
    // An immediate Return must follow just this search. Escape before the
    // reply drops it; no stale result may commit the old list or next query.
    filtered.search.stringValue = "second"
    filtered.controlTextDidChange(Notification(name: .init("changed")))
    try tap(36)
    try check(body.quickPicker === filtered, "Return committed the old list before SDK ranking")
    try tap(53)
    try check(filtered.search.stringValue.isEmpty && body.quickPicker === filtered, "escape lost query scope")
    filtered.search.stringValue = "second"
    filtered.controlTextDidChange(Notification(name: .init("changed")))
    try await wait { filtered.highlighted?.model == "second" }
    try tap(123)
    try tap(53)
    try check(filtered.search.stringValue.isEmpty && filtered.highlighted?.model == "second" &&
              filtered.ribbon.value == "low", "clearing a query moved pending effort to the active model")
    try tap(53)
    try check(menu.selected?.effort == "max" && menu.selected?.model == current && body.quickPicker == nil,
              "escape changed the active effort after filtering")
    body.completions.pickModel(.turn)
    let inherited = try popup()
    try tap(123)
    try tap(123)
    inherited.search.stringValue = "@reviewer"
    inherited.controlTextDidChange(Notification(name: .init("changed")))
    try check(inherited.highlighted?.role?.effort == "inherit" && inherited.ribbon.isHidden,
              "missing inherited role or visible effort control")
    try tap(36)
    try check(menu.once == ModelSelection(model: "second", effort: "high") && menu.selected?.effort == "max",
              "temporary role used an edit marker or the hidden slider")
    menu.setOnce(nil)
    body.editor.bar.rootView.choose?()
    let picker = try popup()
    let original = picker.frame
    picker.frame.size.width = 460
    picker.layoutSubtreeIfNeeded()
    try check(picker.detail.isHidden && picker.bounds.contains(picker.card.frame)
              && picker.ribbon.bounds.width > 300, "compact layout clipped slider")
    picker.frame = original
    picker.layoutSubtreeIfNeeded()
    let cells = picker.results.cells
    try click(cells[1])
    try check(picker.focus == "second" && picker.detail.rootView.entry?.model == "second" &&
              picker.ribbon.value == "high" && menu.sessionModel == current
              && cells[0].rootView.current && !cells[1].rootView.current
              && cells[0].isAccessibilitySelected() && !cells[1].isAccessibilitySelected(),
              "first click committed, or missed SDK clamp")
    try tap(123)
    try travel(picker)
    try check(picker.ribbon.value == "low", "effort movement not retained across rows")
    try tap(124)
    try click(cells[1])
    try check(!cells[1].accessibilityPerformPress(), "closed picker accepted a stale press")
    try check(body.quickPicker == nil && window.firstResponder === input, "second click failed to confirm")
    try await wait { menu.sessionModel == "second" && body.editor.modelReady }
    try check(input.selectedRange() == cursor && menu.selected?.effort == "high" && temporary.superview == nil,
              "draft, selected effort, or panel lifetime drift")
    body.completions.pickModel(.session, query: "@reviewer")
    let direct = try popup()
    try await wait { direct.highlighted?.role?.id == "reviewer" }
    try tap(36)
    try await wait { body.editor.modelReady }
    try check(menu.once == nil && menu.selected?.effort == "high" && input.selectedRange() == cursor,
              "session role failed to preserve effort or draft selection")
    let saved = [current, menu.sessionModel ?? "", input.string]
    body.look.setTheme(.dark)
    ShellChecks.resize(body, 720, 480)
    body.editor.bar.rootView.choose?()
    let narrow = try popup()
    let editor = body.editor.convert(body.editor.bounds, to: narrow)
    try check(narrow.card.frame.minY >= 16 && narrow.card.frame.maxY == editor.minY - 8 &&
              narrow.card.radius == 20,
              "narrow follow-up \(narrow.card.frame) lost screen inset or overlaps editor \(editor)")
    try checkPanelCoverage(body, [narrow.card])
    try checkPickerInk(narrow)
    body.look.setTheme(.light)
    ShellChecks.resize(body, 1160, 760)
    try checkPickerInk(narrow)
    body.look.toggleTransparency()
    try checkPickerInk(narrow)
    body.look.toggleTransparency()
    body.look.setTheme(.dark)
    try checkPickerInk(narrow)
    try await wait { narrow.page?.points.isEmpty == false }
    narrow.layoutSubtreeIfNeeded()
    let wideEditor = body.editor.convert(body.editor.bounds, to: narrow)
    try check(!narrow.detail.isHidden && narrow.card.bounds.contains(narrow.detail.frame) &&
              narrow.card.frame.width == 610 && narrow.card.frame.height == 425 &&
              narrow.card.frame.minX == wideEditor.minX && narrow.card.frame.maxY == wideEditor.minY - 8,
              "missing wide frontier or misplaced picker \(narrow.card.frame) beside \(wideEditor)")
    try checkPanelCoverage(body, [narrow.card])
    body.status.usageButton.performClick(nil)
    try check(body.status.overlay == nil && body.quickPicker === narrow,
              "covered status opened a second overlay above the model picker")
    _ = body.showSettings?(.presets)
    body.editor.bar.rootView.choose?()
    try check(body.settingsPanel == nil && body.quickPicker === narrow, "covered composer replaced the picker")
    ShellChecks.resize(body, 720, 480)
    try check(narrow.card.radius == 20 && narrow.card.bounds.contains(narrow.results.frame),
              "short picker clipped its result list")
    try checkPanelCoverage(body, [narrow.card])
    ShellChecks.resize(body, 1160, 760)
    try check(!narrow.detail.isHidden, "reopening wide picker lost the chart")
    try checkPanelCoverage(body, [narrow.card])
    try tap(53)
    try checkPanelCoverage(body, [])
    try check(input.string == saved[2] && input.selectedRange() == cursor && window.firstResponder === input,
              "theme change or resizing lost the draft")
    // There is no server-side cursor for an unsent welcome choice.
    try await client.session.select(nil)
    try await wait { menu.directory?.currentRole == "reviewer" && body.editor.modelReady }
    body.editor.bar.rootView.choose?()
    let fresh = try popup()
    try click(fresh.results.cells[0])
    try click(fresh.results.cells[0])
    try check(menu.initial?.model == "first" && menu.initial?.role == nil, "missing local choice")
    for expected in [nil, "reviewer", "slow"] as [String?] {
        body.completions.pickModel(.session, query: "@")
        let list = try popup()
        let marked = list.results.cells.filter { $0.rootView.current }.compactMap { $0.rootView.entry.role?.id }
        try check(marked == [expected].compactMap { $0 }, "stale welcome role checkmark \(marked)")
        guard expected != "slow" else { try tap(53); break }
        let target = list.results.cells[expected == nil ? 1 : 0]
        try click(target)
        try tap(36)
        try check(menu.initial?.role == target.rootView.entry.role?.id && menu.sessionModel == "second",
                  "lost explicit role on the same model")
    }
    body.editor.bar.rootView.choose?()
    let adjust = try popup()
    try check(adjust.highlighted?.model == "second" && adjust.ribbon.value == "high", "lost active welcome target")
    try tap(123)
    try check(adjust.ribbon.value == "low", "failed to adjust active effort")
    try tap(53)
    try check(menu.initial?.role == "slow" && menu.initial?.effort == "low" && menu.once == nil,
              "adjusting effort cleared the pending role")
    try check(client.session.selection == nil, "welcome choice created a conversation")
    return saved
}


// Isolate the first two glyphs, excluding the provider mark and the metrics.
@MainActor
private func checkPickerInk(_ picker: QuickPicker) throws {
    let p = picker.look.palette
    guard let field = picker.search.currentEditor(), field === picker.window?.firstResponder else {
        throw InspectionFailure("changing theme displaced the search cursor")
    }
    guard let row = picker.results.cells.first(where: { !$0.rootView.focused && !$0.rootView.entry.reset }),
          let image = ImageRenderer(content: row.rootView.frame(width: 500, height: 33)
            .background(Color(nsColor: p.stock))).cgImage else {
        throw InspectionFailure("missing native model label")
    }
    let pixels = NSBitmapImageRep(cgImage: image)
    var edge = 0
    for x in 36...55 {
        for y in 9...23 {
            guard let pixel = pixels.colorAt(x: x, y: y) else { continue }
            let d = pixel.rgba - p.stock.rgba
            if (d * d).sum() > 0.05 { edge += 1 }
        }
    }
    try check(edge > 20, "picker title disappears against the background (\(edge) marks)")
    try check(picker.search.shadow == nil && picker.search.textColor == p.ink, "search lost contrast")
    try check((field as? NSTextView)?.insertionPointColor == p.ink && contrast(p.ink, p.fill(.menu)) >= 4.5,
              "search caret must follow the current text colour and remain visible")
}

@MainActor
func inspectPrivatePicker(_ client: ChatWindow, reopen: Bool) async throws -> [String] {
    let body = client.body, session = client.session, editor = body.editor
    let menu = body.completions.modelsMenu
    try await session.focus(true)
    try await session.select("a")
    try await wait { session.canSend && editor.modelReady && editor.input.isEditable }
    try check(session.service?.workspace != nil && !client.window.isVisible, "wrong private scope")
    guard let connection = session.connection else { throw InspectionFailure("connection disappeared") }
    let page = try await connection.settings(query: "tools.approvalMode")
    guard case .option("yolo") = page.items.first(where: { $0.id == "tools.approvalMode" })?.effective else {
        throw InspectionFailure("loopback default did not report the SDK's automatic approval mode")
    }
    try await wait { editor.permission.title == "免确认" }
    try check(editor.bar.rootView.permission.title == "免确认" && editor.input.accessibilityLabel() == "想让年糕做点什么？",
              "composer did not render the effective SDK permissions")
    editor.bar.rootView.choose?()
    guard let panel = body.quickPicker, let option = panel.highlighted?.option else {
        throw InspectionFailure("quick picker only received a display name")
    }
    try check(option.id != session.service?.model && option.title == session.service?.model &&
              menu.options == [option] && panel.focus == option.id, "offered an ungranted model or display alias")
    try check(editor.bar.rootView.badge.provider == option.provider &&
              ProviderMark(id: option.provider, size: 18, look: body.look).image?.isValid == true,
              "composer provider mark is not the actual SDK-selected asset")
    try await wait { panel.page != nil || !menu.loadingDirectory }
    try check(panel.page?.items.map(\.id) == [option.id] && panel.page?.items.first?.selector == option.selector &&
              option.selector != nil, "missing private browser")
    guard let low = option.levels.first(where: { $0 == "low" }), panel.ribbon.value != nil else {
        throw InspectionFailure("no supported effort ladder")
    }
    if reopen {
        try check(menu.selected?.effort == low && panel.ribbon.value == low, "effort lost when reopening private chat")
        try check(body.handle(key(53, "")) && body.quickPicker == nil, "failed to dismiss picker")
    } else {
        for _ in option.levels where panel.ribbon.value != low {
            try check(body.handle(key(123, "")), "cannot set private effort")
        }
        try check(session.active == nil, "browsing started a turn")
        try check(panel.ribbon.value == low && body.handle(key(36, "")), "picker could not confirm SDK effort")
        try await wait { body.quickPicker == nil && editor.modelReady && menu.selected?.effort == low }
        try enter(client, "核对个人会话中的模型与档位")
        try await wait { session.canSend && session.active?.state == .completed }
    }
    guard let run = session.active else { throw InspectionFailure("missing private turn") }
    try check(run.model == option.id && run.effort == low,
              "private choice not used for the actual turn")
    return [run.id, option.id, low]
}
