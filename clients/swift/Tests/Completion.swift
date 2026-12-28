import AppKit
import OmpClient

extension ShellChecks {
    static func completionChecks(_ body: Workspace, _ action: String) async throws -> [Any] {
        body.update(try state())
        let input = body.editor.input, panel = body.completions
        var sends = 0
        body.editor.onSubmit = { _ in sends += 1 }
        guard body.window?.makeFirstResponder(input) == true else { throw InspectionFailure("editor focus") }
        func type(_ value: String) { input.insertText(value, replacementRange: input.selectedRange()) }
        func tap(_ code: UInt16, _ mods: NSEvent.ModifierFlags = []) throws {
            try check(body.handle(key(code, "", mods)), "unhandled completion key \(code)")
        }
        func awaitResult() async throws {
            try await Task.sleep(for: .milliseconds(250))
            body.layoutSubtreeIfNeeded()
        }
        switch action {
        case "commands":
            var counts = [Int]()
            for width in [1280, 640] {
                resize(body, width, width == 640 ? 480 : 820)
                body.editor.replace("")
                type("/")
                body.layoutSubtreeIfNeeded()
                let rows = panel.rows
                try check(rows.count >= 10 && Set(rows.prefix(10).map(\.icon)).count == 10, "duplicated icons")
                try check(rows.prefix(10).allSatisfy { NSImage(systemSymbolName: $0.icon, accessibilityDescription: nil) != nil },
                          "unavailable command symbol")
                try check(body.bounds.contains(panel.frame) && !panel.isHidden, "offscreen commands")
                counts.append(Int(panel.list.bounds.height) / 32)
                panel.select(0, execute: false)
                try check(input.string == "/usage" && !body.status.usage.isPresented, "single click executed")
                try tap(36)
                try check(body.status.usage.isPresented && input.string.isEmpty, "usage not opened")
                body.status.closeUsage()
            }
            type("/usage ")
            try check(panel.rows.first?.icon == "gauge.with.dots.needle.50percent", "lost parent icon")
            panel.select(0, execute: true)
            try check(body.status.usage.isPresented, "double click")
            body.status.closeUsage()
            type("/stop")
            try tap(36)
            try check(input.string == "/stop" && !body.status.usage.isPresented, "disabled command acted")
            return counts + [sends]
        case "references":
            panel.resolve = { _, _ in
                try? await Task.sleep(for: .milliseconds(15))
                return ["子目录/中文 1.md"]
            }
            body.editor.completionSecretNames = { ["工作"] }
            body.editor.replace("前文  后文")
            input.setSelectedRange(.init(location: 3, length: 0))
            type("@")
            var scopes = [String]()
            for _ in 0..<7 {
                scopes.append(panel.scope)
                if panel.scope == "s" { try check(panel.rows.map(\.value) == ["@s:工作"], "secret reference") }
                try tap(48)
            }
            try tap(48, .shift)
            try check(panel.scope == "s", "reverse traversal")
            try tap(48)
            try await awaitResult()
            try tap(36)
            scopes.append(input.string)
            body.editor.replace("")
            type("@")
            body.editor.replace("新草稿")
            try await awaitResult()
            try check(panel.isHidden && input.string == "新草稿" && sends == 0, "late lookup")
            return scopes
        default:
            var feedback = [String]()
            var modes = [Bool]()
            panel.predict = { _, _, sentence in
                modes.append(sentence)
                return (sentence ? "Thank you" : "u", UUID().uuidString)
            }
            panel.feedback = { _, accepted in feedback.append(accepted ? "accept" : "reject") }
            panel.pickModel()
            try tap(53)
            try check(panel.sessionModel == nil, "cancel changed model")
            type("^")
            try tap(124, .shift)
            try check(panel.rows.first?.status == "无其他档位", "invented thinking level")
            try tap(36)
            guard let model = panel.once else { throw InspectionFailure("missing one turn model") }
            try check(panel.sessionModel == nil, "one turn changed session")
            body.editor.replace("")
            panel.pickModel()
            try tap(36)
            try check(panel.sessionModel == model && panel.once == nil, "not confirmed for session")
            type("Thank yo")
            try await awaitResult()
            try check(!panel.ghost.isHidden && modes == [false], "default word completion")
            input.moveLeft(nil)
            try await awaitResult()
            try check(panel.ghost.isHidden, "stale at moved caret")
            body.editor.replace("")
            type("/prediction on")
            try tap(36)
            try check(panel.sentences, "sentence opt-in")
            panel.finished("test-turn")
            panel.finished("test-turn")
            try await awaitResult()
            try tap(124)
            try check(sends == 0 && modes == [false, true], "prediction modes")
            let reply = input.string
            body.editor.replace("")
            type("/prediction off")
            try tap(36)
            panel.finished("third")
            try await awaitResult()
            try check(!panel.sentences && modes == [false, true], "still predicting after opt out")
            return [model, reply] + feedback
        }
    }
}
