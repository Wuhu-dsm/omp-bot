import AppKit
import OmpClient

extension BlockCategory {
    var title: String? {
        switch self {
        case .markdownText: nil
        case .thinking: "思考过程"
        case .fileRead: "文件读取"
        case .fileEdit: "文件编辑"
        case .shellExec: "命令执行"
        case .webAndSearch: "网页与搜索"
        case .agentAndPlan: "任务与计划"
        case .memoryAndMeta: "记忆与元数据"
        }
    }
}

/// One continuous TextKit selection. Non-text controls occupy reserved lines, never copied as content.
@MainActor
final class ReadingMarkup {
    enum Part {
        case code(language: String, source: String, preview: NSImage?, key: String?)
        case table([Int])
        case gallery([Data], Range<Int>, CGSize, [String], [Int?], alignedRight: Bool)
    }
    let text = NSMutableAttributedString()
    private(set) var headings: [NSRange] = []
    private(set) var parts: [(NSRange, Part)] = []
    private let theme: DesktopAppearance
    private let width: CGFloat
    private let relativeTo: URL?
    private var palette: Palette { theme.palette }
    private var lineHeight: CGFloat {
        max(GlassTextRole.readingBody.lineHeight, theme.chatFont(.readingBody).pointSize + 9)
    }

    private func textFont(_ role: GlassTextRole) -> NSFont {
        role == .readingBody || role == .readingStrong ? theme.chatFont(role) : theme.font(role)
    }

    init(_ line: TranscriptLine, theme: DesktopAppearance, width: CGFloat, sources: Set<String>,
         relativeTo: URL? = nil, streaming: Bool = false) {
        self.theme = theme
        self.relativeTo = relativeTo
        self.width = width
        if let title = line.category.title {
            append(NSAttributedString(string: title, attributes: [
                .foregroundColor: palette.accent, .font: theme.font(.labelStrong)
            ]), height: 26)
        }
        if !line.text.isEmpty {
            if line.role == "assistant" && line.category == .markdownText {
                parse(line.text, id: line.id, sources: sources, streaming: streaming)
            } else {
                let language = line.category == .fileEdit ? "diff" : "text"
                append(CodeStyle.attributed(line.text, language: language, theme: theme), height: lineHeight)
            }
        }
        if !line.images.isEmpty { gallery(line) }
        if text.length == 0 { reserved(lineHeight) }
        let last = text.length - 1
        let end = (text.string as NSString).paragraphRange(for: NSRange(location: last, length: 0))
        if let style = text.attribute(.paragraphStyle, at: last, effectiveRange: nil) as? NSParagraphStyle,
           style.textBlocks.isEmpty, let copy = style.mutableCopy() as? NSMutableParagraphStyle {
            // Rich blocks already reserve a trailing gap. Keep one interval between turns.
            if line.role == "assistant", relativeTo == nil { copy.paragraphSpacing = 30 }
            else { copy.paragraphSpacing += 14 }
            text.addAttribute(.paragraphStyle, value: copy, range: end)
        }
    }

    private func append(_ body: NSAttributedString, height: CGFloat, indent: CGFloat = 0,
                        gap: CGFloat = 0, hanging: CGFloat = 0) {
        let start = text.length
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = height
        style.maximumLineHeight = height
        style.paragraphSpacing = gap
        style.firstLineHeadIndent = indent
        style.headIndent = indent + hanging
        style.tailIndent = -indent
        text.append(body)
        text.append(NSAttributedString(string: "\n", attributes: [.font: theme.chatFont(.readingBody)]))
        text.addAttribute(.paragraphStyle, value: style, range: NSRange(location: start, length: text.length - start))
    }

    private func reserved(_ height: CGFloat, gap: CGFloat = 0) {
        append(NSAttributedString(string: "\u{200b}", attributes: [.font: theme.font(.micro)]), height: height, gap: gap)
    }

    private func gallery(_ line: TranscriptLine) {
        let images = line.images, user = line.role == "user"
        let indices = line.imageIndices.isEmpty ? Array(images.indices) : line.imageIndices
        let names = indices.map { line.imageNames.indices.contains($0) ? line.imageNames[$0] : "" }
        let numbers = indices.map { index in line.chips.first { $0.imageIndex == index }?.attachmentNumber }
        let columns = min(images.count, 5)
        let side = min(user ? 80 : 168, max(1, (width - CGFloat(columns - 1) * 3) / CGFloat(columns)))
        let size = CGSize(width: side, height: user && images.count == 1 ? side : side * 4 / 3)
        for i in stride(from: 0, to: images.count, by: columns) {
            let start = text.length
            reserved(size.height, gap: user ? 8 : 3)
            parts.append((NSRange(location: start, length: 1),
                          .gallery(images, i..<min(images.count, i + columns), size, names, numbers, alignedRight: user)))
        }
    }

    private func fence(_ source: String, language: String, key: String, sources: Set<String>, incomplete: Bool = false) {
        let start = text.length
        let graphic = incomplete ? nil : Diagram.preview(language, source, theme: theme)
        let preview = sources.contains(key) ? nil : graphic
        if relativeTo != nil {
            if let preview {
                let ratio = min(max(width - 24, 1) / preview.size.width, 350 / preview.size.height)
                let attachment = NSTextAttachment()
                attachment.image = preview
                attachment.bounds = .init(x: 0, y: 0, width: preview.size.width * ratio, height: preview.size.height * ratio)
                append(NSAttributedString(attachment: attachment), height: ceil(attachment.bounds.height) + 8, gap: 10)
            } else {
                append(CodeStyle.attributed(source, language: language, theme: theme), height: 20, gap: 10)
            }
            return
        }
        reserved(40)
        if let preview {
            let scale = min((max(1, width - 24)) / preview.size.width, 350 / preview.size.height)
            reserved(max(54, ceil(preview.size.height * scale) + 12), gap: 10)
        } else {
            let code = CodeStyle.attributed(source, language: language, theme: theme)
            append(code, height: 21, indent: 15)
            reserved(12, gap: 10)
        }
        parts.append((NSRange(location: start, length: text.length - start - 1),
                      .code(language: language, source: source, preview: preview, key: graphic == nil ? nil : key)))
    }

    private func endOfBlock(_ lines: [String], from start: Int, closing: String) -> Int? {
        let math = closing != "</svg>"
        var budget = math ? 8_196 : 256 * 1024
        for index in start..<lines.count {
            let line = lines[index].trimmingCharacters(in: .whitespaces)
            budget -= lines[index].utf8.count + 1
            if budget < 0 || line.hasPrefix("```") || line.hasPrefix("~~~") { break }
            let body = line.dropFirst(index == start && math ? 2 : 0)
            if let match = body.range(of: closing) {
                return match.upperBound == body.endIndex ? index : nil
            }
            if index > start && math && (body.isEmpty || body.hasPrefix("\\[")) { break }
        }
        return nil
    }

    private func parse(_ source: String, id: String, sources: Set<String>, streaming: Bool) {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        // Give Foundation complete paragraphs, including soft line breaks. A structural
        // boundary ends inline emphasis even when the streamed paragraph is incomplete.
        var prose: [String] = []
        func flushProse() {
            guard !prose.isEmpty else { return }
            append(inline(prose.joined(separator: "\n")), height: lineHeight)
            prose.removeAll(keepingCapacity: true)
        }
        // Preserve blank paragraphs in the selection, compacting only the ones next to display math.
        let compact: CGFloat = 5
        var blank: Int?, formulaEnd: Int?
        func display(_ literal: String) {
            if let blank, blank + 1 == text.length {
                let style = NSMutableParagraphStyle()
                style.minimumLineHeight = compact
                style.maximumLineHeight = compact
                text.addAttribute(.paragraphStyle, value: style, range: NSRange(location: blank, length: 1))
            }
            append(formula(literal), height: 32, indent: 12)
            formulaEnd = text.length
        }
        var i = 0
        while i < lines.count {
            let raw = lines[i]
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            i += 1
            if trimmed.hasPrefix("$$") || trimmed.hasPrefix("\\[") {
                let close = trimmed.hasPrefix("$$") ? "$$" : "\\]"
                if let end = endOfBlock(lines, from: i - 1, closing: close) {
                    let source = lines[(i - 1)...end].joined(separator: "\n").trimmingCharacters(in: .whitespaces)
                    let literal = String(source.dropFirst(2).dropLast(2)).trimmingCharacters(in: .whitespacesAndNewlines)
                    flushProse()
                    display(literal)
                    i = end + 1
                    continue
                }
            }
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                flushProse()
                let marker = String(trimmed.prefix { $0 == trimmed.first })
                let language = String(trimmed.dropFirst(marker.count).split(whereSeparator: \.isWhitespace).first ?? "").lowercased()
                let start = i
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces) != marker { i += 1 }
                let incomplete = streaming && i == lines.count
                let literal = lines[start..<i].joined(separator: "\n")
                let opening = literal.drop(while: \.isWhitespace)
                if ["", "svg", "xml", "image/svg+xml"].contains(language),
                   opening.hasPrefix("<svg") ||
                    ((opening.hasPrefix("<?xml ") || opening.hasPrefix("<!--")) && opening.contains("<svg")) {
                    fence(literal, language: "svg", key: "\(id):\(start)", sources: sources, incomplete: incomplete)
                } else if !incomplete, ["math", "latex", "tex"].contains(language) {
                    display(literal)
                } else {
                    fence(literal, language: language, key: "\(id):\(start)", sources: sources, incomplete: incomplete)
                }
                i += 1
                continue
            }
            if trimmed.first == "<",
               trimmed.range(of: #"(?i)^<(?:!doctype\s+html|html)(?=\s|>|$)"#, options: .regularExpression) != nil {
                flushProse()
                let start = i - 1
                while i < lines.count && lines[i - 1].range(of: #"(?i)</html\s*>"#, options: .regularExpression) == nil {
                    i += 1
                }
                fence(lines[start..<i].joined(separator: "\n"), language: "html",
                      key: "\(id):\(start)", sources: sources)
                continue
            }
            if trimmed.hasPrefix("<svg") || trimmed.hasPrefix("<?xml "),
               let end = endOfBlock(lines, from: i - 1, closing: "</svg>") {
                flushProse()
                let literal = lines[(i - 1)...end].joined(separator: "\n")
                fence(literal, language: "svg", key: "\(id):\(i - 1)", sources: sources)
                i = end + 1
                continue
            }
            if trimmed.lowercased().hasPrefix("<iframe") {
                flushProse()
                let prompt = NSMutableAttributedString(string: "打开链接", attributes: [.font: theme.font(.body), .foregroundColor: palette.secondary])
                if let range = trimmed.range(of: #"(?i)\bsrc\s*=\s*["'][^"']+["']"#, options: .regularExpression),
                   let src = trimmed[range].split(whereSeparator: { $0 == "\"" || $0 == "'" }).last,
                   let url = URL(string: String(src)), Self.accept(url) {
                    prompt.addAttribute(.link, value: url, range: NSRange(location: 0, length: prompt.length))
                } else { prompt.mutableString.setString("不支持的内嵌链接") }
                append(prompt, height: 26)
                continue
            }
            if trimmed.contains("|"), i < lines.count, let table = TranscriptTable(lines, start: i - 1) {
                flushProse()
                let start = text.length
                let rows = table.append(to: text, width: width, header: palette.hover, rule: palette.line) { value, heading in
                    inline(value, role: heading ? .readingStrong : .readingBody)
                }
                parts.append((NSRange(location: start, length: text.length - start), .table(rows)))
                i = table.end
                continue
            }
            let heading = raw.prefix(while: { $0 == "#" }).count
            if (1...6).contains(heading), raw.dropFirst(heading).first == " " {
                flushProse()
                let roles: [GlassTextRole] = [.readingTitle1, .readingTitle2, .readingTitle3,
                                              .readingTitle4, .readingTitle5, .readingTitle6]
                let role = roles[heading - 1]
                let title = inline(String(raw.dropFirst(heading + 1)), role: role)
                if title.length > 0 { headings.append(NSRange(location: text.length, length: title.length)) }
                append(title, height: role.lineHeight, gap: 4)
            } else if raw.hasPrefix("> ") {
                flushProse()
                let quote = NSMutableAttributedString(attributedString: inline(String(raw.dropFirst(2))))
                quote.addAttribute(.foregroundColor, value: palette.secondary,
                                   range: NSRange(location: 0, length: quote.length))
                append(quote, height: lineHeight, indent: 16)
            } else if raw.hasPrefix("- ") || raw.hasPrefix("* ") {
                flushProse()
                let marker = "•  "
                let item = inline(marker + raw.dropFirst(2))
                let prefix = item.attributedSubstring(from: NSRange(location: 0, length: marker.utf16.count))
                append(item, height: lineHeight, indent: 6, hanging: prefix.size().width)
            } else if raw.contains("\u{1b}[") {
                flushProse()
                append(CodeStyle.attributed(raw, language: "ansi", theme: theme), height: lineHeight)
            } else if trimmed.isEmpty {
                flushProse()
                if raw.isEmpty { blank = text.length }
                append(inline(raw), height: raw.isEmpty ? (formulaEnd == text.length ? compact : 11) : lineHeight)
            } else {
                prose.append(raw)
            }
        }
        flushProse()
    }

    static func accept(_ url: URL) -> Bool {
        PreviewPolicy.accept(url)
    }

    // Delimit raw URLs before Foundation consumes an adjacent Chinese comma and the next link.
    private static let bare = try! NSRegularExpression(pattern: #"(?i)(?<![<(])\b(?:https?|local)://[^\s<>，。；、！？「」【】'"\x60]+(?<![.,;!?])"#)

    private func explicitLinks(_ source: String) -> String {
        guard source.contains("://") else { return source }
        let raw = source as NSString
        let result = NSMutableString(string: source)
        var cursor = 0, inCode = false, displacement = 0
        for match in Self.bare.matches(in: source, range: NSRange(location: 0, length: raw.length)) {
            let between = raw.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
            if between.filter({ $0.asciiValue == 96 }).count % 2 == 1 { inCode.toggle() }
            cursor = NSMaxRange(match.range)
            if inCode { continue }
            result.insert(">", at: cursor + displacement)
            result.insert("<", at: match.range.location + displacement)
            displacement += 2
        }
        return result as String
    }

    private func inline(_ source: String, role: GlassTextRole = .readingBody) -> NSAttributedString {
        MathText.inline(source, size: textFont(role).pointSize, ink: palette.ink, code: theme.font(.code)) { markdown($0, role: role) }
    }

    // Foundation treats punctuation against a word as a delimiter boundary. A temporary
    // word joiner lets it resolve strong intent beside CJK punctuation without visible spaces.
    private static let strongBoundary = try! NSRegularExpression(
        pattern: #"(?<=[\p{P}&&[^*\\]])(?=(\*\*[^\s*\\]))|(?<=([^\s*\\]\*\*))(?=[\p{P}&&[^*\\]])"#
    )

    private static let joiner = "\u{2060}"

    private static func parseInline(_ input: String) throws -> (AttributedString, Bool) {
        let range = NSRange(location: 0, length: input.utf16.count)
        let boundaries = input.contains("**") ? strongBoundary.matches(in: input, range: range) : []
        let original = try AttributedString(markdown: input, options: .init(
            interpretedSyntax: .inlineOnlyPreservingWhitespace, appliesSourcePositionAttributes: !boundaries.isEmpty
        ))
        guard !boundaries.isEmpty, !original.characters.contains(Character(joiner)) else { return (original, false) }

        // Only touch visible prose. Link destinations and code can themselves contain "**".
        let prose = NSMutableIndexSet()
        var unresolved = false
        for run in original.runs where run.link == nil && run.imageURL == nil &&
            run.inlinePresentationIntent?.contains(.code) != true {
            guard let position = run.markdownSourcePosition, let span = Range(position, in: input) else { continue }
            prose.add(in: NSRange(span, in: input))
            if !unresolved { unresolved = String(original[run.range].characters).contains("**") }
        }
        guard unresolved else { return (original, false) }
        let prepared = NSMutableString(string: input)
        for match in boundaries.reversed() {
            let adjacent = match.range(at: 1).location == NSNotFound ? match.range(at: 2) : match.range(at: 1)
            if prose.intersects(in: adjacent) { prepared.insert(joiner, at: match.range.location) }
        }
        let corrected = try AttributedString(markdown: prepared as String,
                                             options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return (corrected, true)
    }

    private func markdown(_ source: String, role: GlassTextRole) -> NSAttributedString {
        let normal: [NSAttributedString.Key: Any] = [
            .font: textFont(role), .foregroundColor: palette.ink,
            .kern: role == .readingBody || role == .readingStrong ? 0.3 : 0,
        ]
        let input = explicitLinks(source)
        guard input.contains(where: { "*_[~`<\\&".contains($0) }) else {
            return NSAttributedString(string: source, attributes: normal)
        }
        guard let (markup, joined) = try? Self.parseInline(input) else {
            return NSAttributedString(string: source, attributes: normal)
        }
        let line = NSMutableAttributedString()
        for run in markup.runs {
            var attrs = normal
            let intent = run.inlinePresentationIntent ?? []
            if intent.contains(.code) {
                let size = role == .readingBody || role == .readingStrong ? GlassTextRole.code.size : max(12, role.size - 2)
                attrs[.font] = theme.font(.code, size: size)
                attrs[.kern] = 0
                attrs[InlineCode.attribute] = size
            } else if intent.contains(.stronglyEmphasized) || intent.contains(.emphasized) {
                attrs[.font] = textFont(role == .readingBody ? .readingStrong : role)
                // Negative percentages stroke and fill the bundled W05 face without changing advances.
                attrs[.strokeWidth] = intent.contains(.stronglyEmphasized) ? -2.6 : -1.0
            }
            if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            var visible = String(markup[run.range].characters)
            if joined { visible = visible.replacingOccurrences(of: Self.joiner, with: "") }
            if let url = run.link ?? run.imageURL {
                if Self.accept(url) { attrs[.link] = url }
                else if let relativeTo, PreviewPolicy.relative(url.relativeString, to: relativeTo),
                        let target = URL(string: url.relativeString, relativeTo: relativeTo)?.absoluteURL {
                    attrs[.link] = target
                }
                if run.imageURL != nil { visible = visible.isEmpty ? "查看图片" : "图片 · " + visible }
            }
            line.append(NSAttributedString(string: visible, attributes: attrs))
        }
        InlineCode.spaceRuns(in: line)
        return line
    }

    private func formula(_ source: String) -> NSAttributedString {
        MathText.render(source, size: 19, ink: palette.ink)
            ?? NSAttributedString(string: source, attributes: [.font: theme.font(.code), .foregroundColor: palette.ink])
    }
}
