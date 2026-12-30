import AppKit
import SwiftUI
import OmpClient

private struct SessionInput: Decodable {
    let conversation: String
    let command: String
    let target, prompt: String?
    let summarize, interrupt: Bool?
}

@MainActor
func sessionControl(_ root: URL, _ assets: URL) async throws -> Any {
    let step = try JSONDecoder().decode(SessionInput.self, from: Data(contentsOf: root.appendingPathComponent("action.json")))
    let driver = try await ProjectDriver(root: root, assets: assets)
    defer { driver.client.window.close() }
    let session = driver.session, body = driver.body
    if session.selection != step.conversation { try await session.select(step.conversation) }
    try await wait { session.canSend && driver.editor.modelReady && session.historyReady }
    let before = session.snapshot, prior = session.active?.id
    guard session.connection?.supportsSessionActions == true, let version = before.version else {
        throw InspectionFailure("session operations not negotiated")
    }
    if step.target != nil && step.summarize == true {
        // The main actor opens the preset as soon as the branch read yields to IPC.
        let opening = Task { @MainActor in
            guard body.shortcuts == nil, body.showSettings?(.presets) == true,
                  let preset = body.settingsPanel, preset.route == .presets else {
                throw InspectionFailure("preset unavailable during branch read")
            }
            return preset
        }
        try await driver.client.openBranches(step.conversation, version: version, currentOnly: false)
        let preset = try await opening.value
        try check(body.settingsPanel === preset && body.shortcuts == nil && body.backdrop.coveredByPanel,
                  "late branch list overlaid the active preset")
        try check(session.selection == step.conversation && session.snapshot == before && session.active?.id == prior,
                  "branch preview changed the session")
        preset.close()
        try check(!body.backdrop.coveredByPanel && driver.client.window.firstResponder === driver.input,
                  "preset did not restore the editor after branch preview")
    }
    let operation = String(step.command.prefix { !$0.isWhitespace })
    var entered = ""
    func enter() async throws {
        driver.client.window.makeFirstResponder(driver.input)
        try check(driver.input.string.isEmpty && driver.input.isEditable, "command editor unavailable")
        driver.type(step.command)
        entered = driver.input.string
        try await wait { body.completions.rows.contains { $0.value == operation } }
        guard let index = body.completions.rows.firstIndex(where: { $0.value == operation }),
              !body.completions.rows[index].disabled else { throw InspectionFailure("disabled \(operation)") }
        for _ in 0..<index { try driver.tap(125) }
        try driver.tap(36)
        try check(driver.input.string.isEmpty && body.completions.isHidden, "workflow leaked into model prompt")
    }
    try await enter()
    var typed = ""
    if operation == "/new" {
        try await wait { session.selection == nil && body.state.welcome && driver.editor.modelReady }
        guard let next = step.prompt else { throw InspectionFailure("new session missing prompt") }
        try check(session.snapshot.items.isEmpty && driver.input.string.isEmpty, "new session retained context")
        try driver.submit(next)
        typed = next
    } else if let target = step.target {
        try await wait { body.shortcuts?.page == .branches || !body.error.isHidden }
        guard let panel = body.shortcuts else { throw InspectionFailure("branch list unavailable") }
        if step.summarize == true {
            guard let current = before.items.last?.id else { throw InspectionFailure("missing branch leaf") }
            try driver.tap(125)
            try await checkBranchSelection(panel, current: current, focus: target)
            try check(session.snapshot == before, "branch cursor moved the active leaf")
        }
        panel.search.stringValue = target
        panel.controlTextDidChange(Notification(name: .init("changed")))
        try driver.tap(36)
        guard let sheet = body.sessionSheet else { throw InspectionFailure("branch switch not confirmed") }
        body.status.usageButton.performClick(nil)
        body.editor.bar.rootView.choose?()
        try check(body.sessionSheet === sheet && body.status.overlay == nil && body.quickPicker == nil,
                  "branch confirmation obscured by stale workspace action")
        body.layoutSubtreeIfNeeded()
        try checkPanelCoverage(body, [sheet.panel])
        if step.summarize == true {
            guard let summary = sheet.summary else { throw InspectionFailure("summary action missing") }
            summary.performClick(nil)
        } else { sheet.confirm.performClick(nil) }
    } else if ["/clear", "/fresh", "/shake"].contains(operation) {
        guard let sheet = body.sessionSheet else { throw InspectionFailure("no command confirmation") }
        try driver.tap(53)
        sheet.confirm.performClick(nil)
        try check(body.sessionSheet == nil && session.snapshot == before && session.active?.id == prior && session.canSend,
                  "stale confirmation executed")
        try await enter()
        guard let accepted = body.sessionSheet else { throw InspectionFailure("confirmation lost on retry") }
        accepted.confirm.performClick(nil)
    }
    try await wait { (session.active != nil && session.active?.id != prior) || !body.error.isHidden }
    var queued: String?
    let pending = session.active?.id
    if step.interrupt == true {
        // A model request can reach the HTTP listener before the window receives run.changed.
        try await wait {
            FileManager.default.fileExists(atPath: root.appendingPathComponent("in-progress").path) &&
                session.active?.id == pending && driver.editor.interruptible && session.active?.state == .running
        }
        try check(session.active?.id != prior && session.active?.state == .running && driver.editor.interruptible,
                  "no interruptible operation")
        if let prompt = step.prompt {
            try check(driver.input.string.isEmpty && driver.input.isEditable, "pending editor unavailable")
            driver.type(prompt)
            typed = driver.input.string
            driver.input.keyDown(with: key(36, "\r"))
            let box = body.outbox
            try await wait { box.items.count == 1 && !box.busy && driver.input.string.isEmpty }
            guard let first = box.items.first, first.mode == .followUp, first.text == prompt,
                  session.active?.id == pending else { throw InspectionFailure("wrong queued input or turn") }
            queued = first.id
        }
        try driver.tap(53)
        if let queued {
            try await wait { session.active?.id == queued && session.active?.state == .completed &&
                body.outbox.items.isEmpty && session.canSend &&
                body.transcript.lines.last?.id == session.snapshot.items.last?.id }
        }
    }
    try await wait { (session.active?.state.inFlight == false && !session.loading) || !body.error.isHidden }
    guard let pending, let run = try await session.connection?.run(pending),
          run.id != prior, run.state == (step.interrupt == true ? .cancelled : .completed),
          session.historyReady && session.canSend else {
        throw InspectionFailure("workflow \(operation) \(session.active?.state.rawValue ?? "none") " +
                                "\(session.active?.reason ?? "unknown") " + body.error.text.stringValue)
    }
    if operation == "/clear" {
        try check(session.snapshot.items.isEmpty && driver.client.transcript.lines.isEmpty,
                  "clear left earlier entries on screen")
    } else if operation == "/fresh" || operation == "/reload" {
        try check(session.snapshot.items.map(\.id) == before.items.map(\.id), "connection action removed local history")
    }
    if step.target == nil && operation != "/new" && ![.cancelled].contains(run.state) {
        try check(!body.connectionLine.isHidden && run.maintenanceStatus == body.connectionLine.title.stringValue,
                  "completion not displayed for \(operation) \(run.reason ?? "")")
    }
    return ["pid": ProcessInfo.processInfo.processIdentifier, "command": entered, "typed": typed,
            "visible": driver.client.window.isVisible, "run": run.id, "queued": queued ?? "", "conversation": run.conversation,
            "state": run.state.rawValue, "code": run.reason ?? "", "version": session.snapshot.version ?? "",
            "reply": body.transcript.lines.last?.text ?? ""] as [String: Any]
}

@MainActor
private func checkBranchSelection(_ panel: ShortcutPanel, current: String, focus: String) async throws {
    guard let rows = panel.subviews.flatMap({ $0.subviews }).compactMap({ $0 as? NSHostingView<ShortcutRows> }).first
    else { throw InspectionFailure("missing branch list") }
    // The hidden window has no system AX client. Inspect the actual rows with local accessibility enabled.
    let host = NSHostingView(rootView: rows.rootView.environment(\.accessibilityEnabled, true))
    host.frame = rows.frame
    rows.superview?.addSubview(host)
    defer { host.removeFromSuperview() }
    func node(_ id: String) -> AnyObject? {
        panelControl(in: host) {
            $0.accessibilityRole?() == .button && $0.accessibilityLabel?()?.hasPrefix(String(id.prefix(8))) == true
        }
    }
    try await wait {
        host.layoutSubtreeIfNeeded()
        return node(current) != nil && node(focus) != nil
    }
    try check(node(current)?.isAccessibilitySelected?() == false && node(focus)?.isAccessibilitySelected?() == true,
              "branch selection must follow the keyboard cursor alone")
    let value: String? = node(current)?.accessibilityValue?()
    try check(value == "当前节点", "missing current branch marker")
}
