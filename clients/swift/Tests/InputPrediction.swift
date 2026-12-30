import AppKit
import OmpClient

@MainActor
func checkPredictions(_ body: Workspace) async throws -> Any {
    let editor = body.editor, input = editor.input, panel = body.completions
    var state = try ShellChecks.state()
    state.focused = true
    body.update(state)
    var events = [String](), count = 0
    var next: CheckedContinuation<(String, String)?, Never>?
    panel.predict = { _, _, _ in
        count += 1
        if count < 3 { return ("u", "p" + String(count)) }
        return await withCheckedContinuation { next = $0 }
    }
    panel.feedback = { key, saved in events.append(key + (saved ? "+" : "-")) }
    func type() {
        editor.replace("")
        body.window?.makeFirstResponder(input)
        input.insertText("Thank yo", replacementRange: input.selectedRange())
    }
    type()
    try await wait { !panel.ghost.isHidden }
    try check(body.handle(key(48, "")) && input.string == "Thank you", "failed to accept local prediction")
    type()
    try await wait { !panel.ghost.isHidden }
    input.moveLeft(nil)
    try check(panel.ghost.isHidden && input.string == "Thank yo", "moved selection accepted stale text")
    for action in 0..<4 {
        state.focused = true
        body.update(state)
        type()
        try await wait { next != nil }
        switch action {
        case 0: editor.replace("同长度abcdef")
        case 1: input.moveLeft(nil)
        case 2:
            state.selected = "another"
            state.rights = .edit
            body.update(state)
            state.selected = nil
            body.update(state)
        default:
            state.focused = false
            body.update(state)
        }
        let saved = input.string
        next?.resume(returning: ("过期", "late"))
        next = nil
        try await Task.sleep(for: .milliseconds(35))
        try check(panel.ghost.isHidden && input.string == saved && !panel.handle(key(48, "")),
                  "a late reply crossed its editor, caret or focus")
    }
    return events
}

extension InputJourney {
    func prediction() async throws -> Any {
        let panel = body.completions, input = editor.input
        try await session.focus(true)
        try await session.select(nil)
        try await wait { session.canSend && input.isEditable && editor.modelReady }
        try check(!panel.sentences, "unrequested model completion")
        try write("Thank yo")
        try await wait { !panel.ghost.isHidden }
        try check(panel.ghost.stringValue == "u" && body.handle(key(48, "")) && input.string == "Thank you",
                  "native suggestion not accepted")
        editor.replace("")
        try write("Thank yo")
        try await wait { !panel.ghost.isHidden }
        try check(body.handle(key(53, "")) && panel.ghost.isHidden && input.string == "Thank yo",
                  "reject changed the draft")
        editor.replace("")
        try signal("native-word")
        try await wait { received("prediction-go") }
        var suggestion = ""
        for (i, text) in values.enumerated() {
            if i > 0 {
                try write("/prediction")
                try check(body.handle(key(36, "")) && input.string.isEmpty && panel.sentences == (i == 1),
                          "explicit prediction toggle unavailable")
            }
            let previous = session.active?.id
            try write(text)
            submit()
            try await wait { session.canSend && session.active?.id != previous && session.active?.state == .completed }
            guard let turn = session.active, let conversation = session.selection else {
                throw InspectionFailure("missing completed owner")
            }
            try await wait { session.snapshot.items.count == (i + 1) * 2 }
            let before = session.snapshot
            panel.finished(turn.id)
            if i == 1 {
                try await wait { !panel.ghost.isHidden }
                guard let server = session.connection else { throw ClientError.disconnected }
                try check(editor.usage.prediction?.total == 45 && body.handle(key(124, "")),
                          "temporary usage missing")
                suggestion = input.string
                editor.replace("")
                panel.finished(turn.id)
                let after = try await server.snapshot(conversation)
                try check(before == after, "temporary prediction changed main context")
            }
            try await Task.sleep(for: .milliseconds(240))
            try check(panel.ghost.isHidden && input.string.isEmpty, "disabled or repeated suggestion")
        }
        return [session.selection ?? "", suggestion]
    }
}
