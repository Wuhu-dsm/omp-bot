import AppKit
import OmpClient

@MainActor
func inputJourney(_ client: ChatWindow, action: String, root: URL) async throws -> Any {
    let session = client.session
    try check(!client.window.isVisible && session.connected, "expected an offscreen desktop connection")
    let data = try Data(contentsOf: root.appendingPathComponent("input.json"))
    if action == "input-pair" {
        return try await InputJourney(client: client, root: root, values: []).pairedInput(data)
    }
    let values = try JSONDecoder().decode([String].self, from: data)
    let journey = InputJourney(client: client, root: root, values: values)
    switch action {
    case "input-cancel-review": return try await journey.cancelReview()
    case "input-documents": return try await journey.inputDocuments()
    case "input-references": return try await journey.references()
    case "input-prediction": return try await journey.prediction()
    case "input-route": return try await journey.routeJourney()
    case "input-aside": return try await journey.asidePair()
    case "input-transfer": return try await journey.transferSide()
    case "input-retry": return try await journey.retryAfterStop()
    case "input-commands": return try await journey.commands()
    case "input-sigils": return try await journey.sigils()
    case "input-steering": return try await journey.steering()
    case "input-edit": return try await journey.edit()
    case "input-queue-summary", "input-queue-summary-live":
        guard values.count == 3, let expected = RunState(rawValue: values[2]) else {
            throw InspectionFailure("expected conversation, withdrawn run and terminal state")
        }
        let conversation = values[0], admission = values[1]
        let sidebar = client.body.sidebar
        func row() -> Run? { sidebar.host.rootView.runs.first { $0.conversation == conversation } }
        if action.hasSuffix("-live") {
            try await session.select(nil)
            try await wait { row()?.sidebarStatus == .running }
            try journey.signal("queue-summary-observing")
        }
        try await wait { row()?.sidebarStatus == expected }
        try check(row()?.id == admission && row()?.state == .cancelled && row()?.summaryState == expected,
                  "withdrawn draft did not retain its original admission and display state")
        return ["state": row()!.sidebarStatus.label]
    case "input-paste": return try await journey.paste()
    case "input-titles": return try await journey.titles()
    case "input-titles-cold": return try await journey.coldTitles()
    default: throw InspectionFailure("unknown input journey")
    }
}

@MainActor
struct InputJourney {
    let client: ChatWindow
    let root: URL
    let values: [String]
    var body: Workspace { client.body }
    var session: DesktopSession { client.session }
    var editor: Composer { body.editor }
    func signal(_ name: String, _ text: String = "") throws {
        try text.write(to: root.appendingPathComponent(name), atomically: true, encoding: .utf8)
    }
    func received(_ name: String) -> Bool {
        FileManager.default.fileExists(atPath: root.appendingPathComponent(name).path)
    }
    func write(_ text: String) throws {
        client.window.makeFirstResponder(editor.input)
        try check(editor.input.isEditable && editor.input.string.isEmpty, "unexpected editor content")
        editor.input.insertText(text, replacementRange: editor.input.selectedRange())
        try check(editor.input.string == text, "input transformed before submission")
    }
    func submit() { editor.input.keyDown(with: key(36, "\r")) }

    func steering() async throws -> Any {
        try check(values.count == 8 && session.conversations.isEmpty, "wrong number of steering actions")
        let queue = body.outbox
        var owners: [String] = [], deltas: [Bool] = []
        var advanced = ""
        for index in 0..<4 {
            let start = index * 2, expectedDelta = index > 0
            let parent = values[start], next = values[start + 1]
            try await wait { session.canSend && !editor.interruptible && queue.items.isEmpty }
            try write(parent)
            submit()
            try await wait {
                received("request-\(start)") && session.active?.state == .running && editor.interruptible &&
                (!expectedDelta || (!session.streaming.isEmpty && client.transcript.lines.last?.text == session.streaming))
            }
            guard let run = session.active else { throw InspectionFailure("missing main turn") }
            try check(!owners.contains(run.id), "reused an earlier run")
            owners.append(run.id)
            try write(next)
            deltas.append(!session.streaming.isEmpty)
            try check(deltas.last == expectedDelta, "steer entered the wrong streaming stage")
            if index < 2 {
                try check(body.handle(key(36, "\r", .option)), "missing explicit steer")
            } else {
                submit()
                try await wait { !queue.busy && queue.items.count == 1 }
                guard let item = queue.items.first, item.text == next, item.mode == .followUp else {
                    throw InspectionFailure("missing pending follow-up")
                }
                if index == 2 {
                    advanced = item.id
                    queue.change(.advance, id: item.id)
                }
            }
            try await wait { !queue.busy && editor.input.string.isEmpty }
            try check(session.active?.id == run.id && session.active?.state == .running, "lost original owner")
            try signal("accepted-\(start)", run.id)
            try await wait {
                session.active?.state == .completed && session.canSend &&
                client.transcript.lines.count == 2 * (start + 2) &&
                client.transcript.lines.last?.id == session.snapshot.items.last?.id
            }
            let current = client.transcript.lines
            try check(current[start * 2].text == parent && current[start * 2 + 2].text == next,
                      "a queued input moved to another turn")
        }
        return ["pid": ProcessInfo.processInfo.processIdentifier, "owners": owners, "advanced": advanced,
                "deltas": deltas, "lines": client.transcript.lines.map(\.text),
                "roles": client.transcript.lines.map(\.role)] as [String: Any]
    }
}

extension InputJourney {
    func edit() async throws -> Any {
        let input = editor.input
        try await wait { session.canSend }
        submit()
        try write("前👩🏾‍💻尾")
        input.setSelectedRange(NSRange(location: 1, length: "👩🏾‍💻".utf16.count))
        input.setMarkedText("zhong", selectedRange: .init(location: 5, length: 0), replacementRange: input.selectedRange())
        try check(!body.handle(key(36, "\r")) && session.active == nil, "marked text submitted")
        input.insertText("中", replacementRange: input.markedRange())
        try check(input.string == "前中尾" && !input.hasMarkedText(), "composition inserted twice")
        input.insertText("💡", replacementRange: input.selectedRange())
        input.deleteBackward(nil)
        input.keyDown(with: key(36, "\r", .shift))
        input.insertText(values[0], replacementRange: input.selectedRange())
        let original = input.string
        input.keyDown(with: key(36, "\r", repeated: true))
        try check(editor.send.isEnabled && session.active == nil, "repeat sent before user intent")
        for _ in 0..<3 { submit() }
        try await wait { session.active?.state == .running && !session.streaming.isEmpty && input.string.isEmpty }
        guard let owner = session.selection else { throw InspectionFailure("missing main owner") }
        try await session.select(nil)
        try await wait { session.canSend && input.string.isEmpty }
        try write(values[1])
        try signal("switched")
        try await wait { received("completed") }
        try check(input.string == values[1] && session.selection == nil && session.active == nil, "late reply overwrote draft")
        try await session.select(owner)
        try await wait { session.canSend && client.transcript.lines.count == 2 && input.string.isEmpty }
        try check(client.transcript.lines.first?.text == original && session.active?.state == .completed, "stale submit")
        try await session.select(nil)
        try await wait { input.string == values[1] }
        return [owner, original, input.string]
    }

    func paste() async throws -> Any {
        let samples = [99, 100, 999, 1000].map { String(repeating: "行\n", count: $0) }
            + [1000, 1001].map { String(repeating: "字", count: $0) }
        func submitAll(_ composer: Composer, _ desktop: DesktopSession, _ side: Bool) async throws {
            let input = composer.input
            for (index, sample) in samples.enumerated() {
                let last = desktop.active?.id
                try await wait { desktop.canSend && input.isEditable && input.string.isEmpty }
                client.window.makeFirstResponder(input)
                let prefix = values[(side ? 6 : 0) + index] + "🐈〔粘贴 #1〕"
                input.insertText(prefix + "占位末", replacementRange: input.selectedRange())
                input.setSelectedRange(NSRange(location: prefix.utf16.count, length: 2))
                let clip = NSPasteboard.withUniqueName()
                defer { clip.releaseGlobally() }
                try check(clip.setString(sample, forType: .string) && input.receivePaste?(clip, false) == true,
                          "could not paste into selected range")
                let count = composer.attachments.items.count
                try check(count == ([0, 4].contains(index) ? 0 : 1), "wrong paste style")
                if let item = composer.attachments.items.first {
                    try check((item.previewURL != nil) == (index == 3), "expected local preview for 1000 lines")
                }
                try check(composer.attachments.composed(input.string) == prefix + sample + "末", "lost original neighbors")
                input.keyDown(with: key(36, "\r"))
                try await wait {
                    desktop.active?.id != last && desktop.active?.state == .completed && desktop.canSend &&
                    input.string.isEmpty && composer.attachments.items.isEmpty
                }
            }
        }
        try await submitAll(editor, session, false)
        guard let owner = session.selection else { throw InspectionFailure("no paste parent") }
        try await wait { client.sideQuestions.loaded == owner }
        body.aside.overview()
        body.aside.new.perform?()
        try await wait { body.aside.topics.first?.session.canSend == true }
        let topic = body.aside.topics[0]
        try await submitAll(topic.editor, topic.session, true)
        body.aside.close()
        try check(owner == session.selection && body.aside.topics.count == 1, "side paste changed parent")
        return [owner, topic.id]
    }
}

extension InputJourney {
    func selectImages(_ names: [String]) async throws {
        let files = names.map { root.appendingPathComponent($0) }
        editor.addFiles(files)
        try await wait { editor.attachments.items.count == names.count && editor.attachments.images.count == names.count }
        try check(editor.attachments.items.map(\.name) == files.map(\.lastPathComponent), "lost selected image name")
    }

    func titles() async throws -> Any {
        try await wait { session.canSend }
        try write(values[0])
        try await selectImages(["first/同名.png", "first/原图.png"])
        submit()
        try await wait { session.active?.state == .running && editor.interruptible && editor.input.string.isEmpty }
        guard let first = session.selection else { throw InspectionFailure("no image owner") }
        try write(values[1])
        try await selectImages(["second/同名.png", "second/副本.png"])
        submit()
        try await wait { !body.outbox.busy && body.outbox.items.count == 1 }
        try signal("held")
        try await wait { session.active?.state == .completed && session.canSend && session.snapshot.items.count == 4 }
        for text in values.dropFirst(2) {
            let previous = session.active?.id
            try write(text)
            submit()
            try await wait { session.canSend && session.active?.state == .completed && session.active?.id != previous }
        }
        try await session.select(nil)
        try await wait { session.canSend && editor.input.string.isEmpty }
        try write(values[1])
        try await selectImages(["third/副本.png"])
        submit()
        try await wait { session.canSend && session.active?.state == .completed && client.transcript.lines.first?.images.count == 1 }
        guard let second = session.selection, first != second else { throw InspectionFailure("duplicate conversation") }
        return [first, second]
    }

    func coldTitles() async throws -> Any {
        var observed = [[[String]]]()
        for (i, id) in values.enumerated() {
            try await session.select(id)
            try await wait { session.historyReady && session.selection == id && client.transcript.lines.count >= 2 }
            if i == 0 {
                try check(client.transcript.lines.count > 12 && client.transcript.canReadMore, "short archived history")
                try check(!client.transcript.lines[0].text.contains("不可用"), "unloaded image reported unavailable")
                body.transcript.onEarlier?()
            }
            try await wait { client.transcript.lines.first?.images.isEmpty == false }
            let records = client.transcript.lines.filter { $0.role == "user" && !$0.images.isEmpty }
            let files = [["first/同名.png", "first/原图.png"], ["second/同名.png", "second/副本.png"]]
            let expected = i == 0 ? files : [[i == 1 ? "third/副本.png" : "second/同名.png"]]
            try check(records.count == expected.count, "incorrect number of image turns")
            for (turn, paths) in zip(records, expected) {
                let originals = try paths.map { try Data(contentsOf: root.appendingPathComponent($0)) }
                try check(turn.images == originals, "image bytes or order changed")
                try check(!turn.text.contains("不可用"), "stored image reported missing")
            }
            if i == 2, let turn = records.first {
                let preferences = client.defaults
                let stale: [[String: Any]] = [["conversation": id, "entry": turn.id, "names": ["过期标注.png"]]]
                preferences.set(try JSONSerialization.data(withJSONObject: stale), forKey: "desktop.imageTitles")
                defer { preferences.removeObject(forKey: "desktop.imageTitles") }
                client.transcript.restoreTitles(preferences)
                client.transcript.render(session, in: body.transcript)
                let current = client.transcript.lines.first { $0.id == turn.id }
                try check(current?.imageNames.isEmpty == true, "applied an old transcript name without an image key")
            }
            observed.append(records.map(\.imageNames))
        }
        return observed
    }
}

extension InputJourney {
    func pasteInline(_ text: String, raw: Bool = false) throws {
        let clip = NSPasteboard.withUniqueName()
        defer { clip.releaseGlobally() }
        client.window.makeFirstResponder(editor.input)
        try check(clip.setString(text, forType: .string) && editor.input.receivePaste?(clip, raw) == true,
                  "inline paste lost")
    }

    func sigils() async throws -> Any {
        let input = editor.input
        try await wait { session.canSend && editor.modelReady && body.state.service?.workspace != nil }
        for value in values.prefix(4) {
            body.error.present(nil)
            try write(value)
            submit()
            try check(!body.error.isHidden && body.error.toolTip?.contains("未授权") == true &&
                      input.string == value && session.active == nil, "typed interpreter instruction accepted")
            editor.replace("")
        }
        var sent = [String](), ids = [String]()
        for (i, value) in values.enumerated() {
            let last = session.active?.id
            try await wait { session.canSend && input.string.isEmpty && editor.modelReady }
            if i == 4 { try write(value) }
            else { try pasteInline(value, raw: i % 2 == 1) }
            try check(input.string == value && input.chipRanges().isEmpty &&
                      editor.attachments.visibleItems.isEmpty, "literal prefix changed the visible text")
            sent.append(input.string)
            submit()
            try await wait { session.active?.id != last && session.active?.state == .completed && input.string.isEmpty }
            ids.append(session.active!.id)
            try check(client.transcript.lines.dropLast().last?.text == value, "literal prefix lost in history")
        }
        return [sent, ids]
    }
}

extension InputJourney {
    struct PairStep: Decodable {
        let text: [String], images: [Int], marker: String
        let paste: Bool?, queued: Bool?, revision: String?, local: Bool?
    }

    func pairedInput(_ data: Data) async throws -> Any {
        let steps = try JSONDecoder().decode([PairStep].self, from: data)
        let input = editor.input, shelf = editor.attachments, queue = body.outbox
        func append(_ text: String, to field: Composer) {
            if text.isEmpty { return }
            let area = field.input
            area.insertText(text, replacementRange: area.selectedRange())
        }
        var drafts = [String](), runs = [String](), local = false
        for (index, step) in steps.enumerated() {
            let queued = step.queued == true
            try await wait {
                input.isEditable && editor.modelReady && input.string.isEmpty && !queue.busy &&
                    (queued ? editor.interruptible && received("hold-\(index)") : session.canSend)
            }
            client.window.makeFirstResponder(input)
            let last = session.active?.id
            if step.paste == true {
                try pasteInline(step.text[0])
                if step.text.count > 1 {
                    try check(shelf.visibleItems.first?.text == step.text[0], "large paste lost")
                    append(step.text[1], to: editor)
                }
            } else {
                append(step.text[0], to: editor)
                for (position, number) in step.images.enumerated() {
                    let file = root.appendingPathComponent("clips/\(number)/repeat name.png")
                    let invalid = file.deletingLastPathComponent().appendingPathComponent("missing.png")
                    editor.addFiles([file, invalid])
                    await editor.pendingRead?.value
                    try check(shelf.failed && shelf.images.count == position + 1, "wrong dragged image")
                    shelf.removeFailed()
                    append(step.text[position + 1], to: editor)
                }
            }
            if let range = input.string.range(of: step.marker) {
                drafts.append(String(input.string[range]))
            } else if let bytes = shelf.images.first?.data, let bitmap = NSBitmapImageRep(data: bytes) {
                drafts.append("\(bitmap.pixelsWide)x\(bitmap.pixelsHigh)")
            } else { throw InspectionFailure("missing submitted token") }
            if step.local == true {
                try await wait { body.completions.rows.contains { $0.value == "/usage" } }
                submit()
                try await wait { body.status.usage.isPresented && input.string.isEmpty }
                try check(session.active?.id == last, "local command leaked")
                body.status.closeUsage()
                local = true
                continue
            }
            if !body.completions.isHidden {
                _ = body.handle(key(53, ""))
                try check(body.completions.isHidden, "unconfirmed menu")
            }
            let source = shelf.composed(input.string)
            submit()
            if queued {
                try await wait { !queue.busy && queue.items.count == 1 && input.string.isEmpty }
                let item = queue.items[0]
                try check(item.mode == .followUp && item.text == source && session.active?.id == last, "wrong queue entry")
                if let revision = step.revision {
                    queue.edit(item.id)
                    guard let field = queue.draft else { throw InspectionFailure("queue editor missing") }
                    try check(field.attachments.items.compactMap(\.queuedImage).count == step.images.count,
                              "queue lost image handles")
                    field.input.setSelectedRange(.init(location: field.input.string.utf16.count, length: 0))
                    append(revision, to: field)
                    field.input.keyDown(with: key(36, "\r"))
                    try await wait { queue.draft == nil && !queue.busy && queue.items.first?.text == source + revision }
                    try check(queue.items[0].id == item.id && queue.items[0].chips?.compactMap(\.imageKey) ==
                              item.chips?.compactMap(\.imageKey), "queue replaced adjacent image")
                }
                try signal("release-\(index)", item.id)
            }
            let hosting = index + 1 < steps.count && steps[index + 1].queued == true
            if hosting {
                try await wait { session.active?.id != last && session.active?.state == .running }
            } else {
                try await wait { session.active?.id != last && session.active?.state == .completed && session.canSend }
                try await wait { client.transcript.lines.filter { $0.role == "assistant" }.count == runs.count + 1 }
            }
            guard let id = session.active?.id else { throw InspectionFailure("missing submitted run") }
            runs.append(id)
        }
        let events = client.transcript.lines.filter { $0.role == "assistant" }.map(\.text)
        return ["pid": ProcessInfo.processInfo.processIdentifier, "drafts": drafts, "replies": events,
                "runs": runs, "local": local, "selection": session.selection ?? ""] as [String: Any]
    }
}

extension InputJourney {
    func commands() async throws -> Any {
        let panel = body.completions, input = editor.input
        var ids = [String]()
        try await wait { session.canSend && session.selection == nil && editor.modelReady }
        func choose(_ name: String, _ arguments: String, mouse: Bool) async throws {
            let previous = session.active?.id
            try write(name)
            try await wait { panel.rows.contains { $0.value == name } }
            guard let index = panel.rows.firstIndex(where: { $0.value == name }), !panel.rows[index].disabled else {
                throw InspectionFailure("missing active SDK command")
            }
            if mouse { panel.select(index, execute: false) }
            else { try check(index == 0 && panel.handle(key(48, "\t")), "tab did not accept command") }
            try check(input.string == name + " " && session.active?.id == previous, "completion sent twice")
            input.insertText(arguments, replacementRange: input.selectedRange())
            submit()
            try await wait {
                session.active?.id != previous && session.active?.state == .completed &&
                    session.canSend && input.string.isEmpty && client.transcript.lines.last?.role == "assistant"
            }
            ids.append(session.active!.id)
        }
        try await choose("/firstcommand", values[0], mouse: false)
        try write("/usage")
        submit()
        try await wait { body.status.usage.isPresented && input.string.isEmpty }
        try check(session.active?.id == ids.first, "usage created run")
        body.status.closeUsage()
        try write("/firstcommand")
        try await wait { panel.rows.first?.value == "/firstcommand" }
        let oldList = panel.list.rootView
        try signal("menu-visible")
        try await wait { received("renamed") }
        editor.replace("")
        try write("/")
        try await wait { panel.rows.contains { $0.value == "/secondcommand" } }
        try check(!panel.rows.contains { $0.value == "/firstcommand" }, "old menu survived reload")
        oldList.action(0, true)
        try check(input.string == "/" && session.active?.id == ids.first, "stale command was applied")
        editor.replace("")
        try await choose("/secondcommand", values[1], mouse: true)
        try await choose("/skill:native-demo", values[2], mouse: false)
        try check(client.transcript.lines.filter { $0.role == "user" }.last?.text ==
                  "/skill:native-demo " + values[2], "skill leaked model-only expansion")
        return [session.selection ?? "", ids] as [Any]
    }
}

extension InputJourney {
    func retryAfterStop() async throws -> Any {
        try await session.select("interrupt")
        try await wait { session.canSend && editor.input.isEditable && editor.input.string.isEmpty }
        try write(values[0])
        submit()
        try await wait { editor.interruptible && !session.streaming.isEmpty && editor.input.string.isEmpty }
        guard let active = session.active else { throw InspectionFailure("no running owner") }
        try write("/usage")
        submit()
        try await wait { body.status.usage.isPresented && editor.input.string.isEmpty }
        try check(body.outbox.items.isEmpty && session.active?.id == active.id && session.active?.state == .running,
                  "usage disturbed the stream")
        body.status.closeUsage()
        try write("主线草稿")
        let start = ContinuousClock.now
        editor.send.perform?()
        try await wait { session.active?.state == .cancelled }
        let elapsed = start.duration(to: .now)
        try check(elapsed < .seconds(1) && session.active?.id == active.id && editor.input.string == "主线草稿",
                  "slow interruption or draft lost")
        try check(!body.outbox.handle(key(96, "")), "cancel became retriable")
        try await session.select("failed")
        try await wait { session.active?.state == .failed && editor.input.isEditable && editor.input.string.isEmpty }
        try check(session.active?.id == values[1], "failure changed after switch")
        try write("重试草稿")
        try check(body.handle(key(96, "")), "F5 missing for known failure")
        _ = body.handle(key(96, "", repeated: true))
        _ = body.handle(key(15, "r", .option))
        try await wait { session.active?.state == .completed && session.canSend && !body.outbox.busy }
        guard let retried = session.active else { throw InspectionFailure("retry disappeared") }
        try check(retried.id != values[1] && editor.input.string == "重试草稿", "retry replaced existing intent")
        try await session.select("interrupt")
        try await wait { session.active?.state == .cancelled && editor.input.string == "主线草稿" }
        return [active.id, retried.id]
    }
}

extension InputJourney {
    func cancelReview() async throws -> Any {
        try await session.select("a")
        try await wait { session.access == .edit && session.canSend && editor.modelReady }
        let before = session.snapshot.items.map(\.id), original = session.active?.id
        try write(values[0])
        let entered = editor.input.string
        submit()
        try await wait { session.active?.id != original && session.active?.state.inFlight == false && session.canSend }
        guard let run = session.active else { throw InspectionFailure("missing cancellation receipt") }
        try check(run.state == .cancelled && session.snapshot.items.map(\.id) == before && editor.input.string.isEmpty,
                  "cancelled review produced history or failed")
        return ["pid": ProcessInfo.processInfo.processIdentifier, "input": entered, "state": run.state.rawValue]
    }
}
