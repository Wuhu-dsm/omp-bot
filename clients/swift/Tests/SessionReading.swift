import AppKit
import OmpClient

@MainActor
private func crossPage(_ transcript: TranscriptView, _ document: TranscriptDocument) throws -> [String] {
    let items = transcript.lines
    try check(items.count == 10000, "incomplete cold path")
    transcript.reveal(items[5000].id)
    let selected = items[4939...5051]
    guard let start = document.blocks.first(where: { $0.id == selected.first!.id && $0.kind == .body }),
          let end = document.blocks.last(where: { $0.id == selected.last!.id && $0.kind == .body })
    else { throw InspectionFailure("both selection ends must be present") }
    document.setSelectedRange(NSUnionRange(start.range, end.range))
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    try check(!document.writeSelection(to: board, type: .rtf) && board.string(forType: .rtf) == nil &&
              document.writeSelection(to: board, type: .string), "invalid pasteboard representation")
    guard let plain = board.string(forType: .string) else { throw InspectionFailure("missing plain text") }
    try check(!plain.contains("未展开的摘要") && !plain.contains("不可见地址") &&
              !plain.contains("\u{fffc}"), "hidden content reached copy")
    let copied = plain.components(separatedBy: "\n\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
    try check(copied == selected.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) },
              "gap, duplicate, or wrong ordering in cross-page selection")
    return copied
}

@MainActor
func inspectSessionReading(_ body: Workspace) async throws -> Any {
    var state = try ShellChecks.state()
    state.selected = "archive"
    state.rights = .edit
    body.update(state)
    body.editor.replace("保留草稿")
    body.window?.makeFirstResponder(body.editor.input)
    let selected = NSRange(location: 1, length: 2)
    body.editor.input.setSelectedRange(selected)
    let transcript = body.transcript
    var items = (0..<10000).map { i in
        TranscriptLine(id: "id\(i)", role: i.isMultiple(of: 2) ? "user" : "assistant",
                       text: "会话记录 \(i)", thinking: i == 4987 ? "未展开的摘要" : nil)
    }
    items[51] = .init(id: "id51", role: "assistant", text: "[索引测试网页](https://example.org/path)", thinking: nil)
    items[52] = .init(id: "id52", role: "assistant", text: "[索引测试资料](local://selected/guide.md)", thinking: nil)
    items[53] = .init(id: "id53", role: "toolResult", text: "索引测试结果", thinking: nil)
    items[54] = .init(id: "id54", role: "user", text: "索引测试提问", thinking: nil)
    transcript.render(items, conversation: state.selected, streamingID: nil)
    body.layoutSubtreeIfNeeded()
    let doc = try projectChild(transcript, TranscriptDocument.self)
    try check(doc.string.contains("会话记录 9999") && !doc.string.contains("会话记录 0\n"), "unbounded tail")
    transcript.reveal(items.first!.id)
    try check(doc.string.contains("会话记录 0") && !doc.string.contains("会话记录 9999"), "head unavailable")
    let copied = try crossPage(transcript, doc)
    body.openReadingSearch("未展开的摘要")
    guard let search = body.reading.search else { throw InspectionFailure("reading search unavailable") }
    try await wait { !search.busy }
    try check(search.results.isEmpty && search.scopes.segmentCount == 7, "matched a hidden summary")
    search.query("会话记录")
    search.query("索引测试")
    let expected = ["索引测试网页", "索引测试资料", "索引测试结果", "索引测试提问"]
    let matches = [expected, [expected[0], expected[1], expected[3]], [], [expected[0]],
                   [expected[1]], expected, [expected[3]]]
    var counts = [Int]()
    for i in matches.indices {
        search.scopes.select(i)
        try await wait { !search.busy }
        let actual = search.results.map(\.text)
        try check(actual == matches[i], "wrong search scope \(i) \(actual.prefix(5))")
        counts.append(actual.count)
    }
    try check(body.handle(key(125, "")) && transcript.readingID == "id54", "stale result selected")
    try check(body.handle(key(53, "")) && body.reading.search == nil &&
              body.editor.input.string == "保留草稿" && body.editor.input.selectedRange() == selected,
              "search lost editor state")
    transcript.hasEarlier = true
    body.reading.loadHistory = { throw ClientError.service("attachment_unavailable") }
    body.openReadingSearch("会话记录 9999")
    try await wait { !body.error.isHidden && body.reading.search?.busy == false }
    try check(transcript.lines == items && body.reading.search?.results.map(\.text) == ["会话记录 9999"],
              "missing resource cleared displayed lines")
    return ["first": copied.first!, "last": copied.last!, "count": copied.count, "scopes": counts] as [String: Any]
}

@MainActor
func sessionCold(_ root: URL, _ assets: URL) async throws -> Any {
    let defaults = DesktopDefaults(root: root)
    let appearance = try DesktopAppearance(directory: assets, defaults: defaults)
    let client = ChatWindow(look: appearance, root: root, defaults: defaults,
                            workspace: root.appendingPathComponent("workspace"), branch: "main", prepare: {})
    defer { client.window.close() }
    try await client.open()
    let body = client.body, transcript = body.transcript, session = client.session
    try check(!client.window.isVisible, "visible cold window")
    body.sidebar.onSelect?("archive10000")
    try await wait { session.selection == "archive10000" && session.historyReady && transcript.lines.count == 50 }
    try check(session.access == .locked && !session.canSend && !body.editor.send.isEnabled,
              "external writer not respected")
    let doc = try projectChild(transcript, TranscriptDocument.self)
    let last = transcript.lines.last!.id
    body.openReadingSearch("line-10000-0 ")
    try await wait {
        transcript.lines.count == 10000 && body.reading.search?.busy == false &&
            body.reading.search?.results.first?.text.hasPrefix("line-10000-0 ") == true
    }
    let first = transcript.lines.first!.id
    try check(body.handle(key(125, "")) && transcript.readingID == first && doc.string.contains("line-10000-0 "),
              "cold search did not reach first entry")
    try check(body.handle(key(53, "")) && doc.string.contains("line-10000-9999 "), "tail not restored")
    let copy = try crossPage(transcript, doc)
    let ids = transcript.lines[4939...5051].map(\.id)
    transcript.returnToTail()
    try check(transcript.lines.last?.id == last && transcript.readingID == nil, "wrong tail after copying")
    return ["head": first, "tail": last, "ids": ids, "copied": copy] as [String: Any]
}
