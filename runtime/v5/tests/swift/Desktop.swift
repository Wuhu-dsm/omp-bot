import CryptoKit
import Foundation
import OmpClient

@MainActor
func attachmentPolicy(_ root: URL) -> [String: Any] {
    let samples = [99, 100, 999, 1000].map { String(repeating: "行\r\n", count: $0) }
        + [1000, 1001].map { String(repeating: "👩🏽‍💻", count: $0) }
    let note = DraftAttachment(id: 1, name: "私有 文件/样本 A.md", text: "甲\n乙\n")
    let local = DesktopDefaults(root: root), titles = ImageTitles()
    local.set(Data(#"[{"conversation":"A","entry":"old","names":["旧图.png"]}]"#.utf8),
              forKey: "desktop.imageTitles")
    titles.restore(local)
    func upload(_ i: Int) -> PromptChip {
        PromptChip(range: NSRange(location: 0, length: 0), label: "〔图片 #\(i + 1)〕", imageIndex: i, imageKey: UUID())
    }
    let original = [upload(0), upload(1)], fresh = [upload(0)]
    titles.record(["原图 1.png", "原图 2.png"], conversation: "A", chips: original)
    titles.record(["重放.png"], conversation: "A", chips: original)
    titles.record(["另一个.png"], conversation: "B", chips: original)
    titles.record(["新标题.png"], conversation: "A", chips: fresh)
    let restored = ImageTitles(), reopened = DesktopDefaults(root: root)
    restored.restore(reopened)
    return ["styles": samples.map { PasteStyle.classify($0).rawValue },
            "caption": note.caption,
            "a": restored.names(conversation: "A", entry: "first", chips: original),
            "b": restored.names(conversation: "B", entry: "first", chips: original),
            "repeat": restored.names(conversation: "A", entry: "later", chips: fresh),
            "new": restored.names(conversation: "A", entry: "first", chips: [upload(0)]),
            "legacy": restored.names(conversation: "A", entry: "old", chips: []),
            "unknown": restored.names(conversation: "A", entry: "legacy", chips: [])]
}

@MainActor
func documentPolicy(_ root: URL) throws -> [String: Any] {
    let folder = root.appendingPathComponent("隔离 文件", isDirectory: true)
    let file = folder.appendingPathComponent("同名 文档.txt")
    let another = root.appendingPathComponent("别处", isDirectory: true).appendingPathComponent(file.lastPathComponent)
    let a = SelectedDocument(file, group: UUID()), b = SelectedDocument(another, group: UUID())
    let shelf = AttachmentShelf()
    let first = shelf.capsule("甲\r\n乙\n", local: true, document: a, at: 0)
    shelf.items = [first]
    let second = shelf.capsule("甲\r乙\u{2028}丙", local: true, document: b, at: first.token.utf16.count)
    shelf.items.append(second)
    let sibling = a.url.deletingLastPathComponent().appendingPathComponent(another.lastPathComponent)
    let composition = shelf.composition(first.token + second.token)
    let sample: [String: Any] = [
        "version": "v1", "id": "e1", "conversation": "c", "role": "toolResult", "canSelect": false,
        "text": "同名 文档.txt", "tool": ["name": "read", "call": "call-test", "isError": false] as [String: Any]
    ]
    let tool = try JSONDecoder().decode(Entry.self, from: JSONSerialization.data(withJSONObject: sample))
    let resource = URL(string: "tool://call-test/")!.appendingPathComponent(file.lastPathComponent)
    let checks = [a.url != b.url, a.url.host != b.url.host, !a.url.absoluteString.contains("文档"),
                  a.matches(sibling), !b.matches(sibling), !a.matches(file), !a.matches(resource),
                  shelf.selectedDocument(a.url)?.id == first.id, shelf.selectedDocument(b.url)?.id == second.id,
                  shelf.selectedDocument(resource) == nil, tool.tool?.call == "call-test", tool.text == file.lastPathComponent]
    shelf.items.removeFirst()
    return ["checks": checks, "lines": [first.caption, second.caption], "text": composition.text,
            "expired": shelf.selectedDocument(a.url) == nil && shelf.selectedDocument(b.url)?.id == second.id]
}

enum Failure: Error { case timeout(Int), unexpected, missing, mismatch(String) }

@main @MainActor
struct Desktop {
    static func until(line: Int = #line, _ check: () -> Bool) async throws {
        let end = ContinuousClock.now.advanced(by: .seconds(15))
        while !check() {
            if ContinuousClock.now >= end { throw Failure.timeout(line) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    static func emit(_ result: [String: Any]) throws {
        var data = try JSONSerialization.data(withJSONObject: result)
        data.append(10)
        try FileHandle.standardOutput.write(contentsOf: data)
    }

    static func wire(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        var events = [String]()
        var checks = [Bool]()
        client.onEvent = { event in
            switch event {
            case .approval(let prompt):
                events.append("ask:" + prompt.token + ":" + prompt.description)
                let start = ContinuousClock.now
                checks = [499, 500].map { prompt.canApprove(visibleSince: start, now: start.advanced(by: .milliseconds($0))) }
            case .delta(let id, _, let text): events.append(id + ":" + text)
            case .changed(let run): events.append(run.id + ":" + run.state.rawValue)
            case .closed(_, let token): events.append("closed:" + token)
            case .rejected(let token): events.append("rejected:" + token)
            case .disconnected: events.append("offline")
            case .access, .stopping, .revision, .tool: break
            }
        }
        async let pending = client.submit("hello", conversation: "a", request: "request-a")
        async let conflict = client.run("unknown")
        let accepted = try await pending
        do { _ = try await conflict; throw Failure.unexpected }
        catch ClientError.service("request_conflict") { events.append("conflict") }
        let first = Task { try await client.run("x") }
        let second = Task { try await client.run("y") }
        var interrupted = 0
        for call in [first, second] {
            do { _ = try await call.value; throw Failure.unexpected }
            catch ClientError.invalidFrame { interrupted += 1 }
        }
        try emit(["epoch": client.epoch, "events": events, "receipt": accepted.state.rawValue,
                  "duplicate": accepted.duplicate as Any, "checks": checks, "interrupted": interrupted])
    }

    static func stale(_ root: URL) async throws {
        let session = DesktopSession()
        var snippets = Set<String>()
        var snapshots = Set<String>()
        session.onChange = {
            if !session.streaming.isEmpty { snippets.insert(session.streaming) }
            if let id = session.snapshot.items.last?.id { snapshots.insert(id) }
        }
        try await session.connect(root: root)
        let old = Task { try await session.select("a") }
        try await until { session.conversations.contains { $0.conversation == "marker" } }
        guard session.streaming == "示例" else { throw Failure.mismatch("lost delta while acquiring edit access") }
        try await session.select("b")
        try await session.select("a")
        try await old.value
        try await until { !snippets.isEmpty }
        guard snippets == ["示例"], session.snapshot.version == "new" else { throw Failure.unexpected }
        try await session.select("b")
        guard session.streaming.isEmpty, snippets == ["示例"] else { throw Failure.mismatch("B received A's reply") }
        try await session.select("a")
        guard session.streaming == "示例后台" else { throw Failure.mismatch("lost background delta on return") }
        try await session.refreshService()
        try await until { session.streaming == "示例后台回来" }
        try await session.refreshService()
        try await until { session.snapshot.items.last?.id == "recovered" }
        guard session.streaming.isEmpty else { throw Failure.mismatch("gap retained unconfirmed text") }
        let latest = session.snapshot.items.last?.text
        try await session.refreshService()
        try await until { session.active?.state == .completed && !session.loading }
        guard session.snapshot.version == "finished", session.canSend else { throw Failure.unexpected }
        do { try await session.refresh(); throw Failure.unexpected }
        catch ClientError.service("stale_version") {}
        guard session.snapshot.version == "finished", !session.canSend else { throw Failure.unexpected }
        try await session.select("review")
        try await session.inspect("lost")
        guard session.review != nil else { throw Failure.unexpected }
        try await until { session.review == nil }
        guard !session.canSend else { throw Failure.unexpected }
        do { try await session.resolve(.abandon); throw Failure.unexpected }
        catch ClientError.expired {}
        try await session.inspect("lost")
        guard session.review?.id == "lost" else { throw Failure.unexpected }
        try await session.select("lock")
        guard session.review == nil else { throw Failure.unexpected }
        var locks = [session.canSend]
        try await session.refreshService()
        try await until { session.access == .locked }
        locks.append(session.canSend)
        do { try await session.submit("forbidden"); throw Failure.unexpected }
        catch ClientError.readOnly {}
        try await session.select("lock")
        locks.append(session.canSend)
        do { try await session.refreshService(); throw Failure.mismatch("refresh succeeded before invalid access frame") }
        catch ClientError.invalidFrame {}
        try await until { !session.connected }
        do { try await session.submit("disabled"); throw Failure.unexpected }
        catch ClientError.disconnected {
            try emit(["latest": latest as Any, "locks": locks, "selection": session.selection as Any,
                      "snapshots": snapshots.sorted(), "fragments": snippets.sorted(), "send": session.canSend])
        }
    }

    static func browse(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        let names = session.conversations.map(\.conversation)
        let selecting = Task { try await session.select("a") }
        try await until { session.access == .locked }
        guard !session.canSend else { throw Failure.mismatch("granted revoked access") }
        try await session.refreshService() // Release the held focus reply.
        try await selecting.value
        guard session.access == .locked, !session.canSend, session.snapshot.version == "current" else {
            throw Failure.mismatch("focus reply lost the access revocation or discarded the read-only page")
        }
        let delayed = Task { try await session.history() }
        try await until { session.conversations.contains { $0.conversation == "marker" } }
        let selectingB = Task { try await session.select("b") }
        try await until { session.active?.id == "b-finished" }
        try await session.refreshService() // Drain messages while B still has edit access but no focus reply.
        guard session.access == .edit, session.loading, !session.historyReady, !session.canSend else {
            throw Failure.mismatch("terminal event bypassed pending focus")
        }
        try await session.refreshService()
        try await selectingB.value
        guard session.active?.id == "b-finished", session.snapshot.version == "current", session.canSend else {
            throw Failure.mismatch("lost terminal update after focus")
        }
        try await session.select("a")
        do { _ = try await delayed.value; throw Failure.unexpected }
        catch ClientError.staleSelection {}
        do { _ = try await session.branches(); throw Failure.unexpected }
        catch ClientError.service("stale_version") {}
        let none = try await session.search("absent")
        do { _ = try await session.history(); throw Failure.unexpected }
        catch ClientError.service("read_busy") {}
        do { _ = try await session.history(); throw Failure.unexpected }
        catch ClientError.service("history_unavailable") {}
        for version in ["current", "current", "added"] {
            if version == "added" { try await session.refreshAppendedHistory() }
            do { try await session.refreshAppendedHistory(); throw Failure.mismatch("accepted replacement or rollback") }
            catch ClientError.service("stale_version") {}
            guard session.snapshot.version == version else { throw Failure.unexpected }
        }
        try emit(["names": names, "hits": none.items.count, "send": session.canSend])
        session.disconnect()
    }

    static func broken(_ root: URL) async throws {
        let connection = try await Connection.open(root: root)
        var bad = [String]()
        let history = try await connection.history("x")
        for row in history.items {
            do { _ = try await connection.resource(row); throw Failure.unexpected }
            catch ClientError.invalidFrame { bad.append(row.id) }
        }
        try emit(["bad": bad])
    }

    static func live(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        var streamed = false
        session.onChange = { [weak session] in
            if session?.streaming.contains("REPLY_V5_ALPHA") == true { streamed = true }
        }
        let first = try await session.submit("V5_ALPHA")
        try await until { session.active?.state == .completed && session.snapshot.items.count == 2 }
        guard streamed else { throw Failure.missing }
        let original = session.snapshot.items.map(\.id)
        try await session.select("neighbor")
        try await session.submit("V5_BETA")
        try await until { session.active?.state == .completed && session.snapshot.items.count == 2 }
        try await session.select(first.conversation)
        session.disconnect()
        try await session.connect(root: root)
        guard session.active?.id == first.id, session.snapshot.items.map(\.id) == original else { throw Failure.unexpected }
        try await session.refreshService()
        guard session.service?.running == true else { throw Failure.missing }
        let beforeIdle = session.connectedEpoch
        let priorVersion = session.snapshot.version
        while session.service?.running == true {
            try await Task.sleep(for: .milliseconds(80))
            try await session.refreshService()
        }
        guard session.service?.running == false, session.connectedEpoch == beforeIdle else { throw Failure.unexpected }
        try await until { !session.loading }
        let cold = try await session.history()
        guard let priorVersion, cold.version == priorVersion, session.snapshot.version == priorVersion
        else { throw Failure.mismatch("idle release changed the confirmed version") }
        guard cold.items.map(\.id) == original, session.canSend, let client = session.connection
        else { throw Failure.unexpected }
        let additional = try await session.submit("V5_MORE")
        try await until { session.active?.state == .completed && session.snapshot.items.count == 4 }
        guard session.snapshot.version != priorVersion else { throw Failure.unexpected }
        do {
            _ = try await client.submit("STALE", conversation: first.conversation, request: "old", version: priorVersion)
            throw Failure.unexpected
        } catch ClientError.service("stale_version") {}
        try emit(["first": first.id, "follow": additional.id, "conversation": first.conversation,
                  "messages": session.snapshot.items.map(\.text), "ids": session.snapshot.items.map(\.id)])
        session.disconnect()
    }

    static func approve(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("tools")
        try await session.submit("V5_READ41")
        try await until { session.approval != nil }
        let old = session.approval!.token
        session.approvalVisible(old)
        try await until { session.canApprove }
        try await session.select("tools")
        guard session.approval?.token == old, session.canApprove else {
            throw Failure.mismatch("reselection dropped a visible approval")
        }
        try await session.select("other")
        try await session.select("tools")
        try await until { session.approval != nil }
        let fresh = session.approval!.token
        guard !session.canApprove, old != fresh else { throw Failure.unexpected }
        session.approvalVisible(fresh)
        do { try await session.answer(.once, token: old); throw Failure.unexpected }
        catch ClientError.expired {}
        do { try await session.answer(.once, token: fresh); throw Failure.unexpected }
        catch ClientError.approvalGuard {}
        try await session.answer(.deny, token: fresh)
        try await until { session.active?.state == .completed && session.snapshot.items.last?.text.contains("FINISH_V5_READ41") == true }
        try await session.submit("V5_READ42")
        try await until { session.approval != nil }
        let third = session.approval!.token
        session.approvalVisible(third)
        try await until { session.canApprove }
        let other = DesktopSession()
        try await other.connect(root: root)
        try await other.select("tools")
        guard other.access == .observe, other.approval == nil else { throw Failure.unexpected }
        try await other.takeover()
        try await until { session.access == .observe && session.approval == nil && other.approval != nil }
        do { try await session.answer(.once, token: third); throw Failure.unexpected }
        catch ClientError.expired {}
        do { try await session.submit("V5_FORBIDDEN"); throw Failure.unexpected }
        catch ClientError.readOnly {}
        let fourth = other.approval!.token
        other.approvalVisible(fourth)
        guard !other.canApprove, fourth != third else { throw Failure.unexpected }
        try await until { other.canApprove }
        try await other.answer(.once, token: fourth)
        try await until { other.active?.state.inFlight == false }
        guard other.active?.state == .completed, other.approval == nil else { throw Failure.unexpected }
        try emit(["rotated": old != fresh && third != fourth, "access": session.access.rawValue,
                  "visible": other.canApprove, "frozen": !other.connected])
        other.disconnect()
        session.disconnect()
    }

    static func resolve(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        var results = [String]()
        for (index, action) in [ReviewAction.confirm, .abandon, .retry].enumerated() {
            let name = action.rawValue
            try await session.select(name)
            guard let task = session.active, task.state == .uncertain, !session.canSend else { throw Failure.missing }
            do { try await session.submit("must-not-send"); throw Failure.unexpected }
            catch ClientError.busy {}
            try await session.inspect(task.id)
            guard let ticket = session.review, ticket.conversation == name, !ticket.hasCompletionEvidence,
                  ticket.input == "V5_HOLD\(51 + index)", ticket.canRetry, ticket.replayMayRepeatEffects else { throw Failure.unexpected }
            if action == .retry {
                do { try await session.resolve(action); throw Failure.unexpected }
                catch ClientError.acknowledgementRequired {}
            }
            if action == .confirm {
                do { try await session.resolve(action); throw Failure.unexpected }
                catch ClientError.disconnected {}
                try await session.connect(root: root)
                try await session.repeatResolution()
            } else {
                try await session.resolve(action, acceptReplayRisk: action == .retry)
            }
            let updated = try await session.connection!.run(task.id)
            guard updated.id == task.id, updated.state != .uncertain else { throw Failure.unexpected }
            results.append(task.id)
        }
        try emit(["resolved": results])
        session.disconnect()
    }

    static func archive(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("compact")
        let tail = session.snapshot
        var cursor: String?
        var rows = [Entry]()
        repeat {
            let page = try await session.history(cursor: cursor, limit: 2)
            guard page.version == tail.version else { throw Failure.unexpected }
            rows.insert(contentsOf: page.items, at: 0)
            cursor = page.next
        } while cursor != nil
        try await session.select("rich")
        let rich = try await session.history()
        let search = try await session.connection!.search("needleprobe")
        let branches = try await session.branches()
        guard let tool = rich.items.first(where: { $0.role == "toolResult" }),
              let media = rich.items.first(where: { $0.text.contains("ATTACHED_MARK") })
        else { throw Failure.missing }
        let detail = try await session.resource(tool)
        struct Body: Decodable { let text: String }
        let body = try JSONDecoder().decode(Body.self, from: detail.data)
        let textHash = SHA256.hash(data: Data(body.text.utf8)).map { String(format: "%02x", $0) }.joined()
        var attachments = [String]()
        for index in 0...2 {
            let resource = try await session.resource(media, attachment: index)
            attachments.append(resource.sha256)
        }
        try emit(["ids": rows.map(\.id), "textHash": textHash, "attachments": attachments,
                  "hits": search.items.map { $0.conversation + "/" + $0.role }.sorted(), "branches": branches.items.map(\.id)])
        session.disconnect()
    }

    static func lost(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("lost")
        do { try await session.submit("V5_LOST", request: "intent"); throw Failure.unexpected }
        catch ClientError.disconnected {}
        try await session.connect(root: root)
        try await until { session.active?.state == .completed && session.canSend }
        let client = session.connection!
        let copy = try await client.submit("V5_LOST", conversation: "lost", request: "intent")
        do { _ = try await client.submit("changed", conversation: "lost", request: "intent"); throw Failure.unexpected }
        catch ClientError.service("request_conflict") {}
        try emit(["id": session.active!.id, "copy": copy.id, "duplicate": copy.duplicate as Any])
        session.disconnect()
    }

    static func close(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("kept")
        let first = try await session.submit("V5_HOLD77")
        try await until { session.streaming == "REPLY_V5_HOLD77" }
        let next = try await session.connection!.submit("V5_AFTER77", conversation: "kept", request: "after")
        session.disconnect()
        try emit(["first": first.id, "next": next.id, "queued": next.state == .queued])
    }

    static func reopen(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("kept")
        try emit(["id": session.active?.id as Any, "ready": session.canSend,
                  "messages": session.snapshot.items.map(\.text)])
        session.disconnect()
    }

    static func branch(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        try await session.select("rich")
        let client = session.connection!
        let initial = session.snapshot
        let branches = try await session.branches()
        guard let side = branches.items.first(where: { $0.text.contains("SIDE_ONLY") }),
              let version = initial.version, side.canSelect, side.active == false else { throw Failure.missing }
        let preview = try await session.history(leaf: side.id)
        guard preview.items.last?.id == side.id, try await client.snapshot("rich") == initial else { throw Failure.unexpected }
        let move = try await client.checkout(conversation: "rich", target: side.id, version: version, request: "checkout")
        try await until { session.active?.id == move.id && session.canSend && session.snapshot.version != version }
        guard session.active?.state == .completed else { throw Failure.unexpected }
        let next = try await session.submit("V5_AFTERBRANCH")
        try await until { session.canSend && session.active?.id == next.id }
        try emit(["leaf": side.id, "reply": session.snapshot.items.last?.text as Any])
        session.disconnect()
    }

    static func cancel(_ root: URL) async throws {
        let session = DesktopSession()
        try await session.connect(root: root)
        let first = try await session.submit("V5_HOLD78")
        try await until { session.streaming == "REPLY_V5_HOLD78" }
        try await session.select(first.conversation)
        guard session.streaming == "REPLY_V5_HOLD78" else {
            throw Failure.mismatch("reselection discarded the current stream")
        }
        try await session.select(nil)
        guard session.streaming.isEmpty else { throw Failure.mismatch("stream leaked to a new chat") }
        try await session.select(first.conversation)
        guard session.streaming == "REPLY_V5_HOLD78" else { throw Failure.mismatch("lost stream on return") }
        let stop = ContinuousClock.now.advanced(by: .seconds(1))
        try await session.cancel(first.id)
        try await until { session.active?.state == .cancelled && session.canSend }
        guard ContinuousClock.now < stop else { throw Failure.timeout(#line) }
        let partial = session.snapshot.items.map(\.text)
        let next = try await session.submit("V5_AFTER78")
        try await until { session.active?.id == next.id && session.canSend }
        try emit(["partial": partial, "answer": session.snapshot.items.last?.text as Any])
        session.disconnect()
    }

    static func main() async {
        do {
            let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
            switch CommandLine.arguments[2] {
            case "preferences-local", "preferences-reopen", "preferences-protected":
                try localPreferences(root, CommandLine.arguments[2])
            case "providers": try await providerChecks(root, CommandLine.arguments[3], count: Int(CommandLine.arguments[4])!)
            case "sign-in": try await signInChecks(root, CommandLine.arguments[3])
            case "account-start", "account-override", "account-reopen", "account-signout":
                try await accountJourney(root, CommandLine.arguments[2])
            case "shortcuts-scope": try await shortcutScope(root)
            case "shortcuts-wait": try await delayedShortcut(root)
            case "shortcuts-native", "shortcuts-reopen", "shortcuts-read":
                try await nativeShortcuts(root, CommandLine.arguments[2])
            case "input-document-policy": try emit(documentPolicy(root))
            case "attachment-policy": try emit(attachmentPolicy(root))
            case "unsafe":
                do { _ = try await Connection.open(root: root); throw Failure.unexpected }
                catch ClientError.unsafeProfile { try emit(["unsafe": true]) }
            case "command-catalog":
                let idle = CommandMenu(predictable: false, sentences: false)
                let live = CommandMenu(predictable: true, sentences: false)
                try emit(["icon": CommandMenu.iconSize, "row": CommandMenu.rowHeight,
                          "menu": live.matching("/").map(\.value),
                          "children": (live.matching("/usage ") + live.matching("/prediction ")).map(\.value),
                          "denied": idle.matching("/prediction").filter(\.disabled).map(\.value),
                          "side": idle.matching("/b").map(\.value), "sideIcon": idle.matching("/btw").first?.icon ?? "",
                          "sideHint": idle.matching("/btw").first?.detail ?? "",
                          "titles": live.matching("/").prefix(2).map(\.title) + live.matching("/usage ").map(\.title),
                          "usage": idle.matching("/usage ").map(\.icon), "prediction": live.matching("/prediction").map(\.icon),
                          "idle": idle.matching("/").filter(\.disabled).map(\.value),
                          "running": live.matching("/").filter(\.disabled).map(\.value)])
            case "reader-paths":
                let samples = ["doc.md", "文档.html", "../bad.md", "%2e%2e%2fbad.md", "%252e%252e%252fbad.md",
                               "//other/file", "https://other/path", "local://named/doc", "javascript:bad()", "file:///doc"]
                let origin = URL(string: "local://mine/docs/source.html")!
                try emit(["allowed": samples.filter { PreviewPolicy.relative($0, to: origin) }])
            case "reader-visible":
                let text = NSMutableAttributedString(string: "FiLe 👨‍👩‍👧\n\u{200b}\n**file**\n无关")
                text.addAttribute(NSAttributedString.Key("NSLink"), value: "https://example.org/secret",
                                  range: NSRange(location: 0, length: 4))
                try emit(["visible": ReadingText.matches(text, query: "file"), "hidden": ReadingText.matches(text, query: "secret")])
            case "named-secrets":
                let client = try await Connection.open(root: root)
                do {
                    let list = try await client.namedSecrets("a")
                    guard let item = list.items.first else { throw Failure.unexpected }
                    let ticket = try await client.stageNamedSecret(item, conversation: "a", revision: list.revision, action: .delegate)
                    let result = try await client.finishNamedSecret(ticket, confirm: true)
                    guard let ref = result.reference else { throw Failure.unexpected }
                    try emit(["title": ref.title, "grant": ref.grant])
                } catch ClientError.incompatible { try emit(["unavailable": true]) }
                catch ClientError.invalidFrame { try emit(["invalid": true]) }
                catch ClientError.readOnly { try emit(["forbidden": true]) }
            case "preferences-language": try await settingLanguage(root)
            case "preferences-pages": try await settingsPages(root)
            case "preferences-batch", "preferences-apply", "preferences-undo":
                try await settingBatch(root, CommandLine.arguments[2])
            case "preferences":
                let client = try await Connection.open(root: root)
                do {
                    let page = try await client.settings(tab: "model")
                    guard page.writable, page.items.count == 4,
                          page.items[0].effective == .flag(true), page.items[1].effective == .number(0.7),
                          page.items[2].effective == .option("high"), page.items[3].access == .readonly else {
                        throw Failure.unexpected
                    }
                    let ticket = try await client.stageSettings([SettingEdit(page.items[2].id, value: .option("low"))], revision: page.revision)
                    let cancelled = try await client.finishSetting(ticket, confirm: false)
                    let reset = try await client.stageSettings([SettingEdit(page.items[1].id, value: nil)], revision: cancelled.revision)
                    let changed = try await client.finishSetting(reset, confirm: true)
                    try emit(["key": ticket.edits[0].key, "cancelled": !cancelled.applied, "revision": changed.revision])
                } catch ClientError.incompatible { try emit(["unavailable": true]) }
                catch ClientError.invalidFrame { try emit(["invalid": true]) }
            case "model-center": try await modelCenter(root)
            case "models":
                let client = try await Connection.open(root: root)
                do {
                    let catalog = try await client.models("a")
                    guard let target = catalog.items.first(where: { $0.provider == "two" }) else { throw Failure.unexpected }
                    let chosen = try await client.chooseModel(target.id, effort: "low", conversation: "a")
                    try emit(["model": chosen.model, "effort": chosen.effort as Any,
                              "features": catalog.items.map { [$0.vision as Any, $0.tools as Any] }])
                } catch ClientError.incompatible { try emit(["unavailable": true]) }
            case "wire": try await wire(root)
            case "stale": try await stale(root)
            case "broken": try await broken(root)
            case "browse": try await browse(root)
            case "live": try await live(root)
            case "approve": try await approve(root)
            case "resolve": try await resolve(root)
            case "archive": try await archive(root)
            case "lost": try await lost(root)
            case "close": try await close(root)
            case "reopen": try await reopen(root)
            case "branch": try await branch(root)
            case "cancel": try await cancel(root)
            default: throw Failure.unexpected
            }
        } catch {
            FileHandle.standardError.write(Data("Swift client: \(error)\n".utf8))
            exit(2)
        }
    }
}
