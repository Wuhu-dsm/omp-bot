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
        case gallery([Data], Range<Int>, CGFloat, [String])
    }
    let text = NSMutableAttributedString()
    private(set) var parts: [(NSRange, Part)] = []
    private let theme: DesktopAppearance
    private let width: CGFloat
    private let relativeTo: URL?
    private var palette: Palette { theme.palette }
    private var lineHeight: CGFloat { theme.hasScenery ? 25 : 22 }

    init(_ line: TranscriptLine, theme: DesktopAppearance, width: CGFloat, sources: Set<String>, relativeTo: URL? = nil) {
        self.theme = theme
        self.relativeTo = relativeTo
        self.width = width
        if let title = line.category.title {
            append(NSAttributedString(string: title, attributes: [
                .foregroundColor: palette.accent, .font: theme.font(13, weight: .semibold)
            ]), height: 26)
        }
        if !line.text.isEmpty {
            if line.role == "assistant" && line.category == .markdownText {
                parse(line.text, id: line.id, sources: sources)
            } else {
                let language = line.category == .fileEdit ? "diff" : "text"
                append(CodeStyle.attributed(line.text, language: language, theme: theme), height: lineHeight)
            }
        }
        if !line.images.isEmpty { gallery(line.images, names: line.imageNames) }
        if text.length == 0 { reserved(lineHeight) }
        let last = text.length - 1
        let end = (text.string as NSString).paragraphRange(for: NSRange(location: last, length: 0))
        if let style = text.attribute(.paragraphStyle, at: last, effectiveRange: nil) as? NSParagraphStyle,
           let copy = style.mutableCopy() as? NSMutableParagraphStyle {
            copy.paragraphSpacing += 14
            text.addAttribute(.paragraphStyle, value: copy, range: end)
        }
    }

    private func append(_ body: NSAttributedString, height: CGFloat, indent: CGFloat = 0,
                        gap: CGFloat = 0, columns: Int = 0) {
        let start = text.length
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = height
        style.maximumLineHeight = height
        style.paragraphSpacing = gap
        style.firstLineHeadIndent = indent
        style.headIndent = indent
        style.tailIndent = -indent
        if columns > 1 {
            style.tabStops = (1..<columns).map {
                NSTextTab(textAlignment: .left, location: width * CGFloat($0) / CGFloat(columns))
            }
        }
        text.append(body)
        text.append(NSAttributedString(string: "\n", attributes: [.font: theme.font(14)]))
        text.addAttribute(.paragraphStyle, value: style, range: NSRange(location: start, length: text.length - start))
    }

    private func reserved(_ height: CGFloat, gap: CGFloat = 0) {
        append(NSAttributedString(string: "\u{200b}", attributes: [.font: theme.font(10)]), height: height, gap: gap)
    }

    private func gallery(_ images: [Data], names: [String]) {
        let columns = min(images.count, 5)
        let side = min(168, max(1, (width - CGFloat(columns - 1) * 3) / CGFloat(columns)))
        for i in stride(from: 0, to: images.count, by: columns) {
            let start = text.length
            reserved(side * 4 / 3, gap: 3)
            parts.append((NSRange(location: start, length: 1),
                          .gallery(images, i..<min(images.count, i + columns), side, names)))
        }
    }

    private func fence(_ source: String, language: String, key: String, sources: Set<String>) {
        let start = text.length
        let graphic = Diagram.preview(language, source, theme: theme)
        let preview = sources.contains(key) ? nil : graphic
        reserved(34)
        if let preview {
            let scale = min((max(1, width - 24)) / preview.size.width, 350 / preview.size.height)
            reserved(max(54, ceil(preview.size.height * scale) + 12), gap: 10)
        } else {
            let code = CodeStyle.attributed(source, language: language, theme: theme)
            append(code, height: 20, indent: 13)
            reserved(12, gap: 10)
        }
        parts.append((NSRange(location: start, length: text.length - start - 1),
                      .code(language: language, source: source, preview: preview, key: graphic == nil ? nil : key)))
    }

    private func parse(_ source: String, id: String, sources: Set<String>) {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0
        while i < lines.count {
            let raw = lines[i]
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            i += 1
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") || trimmed == "$$" {
                let marker = String(trimmed.prefix { $0 == trimmed.first })
                let language = marker == "$$" ? "math" :
                    String(trimmed.dropFirst(marker.count).split(whereSeparator: \.isWhitespace).first ?? "").lowercased()
                let start = i
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces) != marker { i += 1 }
                let literal = lines[start..<i].joined(separator: "\n")
                if ["math", "latex", "tex"].contains(language) {
                    append(formula(literal), height: 31, indent: 12)
                } else {
                    fence(literal, language: language, key: "\(id):\(start)", sources: sources)
                }
                i += 1
                continue
            }
            if trimmed.hasPrefix("$$"), trimmed.hasSuffix("$$"), trimmed.count > 4 {
                append(formula(String(trimmed.dropFirst(2).dropLast(2))), height: 31, indent: 12)
                continue
            }
            if trimmed.lowercased().hasPrefix("<iframe") {
                let prompt = NSMutableAttributedString(string: "打开链接", attributes: [.font: theme.font(14), .foregroundColor: palette.secondary])
                if let range = trimmed.range(of: #"(?i)\bsrc\s*=\s*["'][^"']+["']"#, options: .regularExpression),
                   let src = trimmed[range].split(whereSeparator: { $0 == "\"" || $0 == "'" }).last,
                   let url = URL(string: String(src)), Self.accept(url) {
                    prompt.addAttribute(.link, value: url, range: NSRange(location: 0, length: prompt.length))
                } else { prompt.mutableString.setString("不支持的内嵌链接") }
                append(prompt, height: 26)
                continue
            }
            if trimmed.hasPrefix("|"), i < lines.count,
               lines[i].range(of: #"^\s*\|[\s:|-]+\|\s*$"#, options: .regularExpression) != nil, lines[i].contains("---") {
                let first = i - 1
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") { i += 1 }
                for row in first..<i where row != first + 1 {
                    let cells = lines[row].trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "|"))
                        .components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
                    let formatted = inline(cells.joined(separator: "\t"), weight: row == first ? .bold : .regular)
                    append(formatted, height: 27, indent: 5, columns: min(64, cells.count))
                }
                continue
            }
            let heading = raw.prefix(while: { $0 == "#" }).count
            if (1...6).contains(heading), raw.dropFirst(heading).first == " " {
                let size = CGFloat(max(15, 23 - 2 * heading))
                append(inline(String(raw.dropFirst(heading + 1)), size: size, weight: .bold), height: size + 11, gap: 4)
            } else if raw.hasPrefix("> ") {
                append(inline("▏ " + raw.dropFirst(2)), height: lineHeight, indent: 8)
            } else if raw.hasPrefix("- ") || raw.hasPrefix("* ") {
                append(inline("•  " + raw.dropFirst(2)), height: lineHeight, indent: 6)
            } else if raw.contains("\u{1b}[") {
                append(CodeStyle.attributed(raw, language: "ansi", theme: theme), height: lineHeight)
            } else {
                append(inline(raw), height: raw.isEmpty ? 11 : lineHeight)
            }
        }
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

    private func inline(_ source: String, size: CGFloat = 14, weight: NSFont.Weight = .regular) -> NSAttributedString {
        let normal: [NSAttributedString.Key: Any] = [.font: theme.font(size, weight: weight), .foregroundColor: palette.ink]
        let input = explicitLinks(source)
        guard input.contains(where: { "*_[~`<\\".contains($0) }),
              let markup = try? AttributedString(markdown: input, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        else { return NSAttributedString(string: source, attributes: normal) }
        let line = NSMutableAttributedString()
        for run in markup.runs {
            var attrs = normal
            let intent = run.inlinePresentationIntent ?? []
            if intent.contains(.code) {
                attrs[.font] = theme.font(size - 1, mono: true)
                attrs[.backgroundColor] = palette.hover
            } else {
                var face = theme.font(size, weight: intent.contains(.stronglyEmphasized) ? .bold : weight)
                if intent.contains(.emphasized) { face = NSFontManager.shared.convert(face, toHaveTrait: .italicFontMask) }
                attrs[.font] = face
            }
            if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            var visible = String(markup[run.range].characters)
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
        return line
    }

    private func formula(_ source: String) -> NSAttributedString {
        var text = source
        for (name, value) in [("alpha", "α"), ("beta", "β"), ("gamma", "γ"), ("pi", "π"), ("sum", "∑"),
                              ("times", "×"), ("cdot", "·"), ("infty", "∞"), ("int", "∫"), ("leq", "≤"), ("geq", "≥")] {
            text = text.replacingOccurrences(of: "\\" + name, with: value)
        }
        text = text.replacingOccurrences(of: #"\\frac\{([^{}]+)\}\{([^{}]+)\}"#, with: "($1)⁄($2)", options: .regularExpression)
            .replacingOccurrences(of: #"\\sqrt\{([^{}]+)\}"#, with: "√($1)", options: .regularExpression)
        for (n, digit) in "⁰¹²³⁴⁵⁶⁷⁸⁹".enumerated() {
            text = text.replacingOccurrences(of: "^\(n)", with: String(digit))
        }
        if text.contains("\\") || text.contains("{") || text.contains("}") {
            return NSAttributedString(string: source, attributes: [.font: theme.font(13, mono: true), .foregroundColor: palette.ink])
        }
        return NSAttributedString(string: text, attributes: [.font: NSFont(name: "STIX Two Math", size: 18) ?? theme.font(18),
                                                            .foregroundColor: palette.ink])
    }
}
