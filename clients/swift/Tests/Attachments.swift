import SwiftUI

let testPNG = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!

@MainActor
func attachmentChecks(_ body: Workspace, _ action: String) throws -> [Any] {
    let editor = body.editor, input = editor.input
    let shelf = editor.attachments
    editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                  chatOnly: true, model: "loopback", placeholder: "")
    shelf.vision = true
    editor.replace("前后")
    input.setSelectedRange(NSRange(location: 1, length: 0))
    if action == "paste" {
        let samples = [99, 100, 999, 1000].map { String(repeating: "行\n", count: $0) }
            + [1000, 1001].map { String(repeating: "字", count: $0) }
        let styles = samples.map { PasteStyle.classify($0).rawValue }
        editor.pasteText(samples[1])
        guard let first = shelf.items.first else { throw InspectionFailure("missing text capsule") }
        try check(input.string == "前" + first.token + "后" && shelf.composed(input.string) == "前" + samples[1] + "后",
                  "capsule destroyed selection")
        editor.expand(first)
        try check(input.string == "前" + samples[1] + "后", "expand changed surrounding text")
        input.setSelectedRange(.init(location: 1, length: samples[1].utf16.count))
        editor.pasteText(samples[3])
        guard let last = shelf.items.last, let link = last.previewURL else { throw InspectionFailure("missing local URL") }
        try check(editor.localText(link) == samples[3], "unreadable local paste")
        let stale = editor.pasteLocation()
        editor.replace("新输入")
        editor.pasteText("旧内容", at: stale)
        try check(input.string == "新输入", "stale clipboard replaced draft")
        input.setSelectedRange(.init(location: 0, length: 1))
        editor.pasteText(samples[3], raw: true)
        try check(input.string == samples[3] + "输入", "raw paste collapsed or replaced context")
        return styles
    }
    if action == "protect" {
        let secret = "sk-syntheticPrivateValue0123456789"
        try check(ProtectedPaste.matches(secret), "missed sensitive paste")
        try check(!ProtectedPaste.mask(secret).contains(secret), "unmasked sensitive paste")
        editor.pasteText(secret, protection: .cancel)
        let cancelled = input.string
        editor.pasteText(secret, protection: .protect("sample"))
        let named = input.string
        editor.pasteText(secret, protection: .protect(""))
        try check(!input.string.contains(secret) && !shelf.composed(input.string).contains(secret), "leaked protected value")
        editor.pasteText(secret, protection: .original)
        try check(input.string.contains(secret), "explicit original unavailable")
        for name in ["sample", ""] {
            editor.replace("图文 ")
            editor.pasteText(secret, protection: .protect(name))
            try check(input.string.hasPrefix("图文 @s:") && body.completions.isHidden,
                      "resolved reference still intercepts submit")
            var sent = [String]()
            editor.onSubmit = { sent.append($0) }
            if name.isEmpty { editor.send.perform?() } else { input.keyDown(with: key(36, "\r")) }
            try check(sent == [input.string] && !input.string.contains(secret), "resolved paste not sent exactly once")
        }
        return [cancelled, named, editor.secretNames.first ?? ""]
    }
    let png = testPNG
    shelf.add("1.png", bytes: png)
    shelf.add("坏图.png", bytes: png.prefix(8))
    shelf.add("大图.png", bytes: Data(count: 20 * 1024 * 1024 + 1))
    shelf.add("二.png", bytes: png)
    try check(shelf.items.map { $0.failure != nil } == [false,true,true,false], "invalid image accepted")
    shelf.vision = false
    shelf.add("3.png", bytes: png)
    try check(!editor.send.isEnabled && shelf.images.count == 2, "model switch sent or lost media")
    shelf.vision = true
    shelf.removeFailed()
    try check(editor.send.isEnabled && shelf.images.count == 2, "lost media after switch")
    let gallery = ImageGallery([png, png], index: 0)
    gallery.zoom = 1.5
    gallery.step(-1)
    try check(gallery.index == 1 && gallery.zoom == 1.5, "gallery wrap or zoom reset")
    gallery.step(1)
    try check(gallery.index == 0 && ImageGallery.steps == [0.5, 0.75, 1, 1.5, 2], "gallery sizes")
    let clipboard = NSPasteboard.withUniqueName()
    defer { clipboard.releaseGlobally() }
    guard let undo = input.undoManager else { throw InspectionFailure("missing draft undo manager") }
    undo.removeAllActions()
    undo.groupsByEvent = false
    clipboard.setData(png, forType: .png)
    undo.beginUndoGrouping()
    try check(input.receivePaste?(clipboard, false) == true, "image paste was not handled")
    undo.endUndoGrouping()
    let pasted = shelf.items.last
    try check(pasted?.marker(in: input.string)?.location == 1 && shelf.composed(input.string) == "前后",
              "missing image tag at the paste position")
    undo.beginUndoGrouping()
    input.deleteBackward(nil)
    undo.endUndoGrouping()
    try check(input.string == "前后" && shelf.items.map(\.id) == [1, 4], "backspace did not remove one attachment")
    undo.undo()
    try check(shelf.items.last?.image?.data == png && shelf.items.last?.marker(in: input.string)?.location == 1,
              "undo restored text without its attachment")
    undo.redo()
    try check(input.string == "前后" && shelf.items.map(\.id) == [1, 4], "redo retained the attachment")
    return shelf.items.map(\.id)
}

@MainActor
func badgeChecks(_ body: Workspace, root: URL) async throws -> [String] {
    body.update(try ShellChecks.state())
    let editor = body.editor, input = editor.input
    editor.attachments.vision = true
    try check(body.window?.makeFirstResponder(input) == true, "attachment editor focus")
    let literal = "例〔图片 #1〕"
    let prefix = String(repeating: "前", count: 24)
    editor.replace(prefix + literal)
    input.setSelectedRange(.init(location: prefix.utf16.count, length: 0))
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    board.setData(testPNG, forType: .png)
    try check(input.receivePaste?(board, false) == true, "missing image paste")
    let file = root.appendingPathComponent("合成样本.txt")
    try Data("内容".utf8).write(to: file)
    editor.addFiles([file])
    await editor.pendingRead?.value
    let pasted = String(repeating: "段落\n", count: 100)
    editor.pasteText(pasted)
    let text = input.string, cursor = input.selectedRange()
    try check(editor.attachments.composed(text) == prefix + "内容" + pasted + literal, "changed composed contents")
    var labels = [String]()
    for (scene, width) in [("wulin", 640), ("toussaint", 1100), ("toussaint", 640)] {
        if scene == "toussaint" && width == 640 { body.look.toggleTransparency() }
        body.look.select(scene)
        ShellChecks.resize(body, width, 600)
        guard let layout = input.layoutManager, let container = input.textContainer else { throw InspectionFailure("no layout") }
        layout.ensureLayout(for: container)
        let badges = input.subviews.compactMap { $0 as? NSHostingView<GlassBadge> }
        try check(badges.count == 3 && badges.map { $0.rootView.symbol } == ["photo", "doc.text", "doc.on.clipboard"],
                  "missing native photo, document or paste badge")
        try ShellChecks.checkBadgeCaret(input, after: badges[2])
        labels = badges.map { $0.rootView.title }
        for (item, badge) in zip(editor.attachments.items, badges) {
            guard let range = item.marker(in: text) else { throw InspectionFailure("lost token") }
            let glyphs = layout.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            let rect = layout.boundingRect(forGlyphRange: glyphs, in: container)
            try check(rect.height <= 26 && !badge.isHidden && badge.frame.width >= 52 && badge.frame.height <= 22 &&
                      abs(badge.frame.midX - input.textContainerOrigin.x - rect.midX) < 3 &&
                      abs(badge.frame.midY - input.textContainerOrigin.y - rect.midY) < 3 &&
                      layout.propertyForGlyph(at: glyphs.location).contains(.controlCharacter),
                      "label split, exposed plain marker or exceeded the native line: \(badge.frame) \(rect)")
            try check(badge.frame.maxX <= input.bounds.maxX && badge.frame.minX >= 0 &&
                      badge.hitTest(badge.frame.origin) == nil && rect.width >= badge.frame.width,
                      "badge overlapped or intercepted the editor: \(badge.frame) / \(rect)")
            try check(badge.rootView.inline && badge.rootView.glass == body.look.usesGlass,
                      "inline badge did not follow the glass setting")
            try check(badge.rootView.palette.ink.rgba == body.look.palette.ink.rgba &&
                      badge.rootView.palette.accent.rgba == body.look.palette.accent.rgba, "stale badge theme")
        }
        if width == 640 { try check(badges.last!.frame.minY > 10, "did not exercise a wrapped badge") }
        try check(labels == ["图片 1", "文档 2", "粘贴 3"] && input.string == text && input.selectedRange() == cursor,
                  "stale badge name or changed selection")
    }
    for count in [2, 1, 0] {
        input.deleteBackward(nil)
        try check(editor.attachments.items.count == count && input.string.hasSuffix(literal), "deleted neighboring token")
    }
    try check(input.string == prefix + literal && input.chipRanges().isEmpty, "literal marker became a badge")
    return labels
}
