import AppKit
import OmpClient

@MainActor
private func guardedCard(_ view: Workspace, _ request: Card) throws -> WorkspaceState {
    var state = try ShellChecks.state()
    state.selected = "a"
    state.rights = .edit
    state.approval = request
    state.canApprove = false
    view.update(state)
    view.layoutSubtreeIfNeeded()
    try check(!view.card.isHidden && !view.card.covered, "approval card unavailable")
    return state
}

@MainActor
func inspectToolGuard(_ view: Workspace) throws -> [String] {
    let first = Card.approve(token: "A", description: "写入 twins.txt")
    let next = Card.approve(token: "B", description: "写入 twins.txt")
    let card = view.card, input = view.editor.input
    guard let window = view.window else { throw InspectionFailure("missing approval window") }
    let accept = key(36, "\r", .control)
    var actions = [Choice](), visible = [String?]()
    card.onChoice = { actions.append($0) }
    card.visible = { visible.append($0) }
    ShellChecks.resize(view, 640, 520)
    var state = try guardedCard(view, first)
    input.insertText("保留的草稿", replacementRange: input.selectedRange())
    let stale = card.buttons[0]
    state.canApprove = true
    view.update(state)
    try check(stale.isEnabled, "first card never enabled")
    view.editor.examples.perform?()
    view.update(state)
    view.aside.open()
    view.layoutSubtreeIfNeeded()
    try check(view.composerPopup != nil && window.firstResponder === view.composerPopup &&
              card.covered && !stale.isEnabled && visible.last == .some(nil),
              "state refresh or side chat dismissed the popup over a pending approval")
    try check(view.handle(key(53, "")), "close approval popup")
    view.layoutSubtreeIfNeeded()
    try check(!card.covered && !stale.isEnabled && actions.isEmpty, "guard missing on popup dismissal")
    state.canApprove = false
    view.update(state)
    state.canApprove = true
    view.update(state)
    view.toggleSidebar()
    view.layoutSubtreeIfNeeded()
    stale.performClick(nil)
    _ = window.performKeyEquivalent(with: accept)
    _ = view.handle(key(36, "", .control))
    try check(actions.isEmpty && card.covered && visible.last == .some(nil), "covered approval escaped")
    _ = view.handle(key(53, ""))
    view.layoutSubtreeIfNeeded()
    try check(!stale.isEnabled && actions.isEmpty, "uncovered without a fresh guard")
    state.approval = nil
    state.rights = .observe
    view.update(state)
    stale.performClick(nil)
    _ = window.performKeyEquivalent(with: accept)
    try check(actions.isEmpty && card.state?.token == nil, "read-only window answered")
    let start = ContinuousClock.now
    state = try guardedCard(view, next)
    stale.performClick(nil)
    try check(window.makeFirstResponder(input), "missing editor focus for the approval shortcut")
    for ms in [499, 500] {
        state.canApprove = Approval.guardElapsed(visibleSince: start, now: start.advanced(by: .milliseconds(ms)))
        view.update(state)
        try check(card.buttons[0].isEnabled == (ms >= 500), "wrong guard boundary")
        try check(view.handle(key(36, "\r")), "return reached editor")
        _ = window.performKeyEquivalent(with: key(36, "\r", .control, repeated: true))
        _ = window.performKeyEquivalent(with: key(36, "\r", [.control, .shift]))
        try check(actions.isEmpty && input.string == "保留的草稿", "unexpected answer or draft loss")
        if ms == 500 {
            input.setMarkedText("pinyin", selectedRange: NSRange(location: 6, length: 0),
                                replacementRange: NSRange(location: NSNotFound, length: 0))
            try check(input.hasMarkedText(), "missing input composition")
            _ = window.performKeyEquivalent(with: accept)
            try check(actions.isEmpty, "input composition answered a request")
            input.endComposition()
        }
        try check(window.performKeyEquivalent(with: accept), "approval shortcut escaped to AppKit")
        if ms < 500 { try check(actions.isEmpty, "early answer") }
    }
    _ = window.performKeyEquivalent(with: accept)
    try check(actions == [.respond(.once, "B")] && input.string == "保留的草稿",
              "stale token, repeated approval or lost draft")
    _ = try guardedCard(view, .approve(token: "C", description: "写入 twins.txt"))
    _ = view.handle(key(53, ""))
    try check(actions == [.respond(.once, "B"), .respond(.deny, "C")], "Escape answered the wrong request")
    return [input.string, "B", "C"]
}

@MainActor
func inspectToolScope(_ view: Workspace) throws -> [String] {
    var choices = [Choice]()
    let card = view.card
    card.onChoice = { choices.append($0) }
    _ = try guardedCard(view, .approve(token: "file", description: "写入 twins.txt"))
    try check(card.buttons.count == 2 && !card.key(key(31, "o", .control)), "offered unsupported grant")
    let request = Card.approve(token: "scope", description: "bash\n/bin/pwd", session: true)
    var state = try guardedCard(view, request)
    guard let more = card.buttons.first(where: { $0.title == "更多范围" }),
          let scope = card.buttons.first(where: { $0.title.contains("本会话") })
    else { throw InspectionFailure("session control missing") }
    try check(scope.isHidden && !scope.isEnabled, "scope visible on entry")
    more.performClick(nil)
    scope.performClick(nil)
    try check(choices.isEmpty && !scope.isHidden && !scope.isEnabled, "scope bypassed guard")
    state.canApprove = true
    view.update(state)
    ShellChecks.resize(view, 640, 480)
    try check(scope.isEnabled && !scope.isHidden && !scope.frame.intersects(card.buttons[0].frame),
              "scope overlaps response controls")
    more.performClick(nil)
    scope.performClick(nil)
    try check(choices.isEmpty && scope.isHidden && !scope.isEnabled, "collapsed session scope still active")
    try check(view.handle(key(31, "o", .control)), "Ctrl+O did not reopen")
    scope.performClick(nil)
    card.buttons[0].performClick(nil)
    try check(choices == [.respond(.session, "scope")], "session grant repeated")
    _ = try guardedCard(view, .approve(token: "new", description: "bash\n/bin/pwd", session: true))
    scope.performClick(nil)
    try check(card.buttons.last?.isHidden == true && choices.count == 1, "old gesture affected new request")
    return [more.title, scope.title]
}

@MainActor
func inspectToolProgress(_ view: Workspace, root: URL) async throws -> [[String]] {
    let session = DesktopSession()
    let transcript = Conversation()
    let pane = view.transcript
    var state = try ShellChecks.state()
    state.selected = "a"
    state.rights = .edit
    view.update(state)
    var snapshots = [[String]]()
    defer { session.disconnect() }
    for round in 0...1 {
        try await session.connect(root: root)
        try await session.select("a")
        try await wait { session.tools.count == 2 }
        try await session.refreshService()
        transcript.render(session, in: pane)
        pane.layoutSubtreeIfNeeded()
        guard let scroll = pane.subviews.compactMap({ $0 as? NSScrollView }).first,
              let doc = scroll.documentView as? TranscriptDocument else { throw InspectionFailure("no transcript") }
        let rows = doc.blocks.filter { $0.kind == .tool }
        let buttons = rows.compactMap { $0.control as? Action }
        try check(rows.count == 2 && buttons.count == 2, "tool rows not paired")
        try check(rows[1].frame.minY >= rows[0].frame.maxY + 2 &&
                  buttons.allSatisfy { $0.frame.height == 32 && $0.image != nil &&
                      !$0.title.isEmpty && !$0.isHiddenOrHasHiddenAncestor && $0.isEnabled },
                  "missing or overlapping native tool controls \(rows.map(\.frame))")
        try check(session.tools.map(\.toolCallId) == ["call-a", "call-b"], "wrong ordering")
        try check(session.tools.map(\.state) == [round == 0 ? .progress : .completed, .blocked], "stale progress")
        try check(session.active?.state == .running, "tool result ended task")
        let titles = buttons.map(\.title)
        buttons[0].performClick(nil)
        pane.layoutSubtreeIfNeeded()
        try check(doc.string.contains("call-a") && !doc.string.contains("call-b"), "wrong control expanded")
        (doc.blocks.first(where: { $0.kind == .tool })?.control as? Action)?.performClick(nil)
        pane.layoutSubtreeIfNeeded()
        try check(!doc.string.contains("call-a"), "detail did not collapse")
        snapshots.append(titles)
        session.disconnect()
        try check(session.tools.isEmpty, "stale rows survived disconnect")
    }
    return snapshots
}
