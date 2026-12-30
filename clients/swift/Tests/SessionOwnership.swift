import AppKit
import OmpClient

@MainActor
func inspectSessionOwner(_ body: Workspace) throws -> Any {
    var state = try ShellChecks.state()
    state.focused = true
    state.selected = "A"
    state.canSend = false
    state.rights = .observe
    var actions = [String]()
    body.onChoice = { action in
        if action == .takeover, let name = body.state.selected { actions.append(name) }
    }
    let card = body.card
    body.update(state)
    body.editor.replace("本窗口草稿")
    func choose() throws -> Action {
        body.update(state)
        body.layoutSubtreeIfNeeded()
        guard card.state == .observer(false), let request = card.buttons.first else {
            throw InspectionFailure("missing read-only banner")
        }
        try check(!body.editor.input.isEditable && !body.editor.send.isEnabled, "writable observer")
        request.performClick(nil)
        body.layoutSubtreeIfNeeded()
        guard card.state == .observer(true), let confirm = card.buttons.first,
              let panel = confirm.superview, let host = card.superview else {
            throw InspectionFailure("missing takeover sheet")
        }
        let frame = panel.convert(panel.bounds, to: host)
        try check(abs(frame.midX - host.bounds.midX) < 1 && abs(frame.midY - host.bounds.midY) < 1 &&
                  panel.bounds.height >= 120 && host.subviews.last === card, "confirmation is not centered")
        return confirm
    }
    let cancelled = try choose()
    try check(body.handle(key(53, "")), "Escape ignored in takeover sheet")
    cancelled.perform?()
    try check(actions.isEmpty && card.state == .observer(false), "dismissed takeover remained active")
    for index in 0..<7 {
        let expired = try choose()
        var changed = state
        switch index {
        case 0: changed.selected = "B"
        case 1: changed.rights = .locked
        case 2: changed.connected = false
        case 3: changed.waitingForReceipt = true
        case 4:
            let data = try JSONSerialization.data(withJSONObject: ["id": "r", "conversation": "A", "state": "uncertain", "seq": 1])
            changed.active = try JSONDecoder().decode(Run.self, from: data)
        case 5: changed.focused = false
        default: changed.loading = true
        }
        body.update(changed)
        expired.perform?()
        try check(card.state != .observer(true) && actions.isEmpty, "obsolete owner accepted \(index)")
        if index == 3 || index == 4 { try check(card.buttons.isEmpty, "takeover while reconciling receipt") }
        body.update(state)
        expired.perform?()
        try check(actions.isEmpty, "old action resurrected after returning")
    }
    let accepted = try choose()
    accepted.performClick(nil)
    accepted.perform?()
    try check(actions == ["A"] && !body.editor.input.isEditable, "duplicate or optimistic local takeover")
    return actions
}

@MainActor
func runSessionOwner(_ action: String, _ root: URL, _ assets: URL) async throws -> Any {
    func openWindow() async throws -> ChatWindow {
        let defaults = DesktopDefaults(root: root)
        let appearance = try DesktopAppearance(directory: assets, defaults: defaults)
        let client = ChatWindow(look: appearance, root: root, defaults: defaults,
                                workspace: root.appendingPathComponent("workspace"), branch: "main", prepare: {})
        try await client.open()
        try check(!client.window.isVisible, "unexpected visible window")
        if client.session.selection != "a" { client.body.sidebar.onSelect?("a") }
        try await wait { client.session.selection == "a" && client.session.historyReady }
        try await client.session.focus(true)
        client.body.card.visible = nil
        return client
    }

    func rejected(_ client: ChatWindow) async throws {
        guard let connection = client.session.connection else { throw InspectionFailure("disconnected window") }
        do {
            _ = try await connection.submit("V5_LATE", conversation: "a", request: UUID().uuidString)
            throw InspectionFailure("unauthorized send")
        } catch ClientError.service("read_only") {}
    }

    let first = try await openWindow()
    defer { if first.session.connected { first.window.close() } }
    let a = first.session, primary = first.body
    let ids = a.snapshot.items.map(\.id)
    if action == "session-locked" {
        try check(a.access == .locked && primary.card.state == .locked &&
                  !a.canSend && !primary.editor.input.isEditable && !primary.editor.send.isEnabled,
                  "writer did not prevent editing")
        try await rejected(first)
        var reloading = false
        let refresh = a.onChange
        a.onChange = { [weak a] in
            if a?.loading == true { reloading = true }
            refresh?()
        }
        primary.card.buttons.first?.performClick(nil)
        try await wait { reloading && a.historyReady }
        a.onChange = refresh
        try check(a.access == .locked && a.snapshot.items.map(\.id) == ids, "refresh stole external journal")
        do {
            try await a.takeover()
            throw InspectionFailure("takeover ignored external writer")
        } catch ClientError.readOnly {}
        return ids
    }
    try check(a.access == .edit && a.canSend, "missing initial writing authority")
    if action == "session-resume" {
        try enter(first, "V5_RESUMED")
        try await wait { a.canSend && a.snapshot.items.last?.text.contains("FINISH_V5_RESUMED") == true }
        try check(a.snapshot.items.dropLast(2).map(\.id) == ids, "unexpected replay or lost history")
        return a.snapshot.items.map(\.id)
    }
    let second = try await openWindow()
    defer { second.window.close() }
    let b = second.session, mirror = second.body
    let card = mirror.card
    try check(b.access == .observe && !mirror.editor.input.isEditable && !b.canSend &&
              b.snapshot.items.map(\.id) == ids && card.state == .observer(false),
              "missing read-only duplicate")
    try await rejected(second)
    card.buttons.first?.performClick(nil)
    try check(card.state == .observer(true) && card.buttons.count == 2, "missing takeover confirmation")
    card.buttons.last?.performClick(nil)
    try check(a.canSend && !b.canSend && card.state == .observer(false), "cancelled takeover sent")
    // Each draft originates in its own editor, while the SDK uses a separate accepted request.
    primary.editor.replace("主窗口保留稿")
    mirror.editor.replace("另一个窗口的保留稿")
    let write = try await a.submit("V5_WRITE2")
    try await wait { a.approval != nil && b.active?.id == write.id && card.waiting }
    guard let old = a.approval else { throw InspectionFailure("missing first approval") }
    try check(b.approval == nil && card.state == .observer(false) && !b.canApprove,
              "observer acquired approval")
    a.approvalVisible(old.token)
    try await wait { a.canApprove }
    card.buttons.first?.performClick(nil)
    try check(card.state == .observer(true), "takeover skipped confirmation")
    card.buttons.first?.performClick(nil)
    try await wait { b.access == .edit && b.approval != nil && a.access == .observe && a.approval == nil }
    guard let current = b.approval else { throw InspectionFailure("missing transferred approval") }
    try check(current.token != old.token && current.id == old.id && current.expires == old.expires &&
              primary.card.waiting && !a.canApprove && !b.canApprove,
              "takeover reused stale approval or extended deadline")
    try check(!primary.editor.input.isEditable && primary.editor.input.string == "主窗口保留稿" &&
              mirror.editor.input.string == "另一个窗口的保留稿", "draft crossover")
    try await rejected(first)
    b.approvalVisible(current.token)
    do {
        try await b.answer(.once, token: current.token)
        throw InspectionFailure("missing takeover delay")
    } catch ClientError.approvalGuard {}
    try await wait { b.canApprove }
    try await b.answer(.deny, token: current.token)
    do {
        try await a.answer(.once, token: old.token)
        throw InspectionFailure("old token revived")
    } catch ClientError.expired {}
    try await wait { b.canSend && a.active?.state == .completed && a.snapshot.items.last?.id == b.snapshot.items.last?.id }
    let observed = b.snapshot.items.map(\.id)
    try check(observed.starts(with: ids) && observed.count > ids.count &&
              a.snapshot.items.map(\.id) == observed, "observers diverged")
    first.window.close()
    try await wait { !a.connected }
    try check(b.canSend && b.focused && mirror.editor.input.string == "另一个窗口的保留稿",
              "closing observer disturbed editor")
    mirror.editor.replace("")
    try enter(second, "V5_HOLDWINDOW")
    try await wait { b.active?.state == .running && b.streaming.contains("REPLY_V5_HOLDWINDOW") }
    guard let active = b.active else { throw InspectionFailure("missing held request") }
    return ["approval": write.id, "active": active.id, "ids": observed] as [String: Any]
}
