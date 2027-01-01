import AppKit

private let columnSeparator = NSAttributedString.Key("catboy.tableColumn")

extension NSAttributedString {
    // TextKit lays out one paragraph per cell. Search and copy expose one line per row.
    var withTableTabs: NSAttributedString {
        var result: NSMutableAttributedString?
        enumerateAttribute(columnSeparator, in: NSRange(location: 0, length: length)) { marker, range, _ in
            guard marker != nil else { return }
            if result == nil { result = NSMutableAttributedString(attributedString: self) }
            result?.mutableString.replaceCharacters(in: range, with: String(repeating: "\t", count: range.length))
        }
        return result ?? self
    }
}

struct TranscriptTable {
    static let before: CGFloat = 6
    static let after: CGFloat = 30
    private let alignment: [NSTextAlignment]
    private let rows: [[String]]
    let end: Int

    private static func cells(_ line: String) -> [String] {
        let source = line.trimmingCharacters(in: .whitespaces)
        var values = [String](), value = ""
        var escaped = false, code = false
        for c in source {
            if escaped {
                if c != "|" { value.append("\\") }
                value.append(c)
                escaped = false
            } else if c == "\\" {
                escaped = true
            } else if c == "|" && !code {
                values.append(value.trimmingCharacters(in: .whitespaces))
                value = ""
            } else {
                if c.asciiValue == 96 { code.toggle() }
                value.append(c)
            }
        }
        if escaped { value.append("\\") }
        if !value.isEmpty || !source.hasSuffix("|") { values.append(value.trimmingCharacters(in: .whitespaces)) }
        if source.hasPrefix("|") { values.removeFirst() }
        return values
    }

    init?(_ lines: [String], start: Int) {
        let rule = lines[start + 1]
        guard rule.contains("|"), rule.contains("-"),
              rule.allSatisfy({ $0.isWhitespace || "|:-".contains($0) }) else { return nil }
        let header = Self.cells(lines[start]), dividers = Self.cells(rule)
        guard (1...64).contains(header.count), header.count == dividers.count,
              dividers.allSatisfy({ $0.range(of: #"^:?-+:?$"#, options: .regularExpression) != nil }) else { return nil }
        alignment = dividers.map { $0.hasSuffix(":") ? ($0.hasPrefix(":") ? .center : .right) : .left }
        var contents = [header]
        var next = start + 2
        while next < lines.count, lines[next].contains("|") {
            var row = Self.cells(lines[next])
            guard !row.isEmpty, row.count <= header.count else { break }
            row += Array(repeating: "", count: header.count - row.count)
            contents.append(row)
            next += 1
        }
        rows = contents
        end = next
    }

    @MainActor
    func append(to text: NSMutableAttributedString, width: CGFloat, header: NSColor, rule: NSColor,
                cell: (String, Bool) -> NSAttributedString) -> [Int] {
        let table = NSTextTable()
        table.numberOfColumns = alignment.count
        table.layoutAlgorithm = .fixedLayoutAlgorithm
        table.setContentWidth(100, type: .percentage)
        let pad = min(13, max(0, (width / CGFloat(alignment.count) - 22) / 6))
        var starts = [Int]()
        for (r, row) in rows.enumerated() {
            starts.append(text.length)
            for (c, source) in row.enumerated() {
                let block = NSTextTableBlock(table: table, startingRow: r, rowSpan: 1, startingColumn: c, columnSpan: 1)
                block.setContentWidth(100 / CGFloat(alignment.count), type: .percentage)
                block.setWidth(pad, type: .absolute, for: .padding)
                block.setWidth(8, type: .absolute, for: .padding, edge: .minY)
                block.setWidth(8, type: .absolute, for: .padding, edge: .maxY)
                block.backgroundColor = r == 0 ? header : .clear
                block.setBorderColor(rule, for: .maxY)
                block.setWidth(DesktopStroke.separator, type: .absolute, for: .border, edge: .maxY)
                if r == 0 { block.setWidth(Self.before, type: .absolute, for: .margin, edge: .minY) }
                if r + 1 == rows.count { block.setWidth(Self.after, type: .absolute, for: .margin, edge: .maxY) }
                let style = NSMutableParagraphStyle()
                style.textBlocks = [block]
                style.minimumLineHeight = 25
                style.alignment = alignment[c]
                let start = text.length
                text.append(cell(source, r == 0))
                text.append(NSAttributedString(string: "\n", attributes: c + 1 < row.count ? [columnSeparator: true] : [:]))
                text.addAttribute(.paragraphStyle, value: style, range: NSRange(location: start, length: text.length - start))
            }
        }
        return starts
    }
}
