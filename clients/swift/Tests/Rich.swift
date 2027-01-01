import AppKit
import SwiftUI
import OmpClient

@MainActor
private func inspectStreamOrder() throws {
    var reveal = StreamReveal()
    let text = NSTextStorage()
    let layout = NSLayoutManager()
    text.addLayoutManager(layout)
    func append(_ part: String, at time: TimeInterval) {
        let previous = text.string
        text.append(NSAttributedString(string: part, attributes: [.foregroundColor: NSColor.black]))
        reveal.update(text.string, replacing: previous, at: 0, time: time)
    }
    func frame(_ time: TimeInterval) -> [CGFloat] {
        reveal.draw(at: time, storage: text, layout: layout)
        return (0..<text.length).map { i in
            let color = layout.temporaryAttribute(.foregroundColor, atCharacterIndex: i, effectiveRange: nil)
            return (color as? NSColor)?.alphaComponent ?? 1
        }
    }

    append("甲乙丙丁戊己庚辛", at: 0)
    var previous = frame(0.016)
    append("壬癸", at: 0.016)
    for (step, ms) in stride(from: 36, through: 260, by: 16).enumerated() {
        let time = Double(ms) / 1000
        let ink = frame(time)
        try check(zip(ink, ink.dropFirst()).allSatisfy { $0 >= $1 },
                  "later text overtook earlier text at \(ms) ms: \(ink.prefix(10))")
        try check(zip(previous, ink).allSatisfy { $0 <= $1 }, "stream dimmed visible text at \(ms) ms")
        if step > 0 && step.isMultiple(of: 2) {
            let emoji = ink.suffix("👩🏽‍💻".utf16.count)
            try check(emoji.allSatisfy { $0 == emoji.first }, "stream split a composed character")
        }
        if ms >= 240 { try check(ink.prefix(8).allSatisfy { $0 == 1 }, "burst stalled the first text") }
        previous = ink
        append(step.isMultiple(of: 2) ? "字" : "连续追加一段中文👩🏽‍💻", at: time)
    }
    let end = frame(0.5)
    try check(!reveal.isActive && end.allSatisfy { $0 == 1 }, "stream exceeded the 240 ms reveal limit")

    // A display link supplies the next presentation timestamp. Layout between
    // callbacks uses the current media time, which can still be earlier.
    append("停顿后继续", at: 1)
    let presented = frame(1.032)
    append("。", at: 1.024)
    try check(zip(presented, frame(1.024)).allSatisfy { $0 <= $1 }, "layout reversed the last display frame")
}

@MainActor
func inspectRich(_ action: String, _ theme: DesktopAppearance) throws -> Any {
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 820, height: 620),
                          styleMask: [.titled], backing: .buffered, defer: false)
    let view = TranscriptView(theme, pasteboard: board)
    window.contentView = view
    guard let pane = view.subviews.compactMap({ $0 as? NSScrollView }).first,
          let doc = pane.documentView as? TranscriptDocument, let store = doc.textStorage else {
        throw InspectionFailure("missing transcript")
    }
    func show(_ items: [TranscriptLine], live: Bool = false, name: String = "one") {
        view.render(items, conversation: name, streamingID: live ? items.last?.id : nil)
        view.layoutSubtreeIfNeeded()
    }
    func answer(_ text: String) -> TranscriptLine {
        TranscriptLine(id: "reply", role: "assistant", text: text, thinking: nil)
    }
    func offset(_ word: String) throws -> Int {
        let start = (doc.string as NSString).range(of: word).location
        try check(start != NSNotFound, "missing \(word)")
        return start
    }
    func font(_ word: String) throws -> NSFont? {
        store.attribute(.font, at: try offset(word), effectiveRange: nil) as? NSFont
    }
    func click(_ label: String) throws {
        guard let button = doc.subviews.compactMap({ $0 as? NSButton }).first(where: { $0.toolTip == label }) else {
            throw InspectionFailure("missing \(label)")
        }
        button.performClick(nil)
        view.layoutSubtreeIfNeeded()
    }
    var links: [String] = []
    view.onLink = { links.append($0.absoluteString) }
    func follow(_ word: String) throws {
        let i = try offset(word)
        guard let link = store.attribute(.link, at: i, effectiveRange: nil) else { throw InspectionFailure("no link") }
        doc.clicked(onLink: link, at: i)
    }
    switch action {
    case "markdown":
        try inspectStreamOrder()
        let question = TranscriptLine(id: "q", role: "user", text: "**原文**", thinking: nil)
        let start = "# 标题\n**加粗**与[链接](https://example.org/path)\n> 引用\n|甲|乙|\n|---|---|\n|A|B|\n```python\n"
        show([question, answer(start)], live: true)
        try check(doc.subviews.contains { ($0 as? NSTextField)?.stringValue == "python" },
                  "missing code card before any fenced text")
        show([question, answer(start + "pri")], live: true)
        let selection = NSRange(location: try offset("加粗"), length: 2)
        doc.setSelectedRange(selection)
        let body = start + "print(\"**x**\")\n```\n尾段"
        show([question, answer(start + "return 1234567890")], live: true)
        if theme.animatesControls {
            let first = try offset("return"), last = try offset("90") + 1
            let colors = try [first, last].map { index in
                guard let color = doc.layoutManager?.temporaryAttribute(.foregroundColor,
                        atCharacterIndex: index, effectiveRange: nil) as? NSColor else {
                    throw InspectionFailure("missing streamed appearance")
                }
                return color
            }
            try check(colors[0].alphaComponent > colors[1].alphaComponent, "entire SSE fragment faded together")
            let expected = store.attribute(.foregroundColor, at: first, effectiveRange: nil) as? NSColor
            try check(colors[0].withAlphaComponent(1) == expected, "stream lost syntax color")
        }
        show([question, answer(body)], live: true)
        show([question, answer(body)])
        try check(doc.layoutManager?.temporaryAttribute(.foregroundColor, atCharacterIndex: try offset("尾段"),
                                                       effectiveRange: nil) == nil, "completed text stayed faded")
        try check(doc.selectedRange() == selection, "stream cleared selection")
        doc.copy(nil)
        try check(board.string(forType: .string) == "加粗", "copied delimiters")
        let startCell = try offset("甲")
        doc.setSelectedRange(NSRange(location: startCell, length: try offset("B") + 1 - startCell))
        doc.copy(nil)
        try check(doc.string.contains("**原文**") && board.string(forType: .string) == "甲\t乙\nA\tB" &&
                  !doc.string.contains("# 标题") && !doc.string.contains("|---") && !doc.string.contains("https:"),
                  "lost literal or visible markdown")
        let title = try font("标题"), bold = try font("加粗"), code = try font("print")
        let strong = NSFont.systemFont(ofSize: 16, weight: .medium), regular = NSFont.systemFont(ofSize: 16)
        let mono = NSFont.monospacedSystemFont(ofSize: 14, weight: .regular)
        try check(matchesFace(title, expected: .systemFont(ofSize: 28, weight: .medium), sample: "标题") &&
                  matchesFace(bold, expected: strong, sample: "加粗") && matchesFace(code, expected: mono, sample: "print"),
                  "rich faces or sizes")
        try check(matchesFace(try font("与"), expected: regular, sample: "与"), "assistant body font")
        try check(!doc.string.contains("▏"), "quote retained a decorative side bar")
        try follow("链接")
        try click("复制代码")
        show([], name: "two")
        show([question, answer(body)])
        try check(doc.string.components(separatedBy: "print").count == 2, "duplicate code")
        show([answer("链接 https://example.org/raw，![封面](https://example.org/img.png) 和 `https://example.org/code`")])
        try follow("https://example.org/raw")
        try follow("封面")
        let literal = try offset("https://example.org/code")
        try check(store.attribute(.link, at: literal, effectiveRange: nil) == nil, "inline code turned into a link")
        show([answer("- **本周进展：**已完成，详见**「里程碑」**清单\n**跨行\n重点")], live: true)
        show([answer("- **本周进展：**已完成，详见**「里程碑」**清单\n**跨行\n重点**")], live: true)
        try check(doc.string == "•  本周进展：已完成，详见「里程碑」清单\n跨行\n重点\n", "中文标点或跨行强调残留 \(doc.string)")
        for word in ["本周进展", "里程碑", "跨行", "重点"] {
            try check(matchesFace(try font(word), expected: strong, sample: word), "missing emphasis \(word)")
        }
        try check(matchesFace(try font("清单"), expected: regular, sample: "清单"), "bold leaked into prose")
        show([answer(#"\*\*字面\*\* 和 `**原样：**code代码` 与 **未闭合"# + "\n&#x6765;&amp;去")])
        try check(doc.string == "**字面** 和 **原样：**code代码 与 **未闭合\n来&去\n", "literal, escape or entity lost \(doc.string)")
        try check(matchesFace(try font("code"), expected: mono, sample: "code"), "inline Latin code lost its face")
        let cjk = try font("代码")
        try check(matchesFace(cjk, expected: mono, sample: "代码"),
                  "inline code CJK fallback \(String(describing: cjk))")
        try check(store.attribute(.backgroundColor, at: try offset("代码"), effectiveRange: nil) == nil,
                  "unexpected rectangular highlight on inline code")
        try check(doc.blocks.first?.inlineCode.count == 1, "mixed-script code should have one rounded background")
        show([answer("普通 **加重** *强调* __重点__ _着重_")])
        func stroke(_ word: String) throws -> CGFloat {
            (store.attribute(.strokeWidth, at: try offset(word), effectiveRange: nil) as? NSNumber)?.doubleValue ?? 0
        }
        try check(try stroke("加重") < stroke("强调") && stroke("强调") < 0 && stroke("普通") == 0 &&
                  stroke("加重") == stroke("重点") && stroke("强调") == stroke("着重"), "indistinct emphasis")
        show([answer("说明**重点:**后续。参见**[文档](https://example.org/read)**原文")])
        let target = store.attribute(.link, at: try offset("文档"), effectiveRange: nil) as? URL
        try check(doc.string == "说明重点:后续。参见文档原文\n" && target?.absoluteString == "https://example.org/read" &&
                  matchesFace(try font("文档"), expected: strong, sample: "文档"), "adjacent bold link lost target or emphasis")
        show([answer("**结果：**见[附件](https://example.org/**a**.md) 和 `**示例：**代码`")])
        let path = store.attribute(.link, at: try offset("附件"), effectiveRange: nil) as? URL
        try check(path?.absoluteString == "https://example.org/**a**.md" &&
                  doc.string == "结果：见附件 和 **示例：**代码\n", "emphasis changed literal URL or code")
        let copied = board.string(forType: .string) ?? ""
        let literalCode = String(repeating: "k3.2-flash/示例", count: 12)
        let source = "前`" + literalCode + "`后\n```swift\nlet name = 1\n```"
        theme.setTheme(.dark)
        view.apply()
        show([answer(source)], live: true)
        show([answer(source)])
        let shade = store.attribute(.shadow, at: try offset("前"), effectiveRange: nil) as? NSShadow
        try check(shade == nil, "unexpected text shadow on a solid background")
        let fragments = doc.blocks.flatMap(\.inlineCode)
        try check(fragments.count > 1 && fragments.allSatisfy { $0.height <= 22 && doc.bounds.contains($0) } &&
                  zip(fragments, fragments.dropFirst()).allSatisfy { $0.maxY < $1.minY },
                  "wrapped code backgrounds overlap or cover the fenced block: \(fragments)")
        func checkInlineColor() throws {
            for rect in fragments {
                let sample = NSPoint(x: rect.minX + 2, y: rect.midY)
                try check(try sampleColor(in: doc, at: sample).matches(theme.palette.code),
                          "missing inline code color at \(rect)")
            }
        }
        for mode in [DesktopTheme.Mode.light, .dark] {
            theme.setTheme(mode)
            view.apply()
            view.layoutSubtreeIfNeeded()
            let ink = store.attribute(.foregroundColor, at: try offset("前"), effectiveRange: nil) as? NSColor
            let keyword = store.attribute(.foregroundColor, at: try offset("let"), effectiveRange: nil) as? NSColor
            try check(ink?.rgba == theme.palette.ink.rgba && keyword?.rgba == theme.palette.accent.rgba,
                      "stale reading colors \(mode)")
            try check(doc.blocks.flatMap(\.inlineCode) == fragments, "reflow after switching themes")
            try checkInlineColor()
        }
        let visible = "前" + literalCode + "后"
        doc.setSelectedRange((doc.string as NSString).range(of: visible))
        doc.copy(nil)
        try check(board.string(forType: .string) == visible, "inline padding altered selection or copy")
        theme.toggleTransparency()
        view.apply()
        view.layoutSubtreeIfNeeded()
        try check(doc.blocks.flatMap(\.inlineCode) == fragments, "reduced transparency changed the code layout")
        show([answer("普通正文")])
        try check(doc.blocks.flatMap(\.inlineCode).isEmpty, "stale code backgrounds")
        return links + [copied]
    case "diagrams":
        let svg = #"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="98" height="54" fill="red"/></svg>"#
        let content = "```svg\n\(svg)\n```\n```mermaid\nflowchart LR\nA[开始] --> B{分支}\nB -->|成功| C[结束]\nB -->|失败| D[重试]\n```"
        func previews() -> [String] {
            doc.subviews.compactMap { ($0 as? NSImageView).flatMap { $0.image?.isValid == true ? $0.accessibilityLabel() : nil } }
        }
        show([answer(content)])
        let diagramNames = previews()
        try check(!doc.string.contains("<rect") && diagramNames.count == 2, "missing diagram")
        try click("查看 SVG 代码")
        try check(doc.string.contains(svg) && previews().count == 1, "incorrect source selection")
        try click("预览 SVG")
        try check(previews() == diagramNames, "preview failed to restore")
        let unsafe = "<svg><image href=\"file:///outside\"/><script>blocked()</script></svg>"
        let html = "<html>**保留**</html>"
        let frame = "<iframe src=\"https://example.org/doc\"></iframe>"
        let source = "```svg\n\(unsafe)\n```\n```html\n\(html)\n```\n\(frame)\n\u{1b}[31m红字\u{1b}[0m\n$$x^2"
        show([answer(source)], live: true)
        show([answer(source + "$$")])
        try check(previews().isEmpty && doc.string.contains(unsafe) && doc.string.contains(html) &&
                  !doc.string.contains("<iframe") && !doc.string.contains("\u{1b}") &&
                  doc.string.contains("x²") && !doc.string.contains("$$"), "unsafe or stale rich output")
        try follow("打开链接")
        let chart = "```chart\n[1,2,3]\n```"
        show([answer(chart)])
        try check(previews() == ["图表"], "chart not rendered")
        let invalid = "```chart\n[1,bad,3]\n```\n$$\\sqrt{X}+\\unsupported{Y}$$"
        show([answer(invalid)])
        try check(previews().isEmpty && doc.string.contains("[1,bad,3]") && doc.string.contains("\\sqrt{X}"),
                  "unsupported content must preserve source")
        return diagramNames + links
    case "artwork":
        let cat = ##"""
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">
          <defs>
            <linearGradient id="fur"><stop stop-color="#ffcc88"/><stop offset="1" stop-color="#ffaa55"/></linearGradient>
            <filter id="softShadow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="#B85B20" flood-opacity="0.2"/>
            </filter>
          </defs>
          <!-- 耳朵与脸 -->
          <path d="M10 0 L50 14 L110 0 L110 49 Q60 100 10 49 Z" fill="url(#fur)" filter="url(#softShadow)"/>
          <circle cx="37" cy="26" r="6" fill="#3B2F2F"/>
          <circle cx="83" cy="26" r="6" fill="#3B2F2F"/>
          <!-- 鼻子和嘴巴 -->
          <path d="M50 34 H70 Q60 55 50 34" fill="#e51010"/>
          <g stroke="#8C6D5D" stroke-width="2.5" stroke-linecap="round"><path d="M24 42 L4 45"/></g>
        </svg>
        """##
        let xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + cat
        func preview() -> NSImageView? { doc.subviews.compactMap { $0 as? NSImageView }.first }
        var labels = [String]()
        let forms = ["```svg\n\(cat)\n```", "```xml\n\(xml)\n```", "```\n\(cat)\n```",
                     "```image/svg+xml\n\(cat)\n```", "上文\n\(xml)\n下文"]
        for (index, form) in forms.enumerated() {
            show([answer(String(form.prefix(form.count / 2)))], live: true)
            try check(preview() == nil, "incomplete SVG displayed")
            show([answer(form)])
            guard let picture = preview(), let image = picture.image, picture.frame.width > 0, picture.frame.height > 0,
                  let pixels = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                throw InspectionFailure("SVG form \(index) has no rendered image")
            }
            let bitmap = NSBitmapImageRep(cgImage: pixels)
            let nose = bitmap.colorAt(x: pixels.width / 2, y: pixels.height / 2)?.usingColorSpace(.sRGB)
            let fur = bitmap.colorAt(x: pixels.width / 3, y: pixels.height / 2)?.usingColorSpace(.sRGB)
            try check(pixels.width * 2 == pixels.height * 3 && (nose?.redComponent ?? 0) > 0.75 &&
                      (nose?.greenComponent ?? 1) < 0.4 && (fur?.greenComponent ?? 0) > 0.5 &&
                      !doc.string.contains("<path"), "SVG lost original dimensions, path or gradient")
            labels.append(picture.accessibilityLabel() ?? "")
            if index == 1 {
                try click("查看 SVG 代码")
                try click("复制代码")
                try check(preview() == nil && doc.string.contains(xml) && board.string(forType: .string) == xml,
                          "XML comments or source lost")
                try click("预览 SVG")
                try check(preview() != nil, "source toggle broke SVG preview")
            }
        }
        try check(doc.string.contains("上文") && doc.string.contains("下文"), "raw SVG ate surrounding text")
        let simple = #"<filter id="mist"><feDropShadow/></filter>"#
        let group = #"<g filter="url(#mist)"><ellipse cx="30" cy="30" rx="20" ry="12" fill="orange"/></g>"#
        let local = #"<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">"#
        show([answer(local + group + "<defs>" + simple + "</defs></svg>")])
        try check(preview()?.image?.isValid == true, "default or forward-referenced shadow lost its artwork")
        for blocked in [local + "<defs>" + simple + "</defs>" + String(repeating: group, count: 17) + "</svg>",
                        local + "<defs>" + simple + "</defs><g filter='url(#mist)'>" + group + "</g></svg>",
                        "<!DOCTYPE svg [<!ENTITY e 'text'>]>" + cat, "<?xml-stylesheet href='x'?>" + cat,
                        cat.replacingOccurrences(of: "<g ", with: "<g onclick='x' "),
                        cat.replacingOccurrences(of: "url(#fur)", with: "url(https://example.org/secret)"),
                        cat.replacingOccurrences(of: "url(#softShadow)", with: "url(https://example.org/effect)"),
                        cat.replacingOccurrences(of: "url(#softShadow)", with: "url(#fur)"),
                        cat.replacingOccurrences(of: "<feDropShadow ", with: "<feDropShadow onload='x' "),
                        cat.replacingOccurrences(of: "</filter>", with: "<feDropShadow/></filter>"),
                        cat.replacingOccurrences(of: "</filter>", with: "<filter id='inner'><feDropShadow/></filter></filter>"),
                        cat.replacingOccurrences(of: "<feDropShadow ", with: "<feImage "),
                        cat.replacingOccurrences(of: "160%", with: "99999%"),
                        cat.replacingOccurrences(of: "stdDeviation=\"5\"", with: "stdDeviation=\"1e9\""),
                        cat.replacingOccurrences(of: "</svg>", with: "<script>alert(1)</script></svg>")] {
            show([answer("```svg\n\(blocked)\n```")])
            try check(preview() == nil && doc.string.contains(blocked), "unsafe SVG rendered or discarded")
        }
        for tag in ["html", "swift"] {
            show([answer("```\(tag)\n\(cat)\n```")])
            try check(preview() == nil && doc.string.contains(cat), "SVG overrode explicit \(tag) fence")
            try click("复制代码")
            try check(board.string(forType: .string) == cat, "lost literal SVG in \(tag) fence")
        }
        for opening in ["<!DOCTYPE html>\n<html>", "<HTML lang=\"zh\">"] {
            let document = "\(opening)\n<body>\n\(cat)\n$E_k$\n</body>\n</html>"
            for frame in [String(document.dropLast(7)), document] {
                show([answer("上文\n" + frame)])
                try check(preview() == nil && doc.string.contains(frame) && doc.string.contains("上文"),
                          "raw HTML split into previews or formulas")
                try click("复制代码")
                try check(board.string(forType: .string) == frame, "lost the full HTML document")
            }
            show([answer(document + "\n下文\n" + cat)])
            try check(preview() != nil && doc.string.contains(document) && doc.string.contains("下文"),
                      "HTML swallowed a following illustration")
        }
        return labels
    case "local-vector":
        let drawer = ReadingDrawer(theme)
        window.contentView = drawer
        window.setContentSize(NSSize(width: 380, height: 380))
        let svg = #"<svg viewBox="0 0 64 64"><rect width="64" height="64" fill="red"/></svg>"#
        let page = "```svg\n\(svg)\n```"
        drawer.show(URL(string: "local://selected/vector.md")!) { _ in page }
        func painted() throws -> Bool {
            drawer.layoutSubtreeIfNeeded()
            let area = drawer.text.bounds
            try check(drawer.browser == nil && !drawer.isHidden && !area.isEmpty, "missing local reader")
            let image = NSImage(size: area.size)
            image.lockFocus()
            drawer.text.displayIgnoringOpacity(area, in: NSGraphicsContext.current!)
            image.unlockFocus()
            guard let bytes = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: bytes),
                  let color = bitmap.colorAt(x: bitmap.pixelsWide / 2, y: bitmap.pixelsHigh / 2)?.usingColorSpace(.sRGB)
            else { throw InspectionFailure("local reader did not draw") }
            return color.redComponent > 0.8 && color.greenComponent < 0.3 && color.alphaComponent > 0.8
        }
        let before = try painted()
        try check(before, "reader reserved a blank line instead of rendering SVG")
        guard let toggle = drawer.subviews.flatMap(\.subviews).compactMap({ $0 as? NSButton })
            .first(where: { $0.toolTip == "显示原文" }) else { throw InspectionFailure("no source toggle") }
        toggle.performClick(nil)
        try check(drawer.text.string == page, "missing SVG source document")
        let raw = try painted()
        toggle.performClick(nil)
        let restored = try painted()
        drawer.show(URL(string: "local://selected/grades.md")!) { _ in "|姓名|成绩|\n|---|---|\n|小红|95|" }
        drawer.layoutSubtreeIfNeeded()
        let table = drawer.text
        func fill(_ word: String) throws -> NSColor {
            let start = (table.string as NSString).range(of: word).location
            guard start != NSNotFound, let layout = table.layoutManager else { throw InspectionFailure("missing cell") }
            layout.ensureLayout(forCharacterRange: NSRange(location: start, length: 1))
            let line = layout.lineFragmentUsedRect(forGlyphAt: layout.glyphIndexForCharacter(at: start), effectiveRange: nil)
            let point = NSRect(x: 17, y: floor(line.midY + table.textContainerOrigin.y), width: 1, height: 1)
            guard let pixels = table.bitmapImageRepForCachingDisplay(in: point) else { throw InspectionFailure("no reader pixels") }
            table.cacheDisplay(in: point, to: pixels)
            guard let color = pixels.colorAt(x: 0, y: 0) else { throw InspectionFailure("no reader color") }
            return color
        }
        let head = try fill("姓名"), body = try fill("小红")
        table.setSelectedRange(NSRange(location: 0, length: table.string.utf16.count))
        board.declareTypes([.string], owner: nil)
        let wrote = table.writeSelection(to: board, type: .string)
        let copied = board.string(forType: .string) ?? ""
        try check(wrote && head != body && head.alphaComponent > 0.1 && body.alphaComponent > 0.1 &&
                  copied == "姓名\t成绩\n小红\t95", "reader table: \(head), \(body), \(copied.debugDescription)")
        return [before, raw, restored]
    case "equations":
        let theorem = #"""
        **动能定理公式：**
        $$
        W_{\text{合}}=\Delta E_k=E_{k2}-E_{k1}=\frac{1}{2}mv_2^2-\frac{1}{2}mv_1^2
        $$
        - **$W_{\text{合}}$**：合外力做的总功
        - $E_{k1}=\frac12 mv_1^2$：初动能
        - \(E_{k2}=\frac12 mv_2^2\)：末动能。[出处](https://example.org/work)
        """#
        show([answer(String(theorem.prefix(42)))], live: true)
        show([answer(theorem)])
        let visible = doc.string
        try check(!visible.contains("$") && !visible.contains("\\") && !visible.contains("{") &&
                  visible.contains("Δ") && visible.components(separatedBy: "W合").count == 3,
                  "raw TeX in block or list: \(visible)")
        let heading = try font("动能定理公式：")
        try check(!visible.contains("**") &&
                  matchesFace(heading, expected: theme.chatFont(.readingStrong), sample: "动能定理公式："),
                  "emphasis lost beside equation")
        let normal = try offset("W合"), strong = (visible as NSString).range(of: "W合", options: .backwards).location
        func stroke(at index: Int) -> Double {
            (store.attribute(.strokeWidth, at: index, effectiveRange: nil) as? NSNumber)?.doubleValue ?? 0
        }
        let emphasis = stroke(at: try offset("动能定理公式："))
        try check(emphasis < 0 && stroke(at: normal) == 0 && stroke(at: strong) == emphasis,
                  "formula emphasis flattened: \(stroke(at: normal)), \(stroke(at: strong)), expected \(emphasis)")
        let sub = store.attribute(.baselineOffset, at: try offset("合"), effectiveRange: nil) as? NSNumber
        try check((sub?.doubleValue ?? 0) < 0, "Chinese subscript has no baseline shift")
        try check(visible.components(separatedBy: "⁄").count == 5, "fractions missing in one notation")
        try follow("出处")
        doc.setSelectedRange(NSRange(location: try offset("W合"), length: 2))
        doc.copy(nil)
        let copy = board.string(forType: .string) ?? ""
        view.setFrameSize(NSSize(width: 230, height: 480))
        show([answer(theorem)], name: "narrow")
        try check(doc.string == visible && (doc.layoutManager?.usedRect(for: doc.textContainer!).width ?? .infinity) <= doc.columnWidth + 1,
                  "narrow theorem clipped or changed")
        guard let layout = doc.layoutManager, let container = doc.textContainer else {
            throw InspectionFailure("no equation layout")
        }
        func line(_ word: String) throws -> NSRect {
            layout.lineFragmentUsedRect(forGlyphAt: layout.glyphIndexForCharacter(at: try offset(word)), effectiveRange: nil)
        }
        show([answer("已知\n\n条件\n\n$$W^2$$\n\n其中")])
        let equation = try line("W")
        try check(try (4...6).contains(equation.minY - line("条件").maxY), "detached formula above")
        try check(try (4...6).contains(line("其中").minY - equation.maxY), "detached formula below")
        try check(try line("条件").minY - line("已知").maxY == 11 && doc.string == "已知\n\n条件\n\nW²\n\n其中\n",
                  "formula spacing changed prose or newlines: \(doc.string)")
        for prefix in ["正文", "`flash`"] {
            let body = String(repeating: "版本功能说明与使用示例", count: 6)
            show([answer("- " + prefix + body)])
            let first = layout.glyphIndexForCharacter(at: 3)
            var row = NSRange()
            _ = layout.lineFragmentRect(forGlyphAt: first, effectiveRange: &row)
            let start = layout.boundingRect(forGlyphRange: NSRange(location: first, length: 1), in: container)
            let next = layout.boundingRect(forGlyphRange: NSRange(location: NSMaxRange(row), length: 1), in: container)
            try check(next.minY > start.minY && abs(start.minX - next.minX) <= 1,
                      "list hangs under bullet \(prefix): \(start) and \(next)")
            try check(doc.string == "•  " + prefix.replacingOccurrences(of: "`", with: "") + body + "\n",
                      "list indentation changed content")
        }
        let prose = #"费用 $5 和 $20，`$x_1$`，\$7，$x^2$ 与 $\unknown{a}$。"#
        show([answer(prose)])
        try check(doc.string.contains("$5 和 $20") && doc.string.contains("$x_1$") &&
                  doc.string.contains("$7") && doc.string.contains("x²") && doc.string.contains(#"$\unknown{a}$"#),
                  "escaped text, currency, code or unsupported TeX changed")
        show([answer(#"未完 $x^2"#)], live: true)
        try check(doc.string.contains("$x^2"), "unclosed math dropped")
        show([answer(#"价格 $5、$20。$ \frac{12}{34} $，$y=\sqrt{9}$，$y_1^{10}$"#)])
        try check(doc.string.contains("$5、$20") && doc.string.contains("12⁄34") &&
                  doc.string.contains("√") && !doc.string.contains("\\") && !doc.string.contains("^"),
                  "adjacent math merged with prices or whitespace: \(doc.string)")
        let power = store.attribute(.baselineOffset, at: try offset("10"), effectiveRange: nil) as? NSNumber
        try check((power?.doubleValue ?? 0) > 0, "multi-character exponent has no baseline shift")
        show([answer(#"$\frac{1}{\frac13}$ 与 $\frac{a+b}{2m}$"#)])
        try check(doc.string.contains("1⁄(1⁄3)") && doc.string.contains("(a+b)⁄(2m)"),
                  "ambiguous compound fractions: \(doc.string)")
        show([answer(#"$\sqrt[3]{8}=2$ 与 $\sqrt{9}$"#)])
        let roots = doc.string
        var altered = [String]()
        for invalid in [#"$\frac{1}{}$"#, #"$\sqrt{}$"#, #"$x^{}$"#, #"$x_{ }$"#, #"$\sqrt[3{}$"#] {
            show([answer(invalid)])
            if !doc.string.contains(invalid) { altered.append(invalid) }
        }
        try check(roots.contains("∛(8)") && roots.contains("√(9)") && altered.isEmpty,
                  "incorrect roots: \(roots), silently altered: \(altered)")
        show([answer("$$ W_{合}=\\Delta E_k\n=\\frac{1}{2}mv^2 $$")])
        try check(doc.string.contains("Δ") && doc.string.contains("1⁄2") && !doc.string.contains("$"),
                  "display delimiters across paragraphs leaked")
        show([answer("\\[x^2\\]\n```latex\n\\sqrt{9}\n```")])
        try check(doc.string.contains("√") && !doc.string.contains("\\"), "bracket or LaTeX fence lost")
        return [copy] + links + [doc.string.components(separatedBy: "\n")[0]]
    case "thumbnails":
        var item = answer("图集")
        item.images = try (0..<5).map { index in
            let image = NSImage(size: NSSize(width: 10 + index, height: 16))
            image.lockFocus()
            NSColor.systemOrange.setFill()
            NSRect(origin: .zero, size: image.size).fill()
            image.unlockFocus()
            guard let data = image.tiffRepresentation else { throw InspectionFailure("test image") }
            return data
        }
        var result: [Int] = []
        view.onImage = { images, i in if images == item.images { result = [images.count, i] } }
        show([item])
        let cells = doc.subviews.compactMap { $0 as? TranscriptThumbnail }.sorted { $0.frame.minX < $1.frame.minX }
        try check(cells.count == 5, "missing gallery")
        let frames = cells.map(\.frame)
        for (a,b) in zip(frames, frames.dropFirst()) {
            try check(a.size == b.size && a.minY == b.minY && abs(a.maxX + 3 - b.minX) < 0.01 &&
                      abs(a.width / a.height - 0.75) < 0.01, "gallery dimensions")
        }
        for type in [NSEvent.EventType.mouseEntered, .mouseExited] {
            let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0,
                    windowNumber: window.windowNumber, context: nil, eventNumber: 1, trackingNumber: 0, userData: nil)!
            if type == .mouseEntered { cells[2].mouseEntered(with: event) } else { cells[2].mouseExited(with: event) }
            try check(cells.map(\.frame) == frames && cells[1].imageScale == 1 &&
                      cells[2].imageScale == (type == .mouseEntered ? 1.075 : 1), "incorrect zoom")
        }
        cells[2].performClick(nil)
        var question = TranscriptLine(id: "picture", role: "user", text: "前后", thinking: nil,
                                      images: [item.images[0]])
        question.imageNames = ["原图.png"]
        question.chips = [PromptChip(range: NSRange(location: 1, length: 0), label: "〔图片 #9〕", imageIndex: 0)]
        show([question])
        let userCells = doc.subviews.compactMap { $0 as? TranscriptThumbnail }
        guard let bubble = doc.blocks.first(where: { $0.bubbleWidth > 0 }) else {
            throw InspectionFailure("missing photo bubble")
        }
        try check(userCells.count == 1 && userCells[0].frame.maxY <= bubble.frame.minY &&
                  abs(userCells[0].frame.maxX - bubble.frame.maxX) <= 1 &&
                  doc.string.contains("前〔图片 #9〕后"), "sent photo or chip misplaced")
        let markers = doc.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }
        try check(markers.count == 1 && markers[0].rootView.title == "图片 9" && markers[0].rootView.symbol == "photo"
                  && markers[0].rootView.inline && markers[0].rootView.palette.ink == theme.palette.ink
                  && markers[0].frame.width > 50 && bubble.frame.contains(markers[0].frame)
                  && markers[0].hitTest(.zero) == nil, "bubble used literal label or misplaced the badge")
        let before = try offset("前")
        try checkBadgeBaseline(markers[0], at: before)
        doc.badges.animate(bubble.range, dy: 3.5, alpha: 0.8)
        try checkBadgeBaseline(markers[0], at: before, dy: 3.5)
        doc.badges.animate(bubble.range, dy: 0, alpha: 1)
        try checkBadgeBaseline(markers[0], at: before)
        let photo = userCells[0]
        try check(photo.toolTip == "#9  原图.png" && photo.accessibilityLabel() == photo.toolTip,
                  "thumbnail lost its local name or tag number")
        try check(photo.title.isEmpty && !photo.subviews.contains(where: { $0 is NSTextField }),
                  "filename painted over the photo")
        let later = (1...7).map { index in
            TranscriptLine(id: "later-\(index)", role: "assistant",
                           text: String(repeating: "后续段落\n", count: 8), thinking: nil)
        }
        show([answer("前一轮回复"), question] + later)
        view.reveal(question.id)
        guard let historicPhoto = doc.subviews.compactMap({ $0 as? TranscriptThumbnail }).first else {
            throw InspectionFailure("missing historic thumbnail")
        }
        try check(pane.documentVisibleRect.contains(NSPoint(x: historicPhoto.frame.midX, y: historicPhoto.frame.midY)),
                  "jump to historic photo hid its thumbnail")
        var openedPhoto = false
        view.onImage = { images, index in openedPhoto = images == question.images && index == 0 }
        historicPhoto.performClick(nil)
        try check(openedPhoto && view.selectedImageNumbers == [9], "historic preview lost the original image or tag number")
        view.reveal(question.id, matching: "后")
        try check((doc.string as NSString).substring(with: doc.selectedRange()) == "后",
                  "search did not select the matching prompt text")
        var pure = TranscriptLine(id: "pure", role: "user", text: "", thinking: nil,
                                  images: Array(item.images.prefix(2)))
        pure.chips = [0, 1].map { index in
            PromptChip(range: NSRange(location: 0, length: 0), label: "〔图片 #\(index + 1)〕", imageIndex: index)
        }
        show([pure])
        guard let pureBubble = doc.blocks.first(where: { $0.bubbleWidth > 0 }) else {
            throw InspectionFailure("pure images lost their badge bubble")
        }
        let pureTags = doc.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }.sorted { $0.frame.minX < $1.frame.minX }
        let purePhotos = doc.subviews.compactMap { $0 as? TranscriptThumbnail }
        try check(pureBubble.source == "" && pureBubble.chips.count == 2 && purePhotos.count == 2 &&
                  purePhotos.allSatisfy { $0.frame.maxY <= pureBubble.frame.minY } &&
                  pureTags.map { $0.rootView.title } == ["图片 1", "图片 2"] &&
                  pureTags.allSatisfy { $0.rootView.symbol == "photo" && !$0.isHiddenOrHasHiddenAncestor &&
                      $0.frame.width > 50 && pureBubble.frame.contains($0.frame) } &&
                  pureTags[0].frame.midY == pureTags[1].frame.midY && pureTags[0].frame.maxX <= pureTags[1].frame.minX,
                  "image bubble \(pureBubble.frame), photos \(purePhotos.map(\.frame)), " +
                  "badges \(pureTags.map(\.frame)) \(pureTags.map { $0.rootView.title }) \(pureTags.map { $0.rootView.symbol })")
        var shown: Int?
        view.onImage = { images, index in if images == pure.images { shown = index } }
        try check(pureTags[1].accessibilityPerformPress() && shown == 1, "inline image badge did not open its own picture")
        var partial = pure
        partial.images = [pure.images[1]]
        partial.imageIndices = [1]
        show([partial])
        var partialIndex: Int?
        view.onImage = { _, i in partialIndex = i }
        let second = doc.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }.first { $0.rootView.title == "图片 2" }
        try check(second?.accessibilityPerformPress() == true && partialIndex == 0 && view.selectedImageNumbers == [2],
                  "partial image preview opened a neighbor")
        var mixed = TranscriptLine(id: "mixed", role: "user", text: "前📎文档段落session://abc@s:sample后", thinking: nil)
        mixed.chips = [
            PromptChip(range: .init(location: 3, length: 2), label: "〔文档 #1〕"),
            PromptChip(range: .init(location: 5, length: 2), label: "〔粘贴 #2〕"),
            PromptChip(range: .init(location: 7, length: 13), label: "〔引用 #3〕", reference: .init(kind: "chat", title: "设计")),
            PromptChip(range: .init(location: 20, length: 9), label: "〔引用 #4〕", reference: .init(kind: "s", title: "sample"))
        ]
        var opened = [String]()
        doc.badges.present = { panel, _ in
            if !panel.field.isEditable && panel.contentView is Panel && panel.done.superview == nil {
                opened.append(panel.field.string)
            }
        }
        show([mixed])
        let tags = doc.subviews.compactMap { $0 as? NSHostingView<DesktopBadge> }
        try check(tags.map { $0.rootView.title } == ["文档 1", "粘贴 2", "设计", "sample"], "mixed badges changed")
        for tag in tags {
            try checkBadgeBaseline(tag, at: offset("前"))
            let point = NSPoint(x: tag.frame.midX, y: tag.frame.midY)
            try check(tag.hitTest(point) === tag && tag.accessibilityPerformPress(), "badge activation missing")
        }
        try check(opened == ["文档", "段落", "设计", "sample"], "wrong excerpt or leaked reference data")
        show([], name: "two")
        try check(!tags[0].accessibilityPerformPress() && opened.count == 4, "detached badge still active")
        try check(cells.allSatisfy { $0.superview == nil }, "stale thumbnails")
        view.render([question], conversation: "two", streamingID: nil, submitted: question.id)
        view.layoutSubtreeIfNeeded()
        guard let row = doc.blocks.first(where: { $0.bubbleWidth > 0 }),
              let sent = doc.subviews.compactMap({ $0 as? NSHostingView<DesktopBadge> }).first else {
            throw InspectionFailure("missing inline badge at submission")
        }
        let shift = doc.bubbleFrame(row).minY - row.frame.minY
        try check((shift > 0) == theme.animatesControls, "unexpected first frame of sent bubble")
        try checkBadgeBaseline(sent, at: offset("前"), dy: shift)
        return result
    default:
        let diff = String(repeating: "+1234567890\n-abcdefg\n", count: 2100)
        var lines = BlockCategory.allCases.enumerated().map { i, category in
            TranscriptLine(id: "category\(i)", role: "assistant", text: "内容\(i)", thinking: nil, category: category)
        }
        lines[0] = TranscriptLine(id: "first", role: "assistant", text: "段首", thinking: "公开摘要")
        show(lines + [answer("```diff\n" + diff + "+旧段")], live: true)
        show(lines + [answer("```diff\n" + diff + "+新段\n```")])
        let expected = doc.string
        try check(expected.contains(diff + "+新段") && !expected.contains("旧段") &&
                  expected.components(separatedBy: "+1234567890").count == 2101, "corrupted diff")
        view.toggleThinking()
        view.layoutSubtreeIfNeeded()
        try check(doc.string.contains("公开摘要") && doc.string.contains("段首"), "missing public summary")
        view.toggleThinking()
        show([], name: "two")
        show(lines + [answer("```diff\n" + diff + "+新段\n```")])
        try check(doc.string == expected, "reconstructed different content")
        return ["文件读取", "文件编辑", "命令执行", "网页与搜索", "任务与计划", "记忆与元数据"].filter { expected.contains($0) }
    }
}
