import SwiftUI
import OmpClient

let testPNG = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!

@MainActor
func attachmentChecks(_ body: Workspace, _ action: String) async throws -> [Any] {
    let editor = body.editor, input = editor.input
    let shelf = editor.attachments
    editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                  model: "loopback", placeholder: "")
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
        let badge = input.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }.first
        try check(badge?.accessibilityPerformPress() == true, "text capsule has no themed editor action")
        guard let panel = opened else { throw InspectionFailure("missing text preview") }
        try check(panel.contentView is Panel && panel.field.isEditable && panel.field.string == samples[1] &&
                  panel.field.textColor == body.look.palette.ink && panel.done.style == .primary &&
                  panel.field.enclosingScrollView?.scrollerStyle == .overlay, "unthemed paste editor")
        for (label, editable) in [("〔粘贴 #6〕", true), ("〔文档 #12〕", false)] {
            let preview = AttachmentPreview(body.look, text: "样例", label: label, apply: editable ? { _, _ in } : nil)
            guard let header = preview.contentView?.subviews.compactMap({ $0 as? NSHostingView<DesktopBadge> }).first else {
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
        try check(body.window?.makeFirstResponder(input) == true, "protected paste focus")
        let secret = "sk-syntheticPrivateValue0123456789"
        try check(ProtectedPaste.matches(secret), "missed sensitive paste")
        try check(!ProtectedPaste.mask(secret).contains(secret), "unmasked sensitive paste")
        let url = "postgres://demo:DummyExample123@localhost/test"
        let probes = [url, "含 " + url, "npm_abcdef0123456789ABCDEF0123456789", "@s:sample",
                      "https://localhost/test", "普通文本"].map(ProtectedPaste.matches)
        editor.pasteText(url, protection: .cancel)
        try check(input.string == "前后" && shelf.items.isEmpty, "connection password bypassed paste protection")
        editor.pasteText(secret, protection: .cancel)
        let cancelled = input.string
        editor.resolveAlias = { _ in try aliasPage("other", raw: "@s:other") }
        editor.pasteText(secret, protection: .protect("wrong"))
        await editor.pendingAlias?.value
        try check(input.string == cancelled && editor.secretNames.isEmpty, "accepted an unrelated alias")
        editor.resolveAlias = { name in try aliasPage(name, raw: "unused") }
        editor.pasteText(secret, protection: .protect("stale"))
        editor.replace(cancelled)
        await editor.pendingAlias?.value
        input.setSelectedRange(NSRange(location: 1, length: 0))
        editor.pasteText(secret, protection: .protect("lost"))
        body.window?.makeFirstResponder(nil)
        await editor.pendingAlias?.value
        try check(input.string == cancelled && editor.secretNames.isEmpty && shelf.items.isEmpty,
                  "alias survived a draft change or loss of focus")
        try check(body.window?.makeFirstResponder(input) == true, "lost protected paste focus")
        input.setSelectedRange(NSRange(location: 1, length: 0))
        var queried = [String](), blocked = [Bool]()
        editor.resolveAlias = { name in
            queried.append(name)
            return try aliasPage(name, raw: name == "sample" ? "@s:sample" : "fixture-only-value")
        }
        for name in ["synthetic_private_value", "SYNTHETIC-privateValUE", "sample"] {
            editor.pasteText(secret, protection: .protect(name))
            await editor.pendingAlias?.value
            let denied = input.string == "前后" && !editor.secretNames.contains(name) && shelf.items.isEmpty
            if !denied { input.deleteBackward(nil) }
            blocked.append(denied)
        }
        try check(queried == ["sample"], "unsafe name reached alias lookup")
        editor.pasteText(secret, protection: .protect("sample"))
        await editor.pendingAlias?.value
        let named = input.string
        body.layoutSubtreeIfNeeded()
        let protected = input.subviews.compactMap { ($0 as? NSHostingView<DesktopBadge>)?.rootView }
        try check(input.chipRanges() == [.init(location: 1, length: 9)] && protected.map(\.symbol) == ["key"] &&
                  protected.map(\.title) == ["sample"] && shelf.height == 0, "protected alias is plain text")
        input.deleteBackward(nil)
        try check(input.string == "前后" && shelf.items.isEmpty, "protected alias split on backspace")
        editor.pasteText(secret, protection: .protect(""))
        await editor.pendingAlias?.value
        try check(input.string == "前fixture-only-value后" && editor.secretNames == ["sample"],
                  "temporary protection rebuilt the insertion or persisted the alias")
        try check(!input.string.contains(secret) && !shelf.composed(input.string).contains(secret), "leaked protected value")
        editor.pasteText(secret, protection: .original)
        try check(input.string.contains(secret), "explicit original unavailable")
        for name in ["sample", ""] {
            editor.replace("图文 ")
            editor.pasteText(secret, protection: .protect(name))
            await editor.pendingAlias?.value
            try check(input.chipRanges().count == 1 && shelf.composition(input.string).chips.count == 1 &&
                      shelf.composed(input.string) == input.string, "missing alias or changed raw text")
            let expected = name.isEmpty ? "图文 fixture-only-value" : "图文 @s:sample"
            try check(input.string == expected && body.completions.isHidden,
                      "resolved reference still intercepts submit")
            var sent = [String]()
            editor.onSubmit = { sent.append($0) }
            if name.isEmpty { editor.send.perform?() } else { input.keyDown(with: key(36, "\r")) }
            try check(sent == [input.string] && !input.string.contains(secret), "resolved paste not sent exactly once")
        }
        return [cancelled, named, editor.secretNames.first ?? "", probes, blocked]
    }
    let png = testPNG
    editor.replace("")
    try check(!editor.sendVisible && !editor.send.isEnabled, "empty attachment shelf retained send")
    shelf.add("1.png", bytes: png)
    try check(input.string.isEmpty && editor.sendVisible && editor.send.isEnabled && editor.sendPresentation == .send,
              "a valid image-only draft cannot send")
    shelf.add("坏图.png", bytes: png.prefix(8))
    shelf.add("大图.png", bytes: Data(count: 20 * 1024 * 1024 + 1))
    shelf.add("二.png", bytes: png)
    try check(shelf.items.map { $0.failure != nil } == [false,true,true,false], "invalid image accepted")
    shelf.vision = false
    shelf.add("3.png", bytes: png)
    try check(!editor.send.isEnabled && editor.sendVisible && editor.sendPresentation == .send &&
              shelf.images.count == 2, "model switch sent or lost media")
    shelf.vision = true
    shelf.removeFailed()
    try check(editor.send.isEnabled && editor.sendVisible && editor.sendPresentation == .send &&
              shelf.images.count == 2, "lost media or cannot submit image-only draft after switch")
    editor.replace("前后")
    input.setSelectedRange(NSRange(location: 1, length: 0))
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

func aliasPage(_ title: String, raw: String) throws -> MentionPage {
    let id = title.isEmpty ? "e-fixture" : title
    let item: [String: Any] = ["kind": "s", "title": id, "detail": "", "value": raw,
                               "replacement": "unused", "directory": false]
    let data = try JSONSerialization.data(withJSONObject: ["scope": "s", "items": [item],
                                                          "protection": ["input": title, "id": id]] as [String: Any])
    return try JSONDecoder().decode(MentionPage.self, from: data)
}

@MainActor
func checkBadgeBaseline(_ badge: NSHostingView<DesktopBadge>, at index: Int, dy: CGFloat = 0) throws {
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
    func containsBlur(_ view: NSView) -> Bool {
        view is NSVisualEffectView || view.subviews.contains { containsBlur($0) }
    }
    var labels = [String]()
    for (mode, width) in [(DesktopTheme.Mode.dark, 640), (.light, 1100), (.light, 640)] {
        if mode == .light && width == 640 { body.look.toggleTransparency() }
        body.look.setTheme(mode)
        ShellChecks.resize(body, width, 600)
        guard let layout = input.layoutManager, let container = input.textContainer else { throw InspectionFailure("no layout") }
        layout.ensureLayout(for: container)
        let badges = input.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }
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
            let style = badge.rootView.palette
            try check(badge.rootView.inline && !containsBlur(badge) &&
                      style.fill(.badge).matches(body.look.palette.action) &&
                      style.highContrast == body.look.palette.highContrast,
                      "inline badge lost its neutral background, contrast or no-blur behavior")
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
    try referenceEditing(body, clipboard: board)
    return labels
}

@MainActor
private func referenceEditing(_ body: Workspace, clipboard: NSPasteboard) throws {
    let editor = body.editor, input = editor.input, shelf = editor.attachments
    let token = "@src/测试.md", prefix = "例🙂" + token + " ", suffix = "后"
    let first = NSRange(location: prefix.utf16.count, length: token.utf16.count)
    let second = NSRange(location: NSMaxRange(first), length: first.length)
    shelf.items = []
    editor.replace(prefix + suffix)
    input.setSelectedRange(NSRange(location: first.location, length: 0))
    for _ in 0..<2 {
        editor.insertReference(token, kind: "file", title: "src/测试.md", replacing: input.selectedRange())
    }
    try check(input.receivePaste?(clipboard, false) == true, "image after reference")
    body.layoutSubtreeIfNeeded()
    let ids = shelf.items.map(\.id), full = input.string
    try check(ids.count == 3 && shelf.visibleItems.map(\.id) == [ids[2]], "reference leaked to the shelf")
    let composed = shelf.composition(full)
    let history = composed.draft(), queued = composed.draft(keepingImages: true)
    try check(history.text == prefix + token + token + suffix &&
              history.items.compactMap { $0.marker(in: history.text) } == [first, second], "misbound history reference")
    try check(queued.text == full && queued.items.map(\.id) == ids && queued.items.last?.queuedImage == 0,
              "queued draft lost references or image")
    try check(composed.visibleTitle == prefix + "测试.md测试.md图片 \(ids[2])" + suffix, "raw values in visible title")
    guard let undo = input.undoManager else { throw InspectionFailure("missing reference undo") }
    undo.removeAllActions()
    undo.groupsByEvent = false
    defer { undo.groupsByEvent = true }
    func edit(_ change: () -> Void) {
        undo.beginUndoGrouping()
        change()
        undo.endUndoGrouping()
    }
    input.setSelectedRange(NSRange(location: first.location, length: 0))
    edit { input.deleteForward(nil) }
    try check(shelf.items.map(\.id) == [ids[1], ids[2]] && input.chipRanges().first == first, "forward split a reference")
    input.setSelectedRange(NSRange(location: NSMaxRange(first), length: 0))
    edit { input.deleteBackward(nil) }
    try check(shelf.items.map(\.id) == [ids[2]] && shelf.composed(input.string) == prefix + suffix, "backspace leaked raw text")
    undo.undo()
    try check(shelf.items.map(\.id) == [ids[1], ids[2]] && input.chipRanges().first == first,
              "undo restored the wrong duplicate reference")
    undo.undo()
    try check(input.string == full && shelf.items.map(\.id) == ids && input.chipRanges().prefix(2) == [first, second],
              "undo lost a reference or changed its binding")
    undo.redo()
    try check(shelf.items.map(\.id) == [ids[1], ids[2]], "redo removed the wrong reference")
    undo.undo()
    try check(input.string == full && shelf.items.map(\.id) == ids && input.chipRanges().prefix(2) == [first, second],
              "undo after redo changed the reference")
    input.setSelectedRange(NSRange(location: first.location, length: 0))
    input.moveRight(nil)
    try check(input.selectedRange() == NSRange(location: second.location, length: 0), "arrow entered reference")
    input.moveLeft(nil)
    try check(input.selectedRange() == NSRange(location: first.location, length: 0), "reverse arrow entered reference")
    input.setSelectedRange(NSRange(location: second.location + 1, length: 2))
    try check(input.selectedRange() == second, "selection exposed raw reference")
    edit { input.replaceSelection("替换") }
    try check(shelf.composed(input.string) == prefix + token + "替换" + suffix && shelf.items.map(\.id) == [ids[0], ids[2]],
              "partial selection split the reference or removed its neighbors")
    input.setSelectedRange(NSRange(location: second.location, length: 2))
    edit { input.replaceSelection(token) }
    input.setSelectedRange(second)
    edit { input.deleteBackward(nil) }
    undo.undo()
    try check(input.string == full && shelf.items.map(\.id) == [ids[0], ids[2]], "undo turned a literal into a reference")
    input.setSelectedRange(second)
    edit { input.replaceSelection("@") }
    edit { editor.insertReference(token, kind: "file", title: "src/测试.md", replacing: NSRange(location: second.location, length: 1)) }
    let accepted = shelf.items.map(\.id)
    undo.undo()
    try check(shelf.items.map(\.id) == [ids[0], ids[2]] && shelf.composed(input.string) == prefix + token + "@" + suffix,
              "undoing a choice lost the previous query")
    undo.redo()
    try check(input.string == full && accepted.count == 3 && shelf.items.map(\.id) == accepted &&
              shelf.composition(full).chips.map(\.range) == composed.chips.map(\.range),
              "redoing the choice lost the inline reference")
}
