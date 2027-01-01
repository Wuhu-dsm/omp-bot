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
    ComposerPopover.show(for: view.editor, in: view)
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
        let group = doc.blocks.first { $0.kind == .toolGroup }?.control as? Action
        guard let group else { throw InspectionFailure("adjacent tools need one group") }
        try check(group.title.contains("2 步"), "missing group step count")
        if round == 1 {
            try check(doc.blocks.allSatisfy { $0.kind != .tool }, "finished group is still expanded")
            try check(group.accessibilityPerformPress(), "collapsed group inaccessible")
            pane.layoutSubtreeIfNeeded()
        }
        let rows = doc.blocks.filter { $0.kind == .tool }
        let buttons = rows.compactMap { $0.control as? Action }
        try check(rows.count == 2 && buttons.count == 2, "tool rows not paired")
        try check(rows[1].frame.minY >= rows[0].frame.maxY + 2 &&
                  buttons.allSatisfy { $0.frame.height == 30 && $0.image != nil &&
                      !$0.title.isEmpty && !$0.isHiddenOrHasHiddenAncestor && !$0.isEnabled },
                  "missing or overlapping native tool controls \(rows.map(\.frame))")
        try check(session.tools.map(\.toolCallId) == ["call-a", "call-b"], "wrong ordering")
        try check(session.tools.map(\.state) == [round == 0 ? .progress : .completed, .blocked], "stale progress")
        try check(session.active?.state == .running, "tool result ended task")
        let titles = buttons.map(\.title)
        try check(!doc.string.contains("call-a") && !doc.string.contains("call-b") && !view.reading.drawer.presented,
                  "live tools without a result exposed placeholder output")
        if round == 1 {
            let header = doc.blocks.first { $0.kind == .toolGroup }?.control as? Action
            try check(header?.accessibilityPerformPress() == true, "missing group toggle")
            pane.layoutSubtreeIfNeeded()
            try check(doc.blocks.allSatisfy { $0.kind != .tool }, "user could not fold the group")
            pane.reveal(rows[1].id)
            pane.layoutSubtreeIfNeeded()
            try check(doc.blocks.filter { $0.kind == .tool }.map(\.id) == rows.map(\.id),
                      "locating a tool from the activity panel changed the call order")
        }
        snapshots.append(titles)
        if round == 1, let operation = rows[0].prompt?.operation {
            try inspectToolRevealAcrossSlices(pane, operation: operation)
        }
        session.disconnect()
        try check(session.tools.isEmpty, "stale rows survived disconnect")
    }
    return snapshots
}

@MainActor
func inspectToolPresentation(_ view: Workspace) async throws -> [String] {
    var state = try ShellChecks.state()
    state.selected = "compact-tool-history"
    state.rights = .edit
    view.update(state)
    let pane = view.transcript
    let output = String(repeating: "M335 282 L378.5 326.0\n", count: 100) + "LONG_COMMAND_TAIL"
    let recorded = try JSONDecoder().decode(Entry.self, from: Data(
        #"{"conversation":"compact-tool-history","version":"v","id":"shell","role":"bashExecution","text":"printf","canSelect":false,"category":"ShellExec","execution":{"exitCode":1,"cancelled":false}}"#.utf8))
    let prose = "真实助手正文 " + String(repeating: "这段说明保留正常气泡。", count: 8)
    pane.render([
        TranscriptLine(id: "prose", role: "assistant", text: prose, thinking: nil),
        TranscriptLine(id: recorded.id, role: recorded.role, text: output, thinking: nil,
                       operation: ToolRow(history: recorded), category: .shellExec),
        TranscriptLine(id: "later", role: "assistant", text: "后续回复保持时间顺序。", thinking: nil),
    ], conversation: state.selected, streamingID: nil)
    pane.layoutSubtreeIfNeeded()
    guard let scroll = pane.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = scroll.documentView as? TranscriptDocument,
          let proseBlock = doc.blocks.first(where: { $0.id == "prose" && $0.kind == .body }),
          let row = doc.blocks.first(where: { $0.id == recorded.id && $0.kind == .tool }),
          let control = row.control as? Action else { throw InspectionFailure("recorded command missing") }
    try check(!proseBlock.replyRects.isEmpty && proseBlock.replyRects.allSatisfy { $0.width <= 495 } &&
              control.title.contains("失败") && control.isEnabled && control.frame.height == 30 &&
              !doc.string.contains("LONG_COMMAND_TAIL"), "shell result displaced the prose")
    control.performClick(nil)
    try await ShellChecks.frame(view, "actual command output did not open") {
        view.reading.drawer.presented && view.reading.drawer.resultPaper.text.string.contains("LONG_COMMAND_TAIL")
    }
    try check(view.reading.drawer.resultPaper.text.string == output && !doc.string.contains("LONG_COMMAND_TAIL"),
              "command result lost its bytes or leaked back into the timeline")
    view.reading.close()
    return [control.title]
}

@MainActor
func inspectLongToolHistory(_ view: Workspace, root: URL) async throws -> [String] {
    let session = DesktopSession()
    let conversation = Conversation()
    try await session.connect(root: root)
    defer { session.disconnect() }
    try await session.select("a")
    try await wait { session.historyReady }
    var state = try ShellChecks.state()
    state.selected = session.selection
    state.rights = .edit
    view.update(state)
    let pane = view.transcript
    conversation.render(session, in: pane)
    try await conversation.earlier(session, all: true)
    conversation.render(session, in: pane)
    pane.layoutSubtreeIfNeeded()
    guard let scroll = pane.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = scroll.documentView as? TranscriptDocument else { throw InspectionFailure("no transcript") }
    let first = "先读一眼这份记录。"
    guard let prose = pane.lines.first(where: { $0.role == "assistant" && $0.text.contains(first) }) else {
        throw InspectionFailure("SDK mixed assistant record was not displayed")
    }
    pane.reveal(prose.id)
    try check(prose.category == .markdownText &&
              doc.blocks.contains { $0.id == prose.id && !$0.replyRects.isEmpty },
              "a tool classification took the bubble away from the actual assistant prose")
    let markers = ["READ_PATH_1", "EVAL_PATH_1"]
    let ends = ["FINAL_DESKTOP_TOOL_OUTPUT_42", "FINAL_DESKTOP_EVAL_OUTPUT_42"]
    let records = try zip(markers, ends).map { start, end in
        guard let row = pane.lines.first(where: {
            $0.operation != nil && $0.text.contains(start) && $0.text.contains(end)
        }) else { throw InspectionFailure("missing complete recorded tool output " + end) }
        return row
    }
    for (entry, tail) in zip(records, ends) {
        pane.reveal(entry.id)
        guard let action = doc.blocks.first(where: { $0.id == entry.id && $0.kind == .tool })?.control as? Action else {
            throw InspectionFailure("result not reachable from the chronological group")
        }
        try check(!doc.string.contains(tail) && action.isEnabled, "large output escaped the collapsed group")
        action.performClick(nil)
        try await ShellChecks.frame(view, "long result did not reach the reader") {
            view.reading.drawer.presented && view.reading.drawer.resultPaper.text.string.contains(tail)
        }
        let reader = view.reading.drawer.resultPaper.text
        let range = (reader.string as NSString).range(of: tail)
        try check(reader.string == entry.text && reader.isSelectable && range.location != NSNotFound &&
                  !doc.string.contains(tail), "reader did not preserve the result or chat still displayed it")
        reader.setSelectedRange(range)
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        try check(reader.writeSelection(to: board, type: .string) && board.string(forType: .string) == tail,
                  "tool text was not copyable")
        view.reading.close()
    }
    return records.map(\.id)
}

@MainActor
private func inspectToolRevealAcrossSlices(_ pane: TranscriptView, operation: ToolRow) throws {
    let history = (0..<512).map { index in
        TranscriptLine(id: "tool-entry-\(index)", role: "toolResult", text: "", thinking: nil, operation: operation)
    }
    pane.render(history, conversation: "tool-history", streamingID: nil)
    pane.layoutSubtreeIfNeeded()
    let target = history[256].id
    pane.reveal(target)
    guard let scroll = pane.subviews.compactMap({ $0 as? NSScrollView }).first,
          let document = scroll.documentView as? TranscriptDocument else { throw InspectionFailure("no transcript") }
    try check(document.blocks.first(where: { $0.kind == .tool })?.id != history.first?.id,
              "the regression must begin inside a group longer than the viewport slice")
    guard let row = document.blocks.first(where: { $0.id == target && $0.kind == .tool }) else {
        throw InspectionFailure("selected tool is hidden inside a folded slice group")
    }
    try check(abs(row.frame.minY - scroll.contentView.bounds.minY) <= 1 &&
              pane.readingID == target, "tool location lost its entry anchor")
}
