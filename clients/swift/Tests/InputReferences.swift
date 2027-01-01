import AppKit
import OmpClient

@MainActor
func checkReferences(_ body: Workspace) async throws -> Any {
    let result = try await ShellChecks.completionChecks(body, "references")
    let input = body.editor.input, panel = body.completions
    var started = false
    var old: CheckedContinuation<MentionPage, Never>?
    panel.resolve = { token, scope in
        if let scope { return try ShellChecks.page(scope, []) }
        guard token == "@旧" else { return try ShellChecks.page("file", [("新文件", "", "@新文件")]) }
        started = true
        return await withCheckedContinuation { old = $0 }
    }
    func fresh(_ token: String) {
        body.editor.replace("前文  后文")
        input.setSelectedRange(NSRange(location: 3, length: 0))
        input.insertText(token, replacementRange: input.selectedRange())
    }
    fresh("@旧")
    try await wait { started && old != nil }
    fresh("@新")
    try await wait { panel.rows.first?.title == "新文件" }
    old?.resume(returning: try ShellChecks.page("file", [("旧文件", "", "@旧文件")]))
    await Task.yield()
    try check(panel.rows.map(\.title) == ["新文件"] && input.string == "前文 @新 后文", "old references replaced new")
    let stale = panel.list.rootView
    fresh("@")
    var reverse = [String]()
    for _ in ReferenceTabs.keys {
        try check(body.handle(key(48, "", .shift)), "reverse tab")
        reverse.append(panel.scope)
        if panel.scope == "ssh" || panel.scope == "int" {
            try await wait { panel.list.rootView.feedback.contains("没有可用") }
            try check(panel.rows.isEmpty && body.handle(key(36, "\r")) && !panel.isHidden &&
                      input.string == "前文 @ 后文", "unavailable choices sent text")
        }
    }
    stale.action(0, true)
    try check(input.string == "前文 @ 后文" && input.chipRanges().isEmpty, "stale choice changed selection")
    return [Array(result.prefix(ReferenceTabs.keys.count)), reverse]
}

extension InputJourney {
    func referenceBeforeSpace(_ token: String, kind: String, title: String) async throws {
        let panel = body.completions, input = editor.input
        editor.replace(" 后文")
        input.setSelectedRange(NSRange(location: 0, length: 0))
        input.insertText(token, replacementRange: input.selectedRange())
        try check(input.selectedRange().location == token.utf16.count && !panel.isHidden, "caret before space")
        try await wait { !panel.rows.isEmpty }
        try check(panel.scope == kind, "missing explicit scope")
        guard let index = panel.rows.firstIndex(where: { $0.mention?.title == title }),
              let item = panel.rows[index].mention else { throw InspectionFailure("missing scoped " + kind) }
        panel.select(index, execute: true)
        try await wait { panel.isHidden && editor.attachments.items.first?.reference?.kind == kind }
        try check(input.string == item.value + " 后文" && input.chipRanges().first?.length == item.value.utf16.count,
                  "whitespace consumed for " + kind)
        editor.replace("")
    }

    func references() async throws -> Any {
        let panel = body.completions, input = editor.input
        try await wait { session.canSend && editor.modelReady && editor.attachments.workspace != nil }
        for token in ["@ssh:demo", "@int:alpha"] {
            try write(token)
            try await wait { panel.list.rootView.feedback.contains("授权") }
            submit()
            try check(panel.rows.isEmpty && input.string == token && session.active == nil, "unauthorized reference")
            try check(body.handle(key(53, "")), "no escape from unavailable resources")
            editor.replace("")
        }
        try write(values[0])
        submit()
        try await wait { session.active?.state == .completed && session.canSend && editor.modelReady }
        guard let original = session.active, let owner = session.selection else { throw InspectionFailure("no bound owner") }
        func type(_ text: String) { input.insertText(text, replacementRange: input.selectedRange()) }
        func choose(_ token: String, kind: String, matches: String? = nil, mixed: Bool = false) async throws {
            let n = input.chipRanges().count
            type((input.string.last?.isWhitespace == true ? "" : " ") + token)
            try await wait { !panel.rows.isEmpty }
            try check(mixed ? panel.rows.first?.mention?.kind == "file" : panel.scope == kind, "unexpected mention page")
            guard let index = panel.rows.firstIndex(where: { matches == nil || $0.value == matches }),
                  let choice = panel.rows[index].mention, choice.kind == kind else {
                throw InspectionFailure("missing authorized reference " + kind)
            }
            for _ in 0..<index { try check(body.handle(key(125, "")), "reference selection") }
            try check(body.handle(key(36, "\r")), "reference confirmation")
            try await wait { panel.isHidden && input.chipRanges().count == n + 1 }
            try check(editor.attachments.items.last?.reference?.kind == kind, "wrong reference type")
            try check(input.string.hasSuffix(choice.replacement), "missing SDK replacement for " + kind)
        }
        try await referenceBeforeSpace("@int:alpha", kind: "int", title: "sample://alpha/note")
        try write("检查")
        try await choose("@中文", kind: "file")
        try await choose("@m:k3.1", kind: "m")
        try await choose("@chat:", kind: "chat")
        try await choose("@git:" + values[1], kind: "git", matches: "git://branch/" + values[1])
        try await choose("@samp", kind: "int", matches: "mcp://sample://alpha/note", mixed: true)
        let generation = editor.attachments.items.last?.reference?.generation
        try check(generation != nil && panel.modelsMenu.once == nil && session.active?.id == original.id, "switched model or sent early")
        type("结束")
        let text = input.string
        submit()
        try await wait {
            session.active?.id != original.id && session.active?.state == .completed && input.string.isEmpty
        }
        try check(session.selection == owner && editor.attachments.items.isEmpty, "reference owner mismatch")
        return [owner, text, generation ?? ""]
    }
}
