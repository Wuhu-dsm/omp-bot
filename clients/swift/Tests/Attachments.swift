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
        body.layoutSubtreeIfNeeded()
        var opened: AttachmentPreview?
        input.badges.present = { panel, _ in opened = panel }
        let badge = input.subviews.compactMap { $0 as? NSHostingView<GlassBadge> }.first
        try check(badge?.accessibilityPerformPress() == true, "text capsule has no themed editor action")
        guard let panel = opened else { throw InspectionFailure("missing text preview") }
        try check(panel.contentView is Panel && panel.field.isEditable && panel.field.string == samples[1] &&
                  panel.field.textColor == body.look.palette.ink && panel.done.style == .primary &&
                  panel.field.enclosingScrollView?.scrollerStyle == .overlay, "unthemed paste editor")
        for (label, editable) in [("〔粘贴 #6〕", true), ("〔文档 #12〕", false)] {
            let preview = AttachmentPreview(body.look, text: "样例", label: label, apply: editable ? { _, _ in } : nil)
            guard let header = preview.contentView?.subviews.compactMap({ $0 as? NSHostingView<GlassBadge> }).first else {
                throw InspectionFailure("missing preview badge")
            }
            preview.contentView?.layoutSubtreeIfNeeded()
            let ref = NSHostingView(rootView: header.rootView.fixedSize())
            try check(header.rootView.title == label.dropFirst().dropLast().replacingOccurrences(of: "#", with: "") &&
                      header.frame.width >= ceil(ref.fittingSize.width) + 4 && header.frame.maxX < preview.frame.width - 80,
                      "preview title lacks glyph space: \(header.frame.width), ideal \(ref.fittingSize.width)")
        }
        panel.field.string = "取消修改"
        panel.dismiss.performClick(nil)
        try check(shelf.composed(input.string) == "前" + samples[1] + "后", "cancel changed text")
        shelf.open?(first)
        opened?.field.string = "更新"
        opened?.done.performClick(nil)
        try check(shelf.composed(input.string) == "前更新后" && input.string == "前" + first.token + "后",
                  "save changed tags or neighbors")
        if let saved = shelf.items.first { shelf.open?(saved) }
        try check(opened?.field.string == "更新", "preview showed stale paste")
        opened?.field.string = samples[1]
        opened?.expand.performClick(nil)
        try check(input.string == "前" + samples[1] + "后", "expand changed surrounding text")
        input.setSelectedRange(.init(location: 1, length: samples[1].utf16.count))
        editor.pasteText(samples[3])
        guard let last = shelf.items.last, let link = last.previewURL else { throw InspectionFailure("missing local URL") }
        try check(editor.localText(link) == samples[3], "unreadable local paste")
        let stale = editor.pasteLocation()
        shelf.edit?(last)
        editor.replace("新输入")
        opened?.expand.performClick(nil)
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
        let url = "postgres://demo:DummyExample123@localhost/test"
        let probes = [url, "含 " + url, "npm_abcdef0123456789ABCDEF0123456789", "@s:sample",
                      "https://localhost/test", "普通文本"].map(ProtectedPaste.matches)
        editor.pasteText(url, protection: .cancel)
        try check(input.string == "前后" && shelf.items.isEmpty, "connection password bypassed paste protection")
        let names = ["synthetic_private_value", "SYNTHETIC-privateValUE", "sample"]
        let blocked = names.map { name in
            editor.pasteText(secret, protection: .protect(name))
            let denied = input.string == "前后" && !editor.secretNames.contains(name) && shelf.items.isEmpty
            if !denied { input.deleteBackward(nil) }
            return denied
        }
        editor.pasteText(secret, protection: .cancel)
        let cancelled = input.string
        editor.pasteText(secret, protection: .protect("sample"))
        let named = input.string
        body.layoutSubtreeIfNeeded()
        let protected = input.subviews.compactMap { ($0 as? NSHostingView<GlassBadge>)?.rootView }
        try check(input.chipRanges() == [.init(location: 1, length: 9)] && protected.map(\.symbol) == ["key"] &&
                  protected.map(\.title) == ["sample"] && shelf.height == 0, "protected alias is plain text")
        input.deleteBackward(nil)
        try check(input.string == "前后" && shelf.items.isEmpty, "protected alias split on backspace")
        editor.pasteText(secret, protection: .protect(""))
        try check(!input.string.contains(secret) && !shelf.composed(input.string).contains(secret), "leaked protected value")
        editor.pasteText(secret, protection: .original)
        try check(input.string.contains(secret), "explicit original unavailable")
        for name in ["sample", ""] {
            editor.replace("图文 ")
            editor.pasteText(secret, protection: .protect(name))
            try check(input.chipRanges().count == 1 && shelf.composition(input.string).chips.count == 1 &&
                      shelf.composed(input.string) == input.string, "missing alias or changed raw text")
            try check(input.string.hasPrefix("图文 @s:") && body.completions.isHidden,
                      "resolved reference still intercepts submit")
            var sent = [String]()
            editor.onSubmit = { sent.append($0) }
            if name.isEmpty { editor.send.perform?() } else { input.keyDown(with: key(36, "\r")) }
            try check(sent == [input.string] && !input.string.contains(secret), "resolved paste not sent exactly once")
        }
        return [cancelled, named, editor.secretNames.first ?? "", probes, blocked]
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
    guard let parent = body.window, let screen = parent.screen ?? NSScreen.main else {
        throw InspectionFailure("missing preview screen")
    }
    let panel = gallery.makePanel(in: parent, theme: body.look)
    try check(panel.frame == screen.frame && !panel.styleMask.contains(.titled) && panel.canBecomeKey &&
              !panel.isVisible && !panel.hasShadow, "preview remains a windowed sheet: \(panel.frame)")
    try check(gallery.paging && !ImageGallery([png], index: 0).paging, "single-image pager")
    panel.keyDown(with: key(124, ""))
    try check(gallery.index == 1 && gallery.zoom == 1.5, "lost shortcut or zoom")
    let original = panel.backgroundColor
    body.look.toggleTheme()
    panel.apply(body.look)
    try check(panel.backgroundColor == body.look.palette.stock && original != panel.backgroundColor, "stale preview theme")
    body.look.toggleTheme()
    panel.keyDown(with: key(53, ""))
    try check(panel.contentView == nil && gallery.close == nil && input.string.contains("前"), "preview leaked after Esc")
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
func checkBadgeBaseline(_ badge: NSHostingView<GlassBadge>, at index: Int, dy: CGFloat = 0) throws {
    guard let input = badge.superview as? NSTextView, let layout = input.layoutManager else {
        throw InspectionFailure("badge not hosted by its text view")
    }
    let glyph = layout.glyphIndexForCharacter(at: index)
    var line = NSRange()
    let fragment = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: &line)
    let neighbor = (line.location..<NSMaxRange(line)).first {
        layout.propertyForGlyph(at: $0).intersection([.controlCharacter, .null]).isEmpty
    } ?? glyph
    let baseline = input.textContainerOrigin.y + fragment.minY + layout.location(forGlyphAt: neighbor).y + dy
    let title = badge.frame.minY + badge.firstBaselineOffsetFromTop
    try check(!badge.isHidden && abs(title - baseline) <= 0.5,
              "\(badge.rootView.title) baseline \(title) vs text \(baseline), badge \(badge.frame) in \(fragment)")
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
            try checkBadgeBaseline(badge, at: range.location)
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
    let next = root.appendingPathComponent("后续.txt")
    try Data("乙".utf8).write(to: next)
    editor.replace("前后")
    input.setSelectedRange(.init(location: 1, length: 0))
    editor.addFiles([file])
    editor.addFiles([next])
    await editor.pendingRead?.value
    try check(editor.attachments.composed(input.string) == "前内容乙后" && editor.attachments.items.count == 2,
              "lost or reordered consecutive batches")
    editor.addFiles([file])
    editor.addFiles([next])
    editor.replace("新草稿")
    await editor.pendingRead?.value
    try check(input.string == "新草稿" && editor.attachments.items.isEmpty, "late batch reached another draft")
    editor.addFiles(Array(repeating: next, count: 33))
    await editor.pendingRead?.value
    try check(editor.attachments.items.last?.failure?.contains("32") == true, "silent batch truncation")
    return labels
}
