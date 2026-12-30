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

    static func page(_ scope: String, _ items: [(String, String, String)], typed: String? = nil) throws -> MentionPage {
        let rows: [[String: Any]] = items.map { title, detail, value in
            ["title": title, "detail": detail, "value": value, "kind": scope,
             "directory": false, "replacement": value + " "]
        }
        var page: [String: Any] = ["scope": scope, "items": rows]
        page["typed"] = typed
        return try JSONDecoder().decode(MentionPage.self, from: JSONSerialization.data(withJSONObject: page))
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
            panel.resolve = { _, _ in try page("file", (1...20).map { ("文件\($0)", "", "test\($0)") }) }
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
                        if symbol == "^" {
                            try check(panel.rows.isEmpty && panel.modelsMenu.once == nil, "offered an unnegotiated display label")
                        }
                        if symbol == "@" { try await frame(body, "missing file candidates") { panel.rows.count == 20 } }
                        body.layoutSubtreeIfNeeded()
                        let editor = body.editor.frame, menu = panel.frame
                        let gap = editor.minY - menu.maxY
                        if welcome {
                            try check(editor.origin == anchor && !body.cat.isHidden && body.cat.alphaValue == 1 &&
                                      body.cat.frame.height > 0 && body.cat.frame.minY >= (w < 840 ? 66 : 44) &&
                                      body.cat.frame.maxY < menu.minY, "menu shifted tray or covered logo \(body.cat.frame) \(menu)")
                        }
                        try check(!panel.isHidden && menu.minX == editor.minX && menu.maxX == editor.maxX && gap == 6,
                                  "\(symbol) detached from composer \(editor) menu \(menu)")
                        try check(menu.minY >= (w < 840 ? 66 : 44) && menu.maxY <= body.status.frame.minY &&
                                  panel.list.bounds.height >= 32,
                                  "\(symbol) menu clipped or covers welcome \(menu)")
                        if symbol == "@" {
                            if welcome {
                                try check(body.cat.frame.height >= 44 && body.cat.frame.maxY + 8 <= menu.minY,
                                          "welcome cat became illegible with reference controls at \(w) × \(h): \(body.cat.frame)")
                            }
                            guard let bar = panel.subviews.compactMap({ $0 as? NSHostingView<ReferenceTabs> }).first else {
                                throw InspectionFailure("references need a separate control bar below the list")
                            }
                            let list = panel.list.convert(panel.list.bounds, to: panel)
                            try check(list.maxY < bar.frame.minY && bar.frame.maxY <= panel.bounds.maxY &&
                                      bar.frame.width == menu.width && bar.frame.height >= 30,
                                      "reference controls overlap the list or collapse at width \(w)")
                            let initialHeight = bar.frame.height
                            try tap(48, .shift)
                            try check(bar.rootView.selected == 6 && panel.scope == "s" &&
                                      body.window?.firstResponder === input, "scope button and keyboard focus diverged")
                            body.layoutSubtreeIfNeeded()
                            try check(bar.frame.height == initialHeight &&
                                      panel.convert(bar.frame, to: body).maxY == menu.maxY, "scope bar moved during loading")
                        }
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
                for id in ["wulin", "lujia", nil, "toussaint", nil] {
                    body.look.select(id)
                    for _ in 0..<2 {
                        body.layoutSubtreeIfNeeded()
                        guard let surface = panel.subviews.compactMap({ $0 as? Panel }).first,
                              let wash = surface.subviews.compactMap({ $0 as? Wash }).first else {
                            throw InspectionFailure("missing popup finish")
                        }
                        let glass = surface.subviews.contains { $0 is GlassHost && !$0.isHiddenOrHasHiddenAncestor }
                        let colors = (wash.gradient.colors as? [CGColor]) ?? []
                        let base = wash.gradient.backgroundColor
                        let expected = body.look.palette.chrome
                        try check(glass == body.look.usesGlass && (glass ? base == nil && colors.count == 2 :
                            base == expected.cgColor && base?.alpha == 1), "popup material inconsistent")
                        for color in colors where glass {
                            try check((0.15...0.20).contains(color.alpha) &&
                                      color == expected.withAlphaComponent(color.alpha).cgColor,
                                      "stale popup theme \(symbol) \(id ?? "plain")")
                        }
                        let list = surface.subviews.compactMap { $0 as? NSHostingView<ChoiceList> }.first
                        try check(list?.rootView.palette.usesGlass == glass, "stale candidate highlight")
                        try check(body.window?.firstResponder === input && !panel.isHidden, "theme dismissed completion")
                        if glass {
                            let scene = body.scenery
                            try await scene.ready()
                            let picture = try Pixels.capture(scene)
                            for part in panel.subviews where !part.isHidden {
                                let area = scene.convert(part.bounds, from: part).insetBy(dx: 14, dy: 11)
                                try check(!area.isEmpty && scene.bounds.contains(area), "popup sampling outside scene")
                                let sample = picture.highlights(area, ink: body.look.palette.secondary, dark: body.look.isDark)
                                try check(sample.contrast >= 4.5, "\(symbol) popup contrast \(id ?? "plain") \(sample)")
                            }
                        }
                        if symbol == "@" {
                            guard let host = panel.subviews.compactMap({ $0 as? NSHostingView<ReferenceTabs> }).first else {
                                throw InspectionFailure("reference controls are missing")
                            }
                            let bar = host.rootView
                            try check(!host.isHidden && host.bounds.height == ReferenceTabs.height &&
                                      bar.dark == body.look.isDark &&
                                      bar.palette.accent.rgba == body.look.palette.accent.rgba,
                                      "selection capsule did not follow the open panel theme")
                            guard let pixels = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
                                throw InspectionFailure("missing reference icon pixels")
                            }
                            host.cacheDisplay(in: host.bounds, to: pixels)
                            let scale = CGFloat(pixels.pixelsWide) / host.bounds.width
                            let ink = body.look.palette.ink.rgba
                            var strong = 0
                            for x in Int(max(0, host.bounds.width - 220) * scale)..<pixels.pixelsWide {
                                for y in 0..<pixels.pixelsHigh {
                                    guard let color = pixels.colorAt(x: x, y: y), color.alphaComponent > 0.8 else { continue }
                                    let diff = color.rgba - ink
                                    if (diff * diff).sum() < 0.025 { strong += 1 }
                                }
                            }
                            try check(strong > 24, "reference icons faded into the glass: \(strong) full-strength pixels")
                        }
                        checked += 1
                        body.look.toggleTransparency()
                    }
                }
                try tap(53)
            }
            return [checked, sends]
        case "btw-command":
            resize(body, 640, 480)
            type("/btw")
            try check(input.chipRanges().isEmpty && !panel.isHidden, "unconfirmed /btw became a tag")
            type(" 问题")
            try check(input.chipRanges().isEmpty && panel.isHidden, "typing ordinary text confirmed /btw")
            body.editor.replace("")
            type("/")
            body.layoutSubtreeIfNeeded()
            guard let row = panel.list.rootView.items.firstIndex(where: { $0.value == "/btw" && $0.detail.contains("侧边聊天") })
            else { throw InspectionFailure("/btw missing from first page") }
            panel.list.rootView.action(row, false)
            body.layoutSubtreeIfNeeded()
            try check(input.chipRanges() == [NSRange(location: 0, length: 5)] && input.string == "/btw " && body.aside.isHidden, "one click sent a side question")
            let tags = input.subviews.compactMap { $0 as? NSHostingView<GlassBadge> }
            try check(tags.count == 1 && tags[0].frame.width > 44 && tags[0].rootView.symbol == "bubble.left.and.bubble.right" &&
                      tags[0].rootView.title == "/btw", "side command missing native badge")
            try checkBadgeCaret(input, after: tags[0])
            type(" ")
            input.deleteBackward(nil)
            body.layoutSubtreeIfNeeded()
            try check(input.string == "/btw " && input.selectedRange() == NSRange(location: 5, length: 0),
                      "deleting a space changed the command")
            try checkBadgeCaret(input, after: tags[0])
            try tap(36)
            body.layoutSubtreeIfNeeded()
            guard let topic = body.aside.topics.first, body.window?.firstResponder === topic.editor.input,
                  !body.aside.isHidden && input.string.isEmpty else { throw InspectionFailure("side chat did not open") }
            topic.editor.replace("侧边草稿")
            try tap(53)
            try check(body.window?.firstResponder === input, "Esc lost primary input")
            for code: UInt16 in [48, 36] {
                type(code == 48 ? "/b" : "/btw")
                try check(panel.rows.map(\.value) == ["/btw"], "filter omitted side chat")
                try tap(code)
                try check(input.chipRanges() == [NSRange(location: 0, length: 5)] && !body.aside.presented &&
                          panel.isHidden && sends == 0, "sole /btw action skipped confirmation")
                try tap(36)
                try check(input.string.isEmpty && body.aside.presented && body.window?.firstResponder === topic.editor.input &&
                          body.aside.topics.count == 1 && topic.editor.input.string == "侧边草稿", "lost original side topic")
                try tap(53)
            }
            type("/btw")
            try tap(48)
            type("具体问题")
            body.layoutSubtreeIfNeeded()
            guard let command = input.subviews.compactMap({ $0 as? NSHostingView<GlassBadge> }).first else {
                throw InspectionFailure("missing command next to question")
            }
            try checkBadgeBaseline(command, at: 5)
            body.editor.recall.prompts = { [.init(text: "/btw 具体问题")] }
            try tap(126)
            try check(input.chipRanges().isEmpty, "identical history inherited a command")
            try tap(125)
            try check(input.chipRanges().count == 1, "lost command when restoring draft")
            try check(panel.isHidden && input.string == "/btw 具体问题" && input.chipRanges().count == 1, "invalid command prefix")
            input.setSelectedRange(NSRange(location: 5, length: 0))
            input.deleteBackward(nil)
            try check(input.string == "具体问题" && input.chipRanges().isEmpty, "delete ate the question")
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
                try check(rows.map(\.value) == ["/usage", "/btw", "/prediction"] &&
                          Set(rows.map(\.icon)).count == 3, "redundant desktop commands or duplicate icons")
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
                try check(panel.rows.count == 3 && input.string == "/", "left did not return to list")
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
            }
            for token in ["/model", "/stop", "/prediction on", "/prediction off"] {
                body.editor.replace("")
                type(token)
                try check(panel.rows.isEmpty && sends == 0 && input.chipRanges().isEmpty, "obsolete command advertised")
            }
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
            for (n, value) in ["/prediction", "/prediction", "/usage show", "/usage context"].enumerated() {
                body.editor.replace("后文")
                input.setSelectedRange(NSRange(location: 0, length: 0))
                let prefix = n < 2 ? "/p" : "/u"
                type(prefix)
                edits.removeAll()
                if n < 2 {
                    try check(panel.rows.count == 1 && panel.rows[0].status == (n == 0 ? "已关" : "已开"),
                              "prediction is not a single toggle")
                    if n == 0 { panel.list.rootView.action(0, false) } else { try tap(48) }
                } else {
                    if n == 2 { panel.list.rootView.action(0, false) } else { try tap(124) }
                    try check(input.string == prefix + "后文" && edits.isEmpty && input.chipRanges().isEmpty,
                              "submenu inserted command text: \(edits)")
                    try check(panel.rows.count == 2 && panel.rows[n % 2].value == value, "wrong submenu for \(value)")
                    if n == 2 { try tap(48) } else { panel.list.rootView.action(1, false) }
                }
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
                for token in ["/p", "/prediction", "/usage c", "/usage s"] {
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
                        try check(panel.sentences == (token == "/p"), "sole prediction action did not run")
                    }
                }
            }
            body.editor.replace("")
            type("/prediction")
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
                #"{"configured":false,"running":false,"active":0,"stopping":false,"chatOnly":true,"model":"test"}"#.utf8))
            body.update(restricted)
            type("/p")
            try tap(36)
            try check(panel.rows.first?.disabled == true, "unauthorized sentence option enabled")
            try tap(36)
            try check(!panel.sentences && input.string == "/p" && !usage.isPresented, "disabled action changed state")
            return observed + [sends]
        case "references":
            panel.resolve = { token, lock in
                try? await Task.sleep(for: .milliseconds(15))
                if lock == "s" || token == "@s:工作" { return try page("s", [("工作", "", "@s:工作")]) }
                if token == "@s:未配置" { return try page("s", [], typed: "未配置") }
                if token == "@doc" {
                    return try page("file", [("doc1", "", "@doc1"), ("doc2", "", "@doc2")], typed: "doc")
                }
                if token == "@int:browser" { return try page("int", [("Browser use", "", "help://eval/browser")], typed: "browser") }
                return try page("file", [("中文 1.md", "子目录", "@\"子目录/中文 1.md\"")])
            }
            body.editor.replace("前文  后文")
            input.setSelectedRange(.init(location: 3, length: 0))
            type("@")
            var scopes = [String]()
            for _ in 0..<7 {
                scopes.append(panel.scope)
                if panel.scope == "s" {
                    try await frame(body, "secret reference") { panel.rows.map(\.value) == ["@s:工作"] }
                }
                try tap(48)
            }
            try tap(48, .shift)
            try check(panel.scope == "s", "reverse traversal")
            try tap(48)
            try await frame(body, "missing reference response") { !panel.rows.isEmpty }
            try tap(36)
            scopes.append(input.string)
            try await frame(body, "file marker did not acquire its inline badge") {
                input.subviews.contains { $0 is NSHostingView<GlassBadge> }
            }
            let selected = input.subviews.compactMap { ($0 as? NSHostingView<GlassBadge>)?.rootView }
            try check(input.chipRanges() == [NSRange(location: 3, length: 14)] &&
                      selected.map(\.title) == ["中文 1.md"] && body.editor.attachments.height == 0,
                      "selected reference did not become one inline file badge")
            input.deleteBackward(nil)
            try check(input.string == "前文  后文" && input.chipRanges().isEmpty, "reference removed its neighbors")
            body.editor.replace("")
            type("@s:工作")
            try await frame(body, "missing reference response") { !panel.rows.isEmpty }
            try tap(36)
            type("后")
            try check(input.string == "@s:工作 后" && panel.isHidden && input.chipRanges().count == 1,
                      "accepted reference reopened or split")
            body.editor.replace("")
            type("@")
            body.editor.replace("新草稿")
            try await awaitResult()
            try check(panel.isHidden && input.string == "新草稿" && sends == 0, "late lookup")
            body.editor.replace("")
            type("a@b.test")
            try check(panel.isHidden, "email is not a query")
            body.editor.replace("")
            type("@")
            try tap(48, .shift)
            type("工")
            try await frame(body, "missing reference response") { !panel.rows.isEmpty }
            try check(panel.scope == "s" && panel.rows.map(\.value) == ["@s:工作"], "typing after Tab lost the selected scope")
            input.deleteBackward(nil)
            try check(panel.scope == "s", "backspace reset the selected scope")
            let stale = panel.list.rootView
            try tap(48)
            stale.action(0, false)
            try check(input.string == "@" && panel.scope == "file", "stale click wrote into a different category")
            type("\"中文 1")
            try await frame(body, "missing reference response") { !panel.rows.isEmpty }
            try check(!panel.isHidden && panel.rows.first?.title == "中文 1.md" &&
                      panel.rows.first?.detail == "子目录", "quoted search lost its directory")
            guard let bar = panel.subviews.compactMap({ $0 as? NSHostingView<ReferenceTabs> }).first else {
                throw InspectionFailure("missing separate reference controls")
            }
            try check(bar.rootView.highlighted?.title == "中文 1.md", "active capsule lost the selected candidate")
            bar.rootView.confirm()
            try check(input.string == "@\"子目录/中文 1.md\" " && input.chipRanges().count == 1,
                      "active capsule did not insert the selected SDK replacement")
            input.deleteBackward(nil)
            type("@int:browser")
            try await frame(body, "missing reference response") { !panel.rows.isEmpty }
            try check(panel.rows.first?.value == "help://eval/browser", "no built-in integration")
            try tap(48)
            try check(input.string == "help://eval/browser " && input.chipRanges().count == 1, "Tab switched category during search")
            input.deleteBackward(nil)
            type("@int:browser")
            try await frame(body, "missing reference for right arrow") { !panel.rows.isEmpty }
            try tap(124)
            try check(input.string == "help://eval/browser " && input.chipRanges().count == 1, "right arrow did not accept at line end")
            input.deleteBackward(nil)
            type("@doc")
            try await frame(body, "missing search results") { panel.rows.count == 2 }
            try tap(126)
            try check(bar.rootView.typed == "doc" && bar.rootView.highlighted?.title == "doc2", "preview did not wrap up")
            try tap(125)
            try check(bar.rootView.highlighted?.title == "doc1" && input.string == "@doc", "preview did not wrap down")
            try tap(53)
            body.editor.replace("")
            type("@s:未配置")
            try await frame(body, "no empty state") { panel.list.rootView.feedback.contains("没有可用") }
            try tap(48)
            try check(bar.rootView.typed == "未配置" && panel.scope == "s" && !panel.list.rootView.feedback.contains("文件"),
                      "empty search changed scope or blamed Files")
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
            let menu = panel.modelsMenu
            try await wait { menu.options.count == 1 }
            let before = menu.sessionModel
            panel.pickModel()
            try check(body.quickPicker != nil && before == menu.options.first?.id, "missing negotiated catalog")
            try tap(53)
            try check(menu.sessionModel == before && menu.initial == nil, "cancel changed model")
            type("^")
            try tap(124, .shift)
            try check(panel.rows.first?.status == "无推理档位", "invented thinking level")
            try tap(36)
            guard let model = menu.once?.model else { throw InspectionFailure("missing one turn model") }
            try check(menu.sessionModel == before && menu.initial == nil, "one turn changed session")
            body.editor.replace("")
            panel.pickModel()
            try tap(36)
            try check(menu.sessionModel == model && menu.initial?.model == model && menu.once == nil, "not confirmed for session")
            type("Thank yo")
            try await frame(body, "word prediction did not arrive") { !panel.ghost.isHidden }
            try check(!panel.ghost.isHidden && modes == [false], "default word completion")
            input.moveLeft(nil)
            try await awaitResult()
            try check(panel.ghost.isHidden, "stale at moved caret")
            body.editor.replace("")
            type("/p")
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
            panel.finished("third")
            try await awaitResult()
            try check(!panel.sentences && modes == [false, true], "still predicting after opt out")
            return [model, reply] + feedback
        }
    }
}
