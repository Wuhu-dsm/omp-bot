import AppKit
import OmpClient

@MainActor
func capsuleReceipts(_ body: Workspace) throws -> [String] {
    let editor = body.editor, input = editor.input, shelf = editor.attachments
    let old = String(repeating: "原文\n", count: 100)
    let another = String(repeating: "第二段", count: 334)
    let newer = String(repeating: "新稿\n", count: 100)
    let future = "〔粘贴 #3〕"
    func type(_ value: String) { input.insertText(value, replacementRange: input.selectedRange()) }
    editor.replace("")
    body.window?.makeFirstResponder(input)
    type("前" + future)
    editor.pasteText(old)
    type("中")
    editor.pasteText(another)
    type("尾")
    var a = Drafts(), b = Drafts()
    a["会话"] = input.string
    b["会话"] = "第二窗"
    let original = input.string, content = shelf.composition(input.string)
    let first = "前" + future + old + "中" + another + "尾"
    try check(content.text == first && content.chips.count == 2, "original capsules were changed")
    guard let intent = a.begin("会话", content: content.text, items: shelf.items, chips: content.chips),
          let other = b.begin("会话") else { throw InspectionFailure("draft receipt setup") }
    shelf.items = []
    editor.replace("")
    type("后")
    editor.pasteText(newer)
    let late = input.string
    try check(late == "后" + future, "expected literal collision")
    a["会话"] = late
    b["会话"] = "第二窗新稿"
    b.settle(intent, accepted: false)
    a.settle(other, accepted: true)
    try check(a["会话"] == late && b["会话"] == "第二窗新稿" && a.pending["会话"]?.request == intent.request &&
              b.pending["会话"]?.request == other.request, "cross-window receipt")
    var accepted = a
    accepted.settle(intent, accepted: true)
    accepted.settle(intent, accepted: false)
    try check(accepted["会话"] == late && shelf.composed(input.string) == "后" + newer, "accepted receipt erased new text")
    try check(a.settle(intent, accepted: false) && !a.settle(intent, accepted: false), "duplicate rejection replayed")
    shelf.items = intent.restoring(shelf.items)
    editor.replace(a["会话"])
    try check(input.string == original + "\n" + late && shelf.items.count == 3, "rejection dropped capsule or text")
    try check(shelf.composed(input.string) == first + "\n后" + newer, "rejection rebound a later capsule to literal text")
    let labels = shelf.composition(input.string).chips.map(\.label)
    shelf.items = []
    editor.replace("")
    return labels
}

@MainActor
private func selectedDocuments(_ body: Workspace, folder: URL, expected: String, original: String) async throws -> URL {
    let editor = body.editor, input = editor.input, shelf = editor.attachments
    let urls = ["同名 文档.txt", "图 甲.png", "图 乙.png"].map { folder.appendingPathComponent($0) }
    try check(input.isEditable && !input.hasMarkedText(), "file picker cannot accept input")
    editor.addFiles(urls)
    await editor.pendingRead?.value
    try check(shelf.items.count == 3 && !shelf.failed && shelf.images.count == 2, "document group missing")
    let item = shelf.items[0], drawer = body.reading.drawer
    guard let link = item.previewURL else { throw InspectionFailure("document identity missing") }
    try check(item.caption == "3 行文本" && link.scheme == "local" && !link.absoluteString.contains("同名") &&
              editor.localText(link) == expected, "wrong file line count or local source")
    try original.write(to: urls[0], atomically: true, encoding: .utf8)
    shelf.open?(item)
    body.layoutSubtreeIfNeeded()
    try check(drawer.presented && drawer.browser == nil && drawer.text.string == expected &&
              !drawer.text.string.contains(original), "local view re-read an unrelated file")
    body.reading.close()
    try check(!drawer.presented && editor.localText(link) == expected, "closing lost local document")
    return link
}

@MainActor
private func openTool(_ body: Workspace, call: String, expected: String) throws {
    let pane = body.transcript
    pane.layoutSubtreeIfNeeded()
    guard let scroll = pane.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = scroll.documentView as? TranscriptDocument,
          let row = doc.blocks.first(where: { $0.kind == .tool && $0.prompt?.operation?.call == call }),
          let button = row.control as? Action else { throw InspectionFailure("tool disclosure missing") }
    try check(!doc.string.contains(expected), "tool body expanded before selection")
    button.performClick(nil)
    body.layoutSubtreeIfNeeded()
    try check(!doc.string.contains(expected) && body.reading.drawer.presented &&
              body.reading.drawer.resultPaper.text.string.contains(expected), "tool result escaped the reading drawer")
    body.reading.close()
}

@MainActor
private func pageImages(_ body: Workspace, gallery: ImageGallery, start: Int) throws -> [Int] {
    let input = body.editor.input
    guard let owner = body.window, owner.makeFirstResponder(input), !owner.isVisible,
          gallery.paging && gallery.index == start else { throw InspectionFailure("wrong gallery origin") }
    let panel = gallery.makePanel(in: owner, theme: body.look)
    let second = ImageGallery([testPNG], index: 0)
    let untouched = second.makePanel(in: owner, theme: body.look)
    defer { untouched.close() }
    let saved = input.string
    let first = gallery.name
    try check(!panel.isVisible && !untouched.isVisible && gallery.picture != nil && !second.paging, "offscreen gallery")
    var indices = [gallery.index]
    for keyCode: UInt16 in [124, 123, 123, 124] {
        panel.keyDown(with: key(keyCode, ""))
        indices.append(gallery.index)
    }
    try check(gallery.name == first && gallery.images.count == 2 && second.index == 0, "wrong photo selection")
    owner.makeFirstResponder(nil)
    panel.keyDown(with: key(53, ""))
    try check(panel.contentView == nil && gallery.close == nil && untouched.contentView != nil && second.close != nil &&
              !owner.isVisible && owner.firstResponder === input && input.string == saved, "wrong gallery close target")
    return indices
}

@MainActor
func inspectInputDocuments(_ body: Workspace) async throws -> Any {
    var state = try ShellChecks.state()
    state.selected = "documents"
    state.rights = .edit
    body.update(state)
    let editor = body.editor
    editor.attachments.vision = true
    editor.replace("前")
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + " 临时 文件")
    defer { try? FileManager.default.removeItem(at: dir) }
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let text = "第一行\n第二行\n第三行"
    try text.write(to: dir.appendingPathComponent("同名 文档.txt"), atomically: true, encoding: .utf8)
    for name in ["图 甲.png", "图 乙.png"] { try testPNG.write(to: dir.appendingPathComponent(name)) }
    let url = try await selectedDocuments(body, folder: dir, expected: text, original: "磁盘已改")
    let entry = try JSONDecoder().decode(Entry.Tool.self, from: Data(
        #"{"name":"read","call":"tool-id","isError":false}"#.utf8))
    var line = TranscriptLine(id: "tool-entry", role: "toolResult", text: "同名 文档.txt\n工具独有", thinking: nil)
    line.operation = ToolRow(entry)
    body.transcript.render([line], conversation: "documents", streamingID: nil)
    try openTool(body, call: "tool-id", expected: "工具独有")
    try check(editor.localText(url) == text, "tool replaced selected document")
    let shelf = editor.attachments
    let images = shelf.items.orderedImages
    guard let gallery = editor.gallery(for: images[1]) else { throw InspectionFailure("missing attachment gallery") }
    try check(gallery.images == images.compactMap { $0.image?.data } && gallery.name.hasSuffix("图 乙.png"),
              "second badge opened wrong file")
    let indices = try pageImages(body, gallery: gallery, start: 1)
    shelf.remove?(images[1])
    try check(editor.gallery(for: images[1]) == nil && shelf.images.count == 1, "stale badge reopened")
    shelf.remove?(shelf.items[0])
    try check(editor.localText(url) == nil, "removed file still readable")
    return indices
}

extension InputJourney {
    func inputDocuments() async throws -> Any {
        try await wait { session.canSend && editor.modelReady && editor.attachments.vision }
        try write("前")
        let folder = root.appendingPathComponent("私有 文档目录")
        let link = try await selectedDocuments(body, folder: folder, expected: values[0], original: values[2])
        let images = editor.attachments.items.orderedImages
        guard let gallery = editor.gallery(for: images[1]) else { throw InspectionFailure("gallery unavailable") }
        try check(gallery.images == images.compactMap { $0.image?.data }, "wrong binary order")
        let indices = try pageImages(body, gallery: gallery, start: 1)
        editor.input.setSelectedRange(NSRange(location: editor.input.string.utf16.count, length: 0))
        editor.input.insertText("后", replacementRange: editor.input.selectedRange())
        let prompt = editor.attachments.composed(editor.input.string)
        try check(prompt == "前" + values[0] + "后", "attachment path reached composer")
        submit()
        try await wait { session.active?.state == .completed && editor.attachments.items.isEmpty }
        try await wait { body.transcript.lines.contains { $0.operation?.call == values[3] && $0.text.contains(values[1]) } }
        guard let id = session.selection,
              let tool = body.transcript.lines.first(where: { $0.operation?.call == values[3] }),
              let user = body.transcript.lines.first(where: { $0.role == "user" }) else {
            throw InspectionFailure("independent document or tool row missing")
        }
        try check(tool.role == "toolResult" && tool.id != user.id && !tool.text.contains(values[0]) &&
                  !user.text.contains(values[1]) && user.images == gallery.images && editor.localText(link) == nil,
                  "history crossed preview identities")
        try openTool(body, call: values[3], expected: values[1])
        return [id, prompt, indices]
    }
}
