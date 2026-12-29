import SwiftUI
import OmpClient

extension ShellChecks {
    static func checkBadgeCaret(_ input: InputText, after badge: NSView) throws {
        guard #available(macOS 14.0, *) else { return }
        guard let point = input.subviews.first(where: { $0 is NSTextInsertionIndicator }),
              input.window?.firstResponder === input, input.window?.isVisible == false else {
            throw InspectionFailure("missing original AppKit insertion indicator")
        }
        let edge = badge.frame.maxX
        try check((edge...edge+5).contains(point.frame.midX) && abs(point.frame.midY - badge.frame.midY) < 3,
                  "native insertion point \(point.frame) not at badge edge \(badge.frame)")
    }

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
                for (w, h) in [(1280, 820), (640, 480), (980, 660)] {
                    body.editor.replace("")
                    resize(body, w, h)
                    let anchor = body.editor.frame.origin, logo = body.cat.frame
                    func stable() throws {
                        guard welcome else { return }
                        try check(!body.cat.isHidden && body.cat.alphaValue == 1 && body.cat.frame == logo &&
                                  body.editor.frame.origin == anchor && logo.maxY < body.editor.frame.minY,
                                  "draft changed welcome layout at \(w): \(anchor) to \(body.editor.frame.origin)")
                    }
                    type("草稿")
                    body.layoutSubtreeIfNeeded()
                    try stable()
                    for symbol in ["/", "@", "^"] {
                        body.editor.replace("")
                        type(symbol)
                        if symbol == "@" { try await frame(body, "missing file candidates") { panel.rows.count == 20 } }
                        body.layoutSubtreeIfNeeded()
                        let editor = body.editor.frame, menu = panel.frame
                        try stable()
                        let gap = welcome ? menu.minY - editor.maxY : editor.minY - menu.maxY
                        try check(!panel.isHidden && menu.minX == editor.minX && menu.maxX == editor.maxX && gap == 6,
                                  "\(symbol) detached from composer \(editor) menu \(menu)")
                        try check(menu.minY >= (w < 840 ? 66 : 44) && menu.maxY <= body.status.frame.minY &&
                                  panel.list.bounds.height >= 32 && (!welcome || !menu.intersects(logo)),
                                  "\(symbol) menu clipped or covers welcome \(menu)")
                        checked += 1
                        try tap(53)
                        body.layoutSubtreeIfNeeded()
                        try stable()
                    }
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
            body.layoutSubtreeIfNeeded()
            try check(input.chipRanges() == [NSRange(location: 0, length: 4)] && input.string == "/btw" && body.aside.isHidden, "one click sent a side question")
            let tags = input.subviews.compactMap { $0 as? NSHostingView<GlassBadge> }
            try check(tags.count == 1 && tags[0].frame.width > 44 && tags[0].rootView.symbol == "bubble.left.and.bubble.right" &&
                      tags[0].rootView.title == "/btw", "side command missing native badge")
            try checkBadgeCaret(input, after: tags[0])
            type(" ")
            input.deleteBackward(nil)
            body.layoutSubtreeIfNeeded()
            try check(input.string == "/btw" && input.selectedRange() == NSRange(location: 4, length: 0),
                      "deleting a space changed the command")
            try checkBadgeCaret(input, after: tags[0])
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
            for code: UInt16 in [48, 36] {
                type("/b")
                try tap(code)
                try check(input.string.isEmpty && body.aside.presented && body.window?.firstResponder === topic.editor.input &&
                          topic.editor.input.string == "侧边草稿", "sole /btw candidate did not invoke on \(code)")
                try tap(53)
            }
            type("/btw 具体问题")
            try check(panel.isHidden && input.string == "/btw 具体问题", "empty command popup covered question")
            input.setSelectedRange(NSRange(location: 4, length: 0))
            input.deleteBackward(nil)
            try check(input.string == " 具体问题", "interactive command was not deleted as one tag")
            body.editor.replace("示例 /btw")
            try check(input.chipRanges().isEmpty, "inline example became a command")
            return [topic.editor.input.string, sends]
        case "commands":
            var counts = [Int]()
            for width in [1280, 640] {
                resize(body, width, width == 640 ? 480 : 820)
                body.editor.replace("")
                type("/")
                body.layoutSubtreeIfNeeded()
                let rows = panel.rows
                try check(rows.map(\.value) == ["/usage", "/btw", "/prediction", "/model", "/stop"] &&
                          Set(rows.map(\.icon)).count == 5, "redundant desktop commands or duplicate icons")
                try check(rows.allSatisfy { NSImage(systemSymbolName: $0.icon, accessibilityDescription: nil) != nil },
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
                try check(input.string == "/" && !body.status.usage.isPresented &&
                          panel.rows.map(\.value) == ["/usage show", "/usage context"], "usage wrote navigation into draft")
                try tap(123)
                try check(panel.rows.count == 5 && input.string == "/", "left did not return to list")
                try tap(124)
                try check(panel.rows.count == 2 && input.string == "/", "right wrote parent command")
                try tap(53)
                try check(input.selectedRange() == NSRange(location: 1, length: 0) && input.string == "/", "cancel rewrote draft")
                input.deleteBackward(nil)
                type("/usage")
                try check(input.chipRanges().isEmpty, "usage is an action, not a draft tag")
                try tap(36)
                try check(body.status.usage.isPresented && body.status.usage.section == .overview &&
                          input.string.isEmpty, "usage not opened")
                body.status.closeUsage()
            }
            type("/usage ")
            try check(panel.rows.first?.icon == "gauge.with.dots.needle.50percent", "lost parent icon")
            panel.select(0, execute: true)
            try check(body.status.usage.isPresented, "double click")
            body.status.closeUsage()
            for code: UInt16 in [48, 36] {
                type("/u")
                try tap(code)
                try check(body.status.usage.isPresented && input.string.isEmpty, "sole /usage did not open")
                body.status.closeUsage()
                type("/m")
                try tap(code)
                try check(body.shortcuts?.page == .model && input.string.isEmpty, "sole model choice did not open")
                try tap(53)
            }
            type("/stop")
            try tap(48)
            try check(input.string == "/stop" && !panel.isHidden && sends == 0, "Tab invoked disabled stop")
            try tap(36)
            try check(body.editor.send.isEnabled, "send button not tested")
            body.editor.send.perform?()
            try check(input.string == "/stop" && !body.status.usage.isPresented && sends == 0, "disabled command sent")
            body.editor.replace("")
            type("/usage")
            body.editor.send.perform?()
            try check(body.status.usage.isPresented && input.string.isEmpty, "send button bypassed command")
            return counts + [sends]
        case "list-actions":
            let usage = body.status.usage
            var observed = [Any]()
            var edits = [String]()
            body.editor.onEdit = { edits.append($0) }
            for (n, value) in ["/prediction on", "/prediction off", "/usage show", "/usage context"].enumerated() {
                body.editor.replace("后文")
                input.setSelectedRange(NSRange(location: 0, length: 0))
                let prefix = n < 2 ? "/p" : "/u"
                type(prefix)
                edits.removeAll()
                if n.isMultiple(of: 2) { panel.list.rootView.action(0, false) }
                else { try tap(n == 1 ? 48 : 124) }
                try check(input.string == prefix + "后文" && edits.isEmpty && input.chipRanges().isEmpty,
                          "submenu inserted command text: \(edits)")
                try check(panel.rows.count == 2 && panel.rows[n % 2].value == value, "wrong submenu for \(value)")
                if n == 1 { try tap(125); try tap(36) }
                else if n == 2 { try tap(48) }
                else { panel.list.rootView.action(n % 2, false) }
                try check(panel.isHidden && input.string == "后文" && input.selectedRange().location == 0 &&
                          edits == ["后文"] && sends == 0, "action mutated adjacent content or submitted: \(edits)")
                if n < 2 {
                    try check(!usage.isPresented && panel.sentences == (n == 0), "wrong prediction state")
                    observed.append(panel.sentences)
                } else {
                    try check(usage.isPresented && !panel.sentences, "no usage popover")
                    observed.append(usage.section.rawValue)
                    body.status.closeUsage()
                }
            }
            for code: UInt16 in [48, 36] {
                for token in ["/prediction on", "/prediction of", "/usage c", "/usage s"] {
                    body.editor.replace("")
                    type(token)
                    try check(panel.rows.count == 1 && input.chipRanges().isEmpty, "single action tagged")
                    try tap(code)
                    try check(input.string.isEmpty && panel.isHidden && sends == 0, "sole action was only completed")
                    if token.hasPrefix("/usage") {
                        try check(usage.isPresented && usage.section == (token.hasSuffix("c") ? .context : .overview),
                                  "sole usage action chose wrong tab")
                        body.status.closeUsage()
                    } else {
                        try check(panel.sentences == token.hasSuffix("on"), "sole prediction action did not run")
                    }
                }
            }
            body.editor.replace("")
            type("/prediction on")
            try check(!panel.sentences && input.chipRanges().isEmpty, "bare filter executed before choice")
            let stale = panel.list.rootView
            try tap(53)
            body.editor.replace("")
            type("/usage context")
            stale.action(0, false)
            try check(!panel.sentences && !usage.isPresented && input.string == "/usage context",
                      "expired prediction choice executed a different menu")
            try tap(53)
            body.editor.send.perform?()
            try check(!panel.isHidden && !usage.isPresented && input.string == "/usage context" && sends == 0,
                      "dismissed action bypassed the list")
            body.editor.replace("")
            var restricted = try state()
            restricted.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(
                #"{"configured":true,"running":false,"active":0,"stopping":false,"chatOnly":true,"model":"test"}"#.utf8))
            body.update(restricted)
            type("/p")
            try tap(36)
            try check(panel.rows.first?.disabled == true, "unauthorized sentence option enabled")
            try tap(36)
            try check(!panel.sentences && input.string == "/p" && !usage.isPresented, "disabled action changed state")
            return observed + [sends]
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
            type("/p")
            try tap(36)
            try tap(36)
            try check(panel.sentences, "sentence opt-in")
            panel.finished("test-turn")
            panel.finished("test-turn")
            try await frame(body, "sentence prediction did not arrive") { !panel.ghost.isHidden }
            try tap(124)
            try check(sends == 0 && modes == [false, true], "prediction modes")
            let reply = input.string
            body.editor.replace("")
            type("/p")
            try tap(36)
            try tap(125)
            try tap(36)
            panel.finished("third")
            try await awaitResult()
            try check(!panel.sentences && modes == [false, true], "still predicting after opt out")
            return [model, reply] + feedback
        }
    }
}
