import AppKit
import OmpClient

@MainActor
func capabilityJourney(_ client: ChatWindow, root: URL) async throws -> Any {
    let data = try Data(contentsOf: root.appendingPathComponent("input.json"))
    let names = try JSONDecoder().decode([String].self, from: data)
    let test = InputJourney(client: client, root: root, values: names)
    let session = client.session, editor = test.editor, panel = test.body.completions, input = editor.input
    try check(!client.window.isVisible && session.connected && !names.isEmpty, "missing offscreen project")
    try await session.focus(true)
    try await session.select("a")
    try await wait { session.canSend && session.active?.state == .completed && editor.modelReady }
    guard let run = session.active else { throw InspectionFailure("no active owner") }
    var seen = [String]()
    for (step, command) in names.enumerated() {
        let value = "/" + command
        try test.write(value)
        do { try await wait { panel.rows.contains { $0.value == value } } }
        catch {
            throw InspectionFailure("menu \(value) hidden=\(panel.isHidden) model=\(editor.modelReady) rows=\(panel.rows.count)")
        }
        guard let index = panel.rows.firstIndex(where: { $0.value == value }) else {
            throw InspectionFailure("missing disabled command")
        }
        let row = panel.rows[index]
        try check(!panel.isHidden && row.disabled && row.status == "桌面未开放",
                  "unexpected command state \(value) \(row.status)")
        let range = input.selectedRange()
        let menu = panel.list.rootView
        menu.action(index, false)
        menu.action(index, true)
        try check(panel.handle(key(48, "\t")), "tab escaped disabled command")
        test.submit()
        try check(input.string == value && input.selectedRange() == range && client.window.firstResponder === input,
                  "disabled command altered draft or focus \(value)")
        try check(session.active?.id == run.id && session.selection == "a" && session.approval == nil,
                  "disabled command started work")
        if step == 0 {
            try check(panel.handle(key(53, "")) && panel.isHidden, "escape did not dismiss menu")
            test.submit()
            try await wait { !panel.isHidden || session.active?.id != run.id || input.string != value }
            try check(input.string == value && session.active?.id == run.id && client.window.firstResponder === input,
                      "dismissed command escaped selection")
            try await session.select(nil)
            try await wait { session.canSend && session.selection == nil && input.string.isEmpty }
            let draft = "未提交的草稿 " + UUID().uuidString
            try test.write(draft)
            menu.action(index, true)
            try check(input.string == draft && session.active == nil && client.window.firstResponder === input,
                      "old callback moved to new conversation")
            try await session.select("a")
            try await wait { session.canSend && session.active?.id == run.id && input.string == value }
        }
        seen.append(row.value)
        editor.replace("")
    }
    if names.contains("live") {
        try test.write("@ssh:sample")
        try await wait { panel.scope == "ssh" && !panel.isHidden }
        test.submit()
        try check(panel.rows.isEmpty && input.string == "@ssh:sample" && session.active?.id == run.id,
                  "unsupported SSH target submitted")
        editor.replace("")
        try test.write("设备未启用")
        for event in [key(5, "g", .control), key(5, "g", .option), key(37, "l", .control),
                      key(49, " "), key(49, " ", repeated: true)] {
            try check(!test.body.handle(event) && input.string == "设备未启用" &&
                      client.window.firstResponder === input, "desktop handled a terminal-only device key")
        }
        input.keyDown(with: key(49, " "))
        try check(input.string == "设备未启用 ", "ordinary space was intercepted")
    }
    try check(test.body.outbox.items.isEmpty && !editor.interruptible && session.approval == nil &&
              !client.window.isVisible && session.active?.id == run.id, "unreleased request")
    return ["id": run.id, "owner": session.selection ?? "", "seen": seen] as [String: Any]
}

@MainActor
func capabilityRevocation(_ client: ChatWindow, current: Bool) async throws -> [String] {
    let session = client.session, body = client.body
    try check(!client.window.isVisible && session.connected, "expected an offscreen project")
    try await session.focus(true)
    let origin = current ? "b" : "a"
    try await session.select(origin)
    try await wait { session.canSend && body.editor.bar.rootView.revoke != nil }
    guard let revoke = body.editor.bar.rootView.revoke else { throw InspectionFailure("missing revoke action") }
    if !current {
        try await session.select("b")
        try await wait { session.canSend && session.selection == "b" && body.editor.bar.rootView.revoke != nil }
    }
    revoke()
    if current {
        try await wait { !body.error.isHidden && body.error.text.stringValue.contains("已撤销本会话") }
    } else {
        await Task.yield()
        try await session.refreshService()
        try await session.refreshService()
    }
    return [origin, session.selection ?? ""]
}
