import AppKit

/// Allow only local, bounded, single-stage shadows. AppKit may omit the shadow itself.
private final class VectorPolicy: NSObject, XMLParserDelegate {
    private var count = 0
    private var path = [String]()
    private var shadows = Set<String>()
    private var references = [String]()
    private var filteredDepth: Int?
    private var drop = false
    private let tags: Set<String> = ["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline",
        "polygon", "defs", "marker", "clipPath", "linearGradient", "radialGradient", "stop", "text", "tspan", "title", "desc"]

    private func allows(_ element: String, _ attributes: [String: String]) -> Bool {
        if path.last == "feDropShadow" { return false }
        if path.last == "filter" || element == "feDropShadow" {
            guard element == "feDropShadow", path.last == "filter", !drop else { return false }
            drop = true
            return attributes.allSatisfy { key, value in
                switch key {
                case "dx", "dy": return (-32...32).contains(Double(value) ?? .nan)
                case "stdDeviation": return (0...16).contains(Double(value) ?? .nan)
                case "flood-opacity": return (0...1).contains(Double(value) ?? .nan)
                case "flood-color": return value.range(of: #"^(#[0-9A-Fa-f]{3,8}|[A-Za-z]{1,24})$"#, options: .regularExpression) != nil
                default: return false
                }
            }
        }
        if element == "filter" {
            guard path.last == "defs", shadows.count < 4, let id = attributes["id"],
                  id.range(of: #"^[a-zA-Z0-9_-]{1,64}$"#, options: .regularExpression) != nil,
                  shadows.insert("url(#\(id))").inserted else { return false }
            drop = false
            return attributes.allSatisfy { key, value in
                if key == "id" { return true }
                if key == "filterUnits" { return value == "objectBoundingBox" }
                if key == "color-interpolation-filters" { return ["sRGB", "linearRGB"].contains(value) }
                let ratio = value.hasSuffix("%") ? (Double(value.dropLast()) ?? .nan) / 100 : Double(value) ?? .nan
                switch key {
                case "x", "y": return (-0.5...0.5).contains(ratio)
                case "width", "height": return ratio > 0 && ratio <= 2
                default: return false
                }
            }
        }
        if let filter = attributes["filter"], filter != "none" {
            guard references.count < 16, filteredDepth == nil, !path.contains("defs"),
                  !path.contains("marker"), !path.contains("clipPath") else { return false }
            filteredDepth = path.count + 1
            references.append(filter)
        }
        return tags.contains(element)
    }

    func parser(_ parser: XMLParser, didStartElement element: String, namespaceURI: String?,
                qualifiedName: String?, attributes: [String: String]) {
        count += 1
        guard count < 3000, path.count < 47, count > 1 || element == "svg", allows(element, attributes) else {
            parser.abortParsing()
            return
        }
        path.append(element)
        for (name, value) in attributes {
            let attribute = name.lowercased()
            if attribute.hasPrefix("on") || attribute.contains("href") || attribute.contains("style") ||
                attribute == "xml:base" || value.contains("\\") ||
                (value.lowercased().contains("url") &&
                 value.range(of: #"^url\(#[a-zA-Z0-9_-]+\)$"#, options: .regularExpression) == nil) {
                parser.abortParsing()
                return
            }
        }
    }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName: String?) {
        if elementName == "filter" && !drop { parser.abortParsing() }
        if filteredDepth == path.count { filteredDepth = nil }
        path.removeLast()
    }
    func render(_ source: String) -> NSImage? {
        let document = source.replacingOccurrences(
            of: #"^\s*<\?xml\s+version\s*=\s*['"]1\.0['"](?:\s+encoding\s*=\s*['"](?i:utf-8)['"])?(?:\s+standalone\s*=\s*['"](?:yes|no)['"])?\s*\?>"#,
            with: "", options: .regularExpression)
        guard document.range(of: #"<\?|<!(?!--)"#, options: .regularExpression) == nil,
              !document.utf8.contains(0) else { return nil }
        let data = Data(document.utf8)
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.externalEntityResolvingPolicy = .never
        parser.delegate = self
        guard parser.parse(), count > 0, path.isEmpty, references.allSatisfy(shadows.contains),
              let image = NSImage(data: data),
              (1...4096).contains(image.size.width), (1...4096).contains(image.size.height) else { return nil }
        return image
    }
}

@MainActor
enum Diagram {
    static func preview(_ language: String, _ source: String, theme: DesktopAppearance) -> NSImage? {
        guard source.utf8.count <= 256 * 1024 else { return nil }
        if language == "svg" { return VectorPolicy().render(source) }
        guard language == "mermaid" || language == "chart" else { return nil }
        let statements = source.split(whereSeparator: { $0 == ";" || $0.isNewline })
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("%%") }
        guard let kind = statements.first, statements.count < 64 else { return nil }
        if language == "chart" || kind.hasPrefix("xychart") {
            let raw: String
            if language == "chart", statements.count == 1 {
                raw = kind
            } else if statements.count == 2, statements[1].hasPrefix("bar ") {
                raw = statements[1].dropFirst(4).trimmingCharacters(in: .whitespaces)
            } else { return nil }
            guard raw.hasPrefix("["), raw.hasSuffix("]") else { return nil }
            var numbers = [Double]()
            for cell in raw.dropFirst().dropLast().components(separatedBy: ",") {
                guard let value = Double(cell.trimmingCharacters(in: .whitespaces)) else { return nil }
                numbers.append(value)
            }
            guard (1...24).contains(numbers.count), let max = numbers.max(), max > 0,
                  numbers.allSatisfy({ $0.isFinite && $0 >= 0 }) else { return nil }
            let image = NSImage(size: .init(width: 500, height: 190))
            image.lockFocus()
            let w = 480 / CGFloat(numbers.count)
            for (i, value) in numbers.enumerated() {
                theme.palette.accent.setFill()
                let bar = NSRect(x: 12 + w * CGFloat(i), y: 10, width: w - 6, height: value / max * 150)
                NSBezierPath(roundedRect: bar, xRadius: 4, yRadius: 4).fill()
                String(value).draw(at: NSPoint(x: bar.minX, y: bar.maxY + 4),
                                   withAttributes: [.font: theme.font(.micro), .foregroundColor: theme.palette.ink])
            }
            image.unlockFocus()
            return image
        }
        guard kind.hasPrefix("flowchart ") || kind.hasPrefix("graph ") else { return nil }
        let pattern = try! NSRegularExpression(pattern: #"^([\w-]+)(?:[\[({](.+?)[\])}])?$"#)
        var keys = [String](), names = [String: String](), edges = [(Int, Int, String)]()
        for edge in statements.dropFirst() {
            var previous: Int?
            let nodes = edge.components(separatedBy: "-->")
            guard nodes.count > 1 else { return nil }
            for node in nodes {
                var value = node.trimmingCharacters(in: .whitespaces)
                var edgeLabel = ""
                if value.hasPrefix("|"), previous != nil, let end = value.dropFirst().firstIndex(of: "|") {
                    edgeLabel = String(value.dropFirst()[..<end])
                    value = value[value.index(after: end)...].trimmingCharacters(in: .whitespaces)
                }
                let word = value as NSString
                guard let match = pattern.firstMatch(in: word as String, range: NSRange(location: 0, length: word.length)) else { return nil }
                let key = word.substring(with: match.range(at: 1))
                if match.range(at: 2).location != NSNotFound { names[key] = word.substring(with: match.range(at: 2)) }
                let index = keys.firstIndex(of: key) ?? keys.count
                if index == keys.count { keys.append(key) }
                guard keys.count <= 10 else { return nil }
                if let previous { edges.append((previous, index, edgeLabel)) }
                previous = index
            }
        }
        guard !edges.isEmpty else { return nil }
        guard let direction = kind.split(separator: " ").last, ["LR", "TD", "TB"].contains(direction) else { return nil }
        let wide = direction == "LR"
        var rank = [Int](repeating: 0, count: keys.count)
        for _ in keys {
            for (a, b, _) in edges { rank[b] = max(rank[b], rank[a] + 1) }
        }
        guard let depth = rank.max(), depth < keys.count else { return nil }
        let levels = Dictionary(grouping: keys.indices, by: { rank[$0] })
        let width = levels.values.map(\.count).max() ?? 1
        let size = NSSize(width: wide ? depth * 238 + 160 : width * 174, height: wide ? width * 92 : depth * 104 + 64)
        let image = NSImage(size: size)
        image.lockFocus()
        defer { image.unlockFocus() }
        let boxes = keys.indices.map { i -> NSRect in
            let group = levels[rank[i]] ?? []
            let slot = CGFloat(group.firstIndex(of: i) ?? 0) - CGFloat(group.count - 1) / 2
            return NSRect(x: wide ? CGFloat(rank[i] * 238 + 13) : size.width / 2 + 174 * slot - 67,
                          y: wide ? size.height / 2 - 92 * slot - 22 : size.height - CGFloat(rank[i] * 104 + 54),
                          width: 134, height: 44)
        }
        let p = theme.palette
        for (a, b, label) in edges {
            let left = boxes[a], right = boxes[b]
            let start = NSPoint(x: wide ? left.maxX : left.midX, y: wide ? left.midY : left.minY)
            let end = NSPoint(x: wide ? right.minX : right.midX, y: wide ? right.midY : right.maxY)
            let path = NSBezierPath()
            path.move(to: start)
            path.curve(to: end, controlPoint1: NSPoint(x: start.x + (wide ? 36 : 0), y: start.y - (wide ? 0 : 22)),
                       controlPoint2: NSPoint(x: end.x - (wide ? 36 : 0), y: end.y + (wide ? 0 : 22)))
            for delta: CGFloat in [-4, 4] {
                path.move(to: end)
                path.line(to: NSPoint(x: end.x + (wide ? -6 : delta), y: end.y + (wide ? delta : 6)))
            }
            path.lineWidth = 1.5
            p.accent.setStroke()
            path.stroke()
            if !label.isEmpty {
                let attrs: [NSAttributedString.Key: Any] = [.font: theme.font(.caption), .foregroundColor: p.ink, .backgroundColor: p.stock]
                let length = label.size(withAttributes: attrs).width
                label.draw(at: NSPoint(x: (start.x + end.x - length) / 2, y: (start.y + end.y) / 2 - 7), withAttributes: attrs)
            }
        }
        for (box, key) in zip(boxes, keys) {
            p.control.setFill()
            NSBezierPath(roundedRect: box, xRadius: 12, yRadius: 12).fill()
            let style = NSMutableParagraphStyle()
            style.alignment = .center
            style.lineBreakMode = .byTruncatingTail
            (names[key] ?? key).draw(in: box.insetBy(dx: 4, dy: 12),
                                      withAttributes: [.font: theme.font(.body), .foregroundColor: p.ink, .paragraphStyle: style])
        }
        return image
    }
}
