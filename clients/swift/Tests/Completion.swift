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
        case "completion-placement":
            panel.resolve = { _, _ in (1...20).map { "文件\($0)" } }
            var checked = 0
            for welcome in [true, false] {
                var data = try state()
                if !welcome { data.selected = "test"; data.rights = .edit }
                body.update(data)
                for symbol in ["/", "@"] {
                    body.editor.replace("")
                    type(symbol)
                    if symbol == "@" { try await frame(body, "missing file candidates") { panel.rows.count == 20 } }
                    for (w, h) in [(1280, 820), (640, 480), (980, 660)] {
                        resize(body, w, h)
                        let editor = body.editor.frame, menu = panel.frame
                        try check(!panel.isHidden && menu.minX == editor.minX && menu.maxX == editor.maxX &&
                                  (4...8).contains(editor.minY - menu.maxY),
                                  "\(symbol) detached from composer \(editor) menu \(menu)")
                        try check(menu.minY >= (w < 840 ? 66 : 44) && body.bounds.contains(menu) &&
                                  panel.list.bounds.height >= 32, "\(symbol) menu clipped or covers title bar \(menu)")
                        checked += 1
                    }
                    try tap(53)
                }
            }
            return [checked, sends]
        case "completion-theme":
            var checked = 0
            for symbol in ["/", "@"] {
                body.editor.replace("")
                type(symbol)
                for id in ["wulin", nil, "toussaint", nil] {
                    body.look.select(id)
                    for _ in 0..<2 {
                        body.layoutSubtreeIfNeeded()
                        guard let surface = panel.subviews.compactMap({ $0 as? Panel }).first,
                              let wash = surface.subviews.compactMap({ $0 as? Wash }).first,
                              let fill = wash.gradient.backgroundColor.flatMap({ NSColor(cgColor: $0) }) else {
                            throw InspectionFailure("missing popup finish")
                        }
                        let expected = body.look.palette.chrome.rgba, actual = fill.rgba
                        let glass = surface.subviews.contains { $0 is GlassHost && !$0.isHiddenOrHasHiddenAncestor }
                        try check(abs(expected.x - actual.x) + abs(expected.y - actual.y) + abs(expected.z - actual.z) < 0.05,
                                  "stale popup theme \(symbol) \(id ?? "plain")")
                        try check(glass == body.look.usesGlass && (glass ? (0.1...0.45).contains(actual.w) : actual.w == 1),
                                  "popup material or tint \(actual) inconsistent")
                        try check(body.window?.firstResponder === input && !panel.isHidden, "theme dismissed completion")
                        checked += 1
                        body.look.toggleTransparency()
                    }
                }
                try tap(53)
            }
            return [checked, sends]
        case "btw-command":
            resize(body, 640, 480)
            type("/")
            body.layoutSubtreeIfNeeded()
            guard let row = panel.list.rootView.items.firstIndex(where: { $0.value == "/btw" && $0.detail.contains("侧边聊天") })
            else { throw InspectionFailure("/btw missing from first page") }
            panel.list.rootView.action(row, false)
            try check(input.string == "/btw" && body.aside.isHidden, "one click sent a side question")
            try tap(36)
            body.layoutSubtreeIfNeeded()
            guard let topic = body.aside.topics.first, body.window?.firstResponder === topic.editor.input,
                  !body.aside.isHidden && input.string.isEmpty else { throw InspectionFailure("side chat did not open") }
            topic.editor.replace("侧边草稿")
            try tap(53)
            try check(body.window?.firstResponder === input, "Esc lost primary input")
            type("/b")
            try check(panel.rows.map(\.value) == ["/btw"], "filter omitted side chat")
            panel.list.rootView.action(0, true)
            try check(body.aside.topics.count == 1 && body.window?.firstResponder === topic.editor.input,
                      "reopened an empty side chat")
            try tap(53)
            type("/btw 具体问题")
            try check(panel.isHidden && input.string == "/btw 具体问题", "empty command popup covered question")
            return [topic.editor.input.string, sends]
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
                for row in rows.indices.dropFirst() {
                    try tap(125)
                    let visible = panel.list.rootView
                    try check(visible.items.indices.contains(visible.selected) && visible.items[visible.selected].value == rows[row].value,
                              "keyboard selected an invisible command")
                }
                for _ in rows.indices.dropFirst() { try tap(126) }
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
            try check(body.editor.send.isEnabled, "send button not tested")
            body.editor.send.perform?()
            try check(input.string == "/stop" && !body.status.usage.isPresented && sends == 0, "disabled command sent")
            body.editor.replace("")
            type("/usage")
            body.editor.send.perform?()
            try check(body.status.usage.isPresented && input.string.isEmpty, "send button bypassed command")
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
            body.editor.replace("")
            type("@s:未配置")
            try tap(36)
            body.editor.send.perform?()
            try check(sends == 0 && !panel.isHidden && panel.rows.isEmpty &&
                      panel.list.rootView.feedback.contains("Esc"), "empty reference has no way out")
            try tap(53)
            try check(panel.isHidden && input.string == "@s:未配置", "dismiss lost reference draft")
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
            try await frame(body, "word prediction did not arrive") { !panel.ghost.isHidden }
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
            try await frame(body, "sentence prediction did not arrive") { !panel.ghost.isHidden }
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
