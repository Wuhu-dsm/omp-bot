import AppKit

@MainActor
struct MathText {
    private let theme: DesktopAppearance
    private let ink: NSColor
    private var input: Substring
    private let text = NSMutableAttributedString()

    static func render(_ source: String, size: CGFloat, theme: DesktopAppearance) -> NSAttributedString? {
        guard source.utf8.count <= 8_192 else { return nil }
        var formula = MathText(theme: theme, ink: theme.palette.ink, input: source[...])
        let face = Face(size: size)
        do {
            while !formula.input.isEmpty { try formula.atom(face, depth: 0) }
            return formula.text.length > 0 ? formula.text : nil
        } catch { return nil }
    }

    private struct Face {
        let size: CGFloat
        var shift: CGFloat = 0
        var roman = false

        func script(_ offset: CGFloat) -> Face {
            Face(size: max(9, size * 0.74), shift: shift + size * offset, roman: roman)
        }
    }

    private static let symbols = [
        "alpha":"α", "beta":"β", "gamma":"γ", "delta":"δ", "epsilon":"ϵ", "varepsilon":"ε",
        "zeta":"ζ", "eta":"η", "theta":"θ", "iota":"ι", "kappa":"κ", "lambda":"λ", "mu":"μ",
        "nu":"ν", "xi":"ξ", "pi":"π", "rho":"ρ", "sigma":"σ", "tau":"τ", "upsilon":"υ", "phi":"ϕ",
        "varphi":"φ", "chi":"χ", "psi":"ψ", "omega":"ω", "Gamma":"Γ", "Delta":"Δ", "Theta":"Θ",
        "Lambda":"Λ", "Xi":"Ξ", "Pi":"Π", "Sigma":"Σ", "Upsilon":"Υ", "Phi":"Φ", "Psi":"Ψ", "Omega":"Ω",
        "sum":"∑", "prod":"∏", "times":"×", "cdot":"·", "div":"÷", "pm":"±", "mp":"∓", "infty":"∞",
        "int":"∫", "iint":"∬", "oint":"∮", "partial":"∂", "nabla":"∇", "le":"≤", "leq":"≤",
        "ge":"≥", "geq":"≥", "ne":"≠", "neq":"≠", "equiv":"≡", "approx":"≈", "propto":"∝",
        "to":"→", "rightarrow":"→", "Rightarrow":"⇒", "leftarrow":"←", "leftrightarrow":"↔",
        "in":"∈", "notin":"∉", "cup":"∪", "cap":"∩", "forall":"∀", "exists":"∃", "circ":"∘",
        "dots":"…", "cdots":"⋯", "ldots":"…", "quad":"\u{2003}", "qquad":"\u{2003}\u{2003}",
        ",":"\u{2009}", ";":"\u{2005}", ":":"\u{2005}", "!":"", " ":" ", "%":"%", "{":"{", "}":"}", "$":"$"
    ]

    private static let superscripts = Array("⁰¹²³⁴⁵⁶⁷⁸⁹")

    private func put(_ value: String, _ face: Face, variable: Bool = false, at location: Int? = nil) {
        let family = variable && !face.roman ? "STIXTwoText-Italic" : "STIXTwoMath-Regular"
        let font = NSFont(name: family, size: face.size) ?? theme.font(.readingBody, size: face.size)
        text.insert(NSAttributedString(string: value, attributes: [
            .font: font, .baselineOffset: face.shift, .foregroundColor: ink
        ]), at: location ?? text.length)
    }

    private enum Invalid: Error { case syntax }

    private mutating func atom(_ face: Face, depth: Int) throws {
        guard depth < 32, let symbol = input.popFirst() else { throw Invalid.syntax }
        func next(_ style: Face) throws {
            input = input.drop(while: \.isWhitespace)
            let start = text.length
            try atom(style, depth: depth + 1)
            guard text.length > start else { throw Invalid.syntax }
        }
        switch symbol {
        case "{":
            while input.first != "}" { try atom(face, depth: depth + 1) }
            input.removeFirst()
        case "}": throw Invalid.syntax
        case "_", "^":
            if symbol == "^", let d = input.first, d.isASCII, let n = d.wholeNumberValue {
                put(String(Self.superscripts[n]), face)
                input.removeFirst()
            } else { try next(face.script(symbol == "_" ? -0.22 : 0.4)) }
        case "\\":
            guard let first = input.first else { throw Invalid.syntax }
            let letters = input.prefix { $0.isASCII && $0.isLetter }
            let name = letters.isEmpty ? String(first) : String(letters)
            input.removeFirst(name.count)
            switch name {
            case "frac", "tfrac", "dfrac":
                func part(_ style: Face) throws {
                    let start = text.length
                    try next(style)
                    let value = text.mutableString.substring(from: start)
                    if value.count > 1 && !value.allSatisfy(\.isNumber) {
                        put("(", style, at: start)
                        put(")", style)
                    }
                }
                try part(face.script(0.31))
                put("⁄", face)
                try part(face.script(-0.16))
            case "sqrt":
                input = input.drop(while: \.isWhitespace)
                var sign = "√"
                if input.first == "[" {
                    guard let end = input.firstIndex(of: "]") else { throw Invalid.syntax }
                    switch input[input.index(after: input.startIndex)..<end].trimmingCharacters(in: .whitespaces) {
                    case "2": break
                    case "3": sign = "∛"
                    case "4": sign = "∜"
                    default: throw Invalid.syntax
                    }
                    input = input[input.index(after: end)...]
                }
                put(sign + "(", face)
                try next(face)
                put(")", face)
            case "text", "mathrm", "operatorname":
                var roman = face
                roman.roman = true
                try next(roman)
            case "sin", "cos", "tan", "log", "ln", "exp", "lim", "min", "max":
                put(name + "\u{2009}", face)
            case "left", "right", "displaystyle", "textstyle": break
            default:
                guard let value = Self.symbols[name] else { throw Invalid.syntax }
                put(value, face)
            }
        case "=", "+", "-", "<", ">":
            let op = symbol == "-" ? "−" : String(symbol)
            put(depth == 0 ? "\u{2009}\(op)\u{2009}" : op, face)
        default:
            if !symbol.isWhitespace || face.roman {
                put(String(symbol), face, variable: symbol.isASCII && symbol.isLetter)
            }
        }
    }
}

extension MathText {
    private static let tokens = try! NSRegularExpression(pattern: #"\\[\\`$()\[\]]|`+|\$+"#)

    private static func closesDollar(_ source: String, followedBy next: Unicode.Scalar?) -> Bool {
        let value = source.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty, next?.properties.numericType == nil else { return false }
        if value.contains(where: { #"\^_=+-*/><"#.contains($0) }) { return true }
        if value.first?.isNumber == true {
            return value.allSatisfy { $0.isNumber || $0 == "." || $0 == "," || ($0.isASCII && $0.isLetter) }
        }
        return source.first?.isWhitespace == source.last?.isWhitespace
    }

    // Protect delimiters before Markdown interprets backslashes, underscores or emphasis.
    static func inline(_ source: String, size: CGFloat, theme: DesktopAppearance,
                       markdown: (String) -> NSAttributedString) -> NSAttributedString {
        guard source.contains("$") || source.contains("\\(") || source.contains("\\["),
              !source.contains("\u{fffc}") else { return markdown(source) }
        let raw = source as NSString
        var masked = "", spans: [NSAttributedString] = []
        var cursor = 0, ticks = 0
        var opening: (range: NSRange, close: String)?
        for match in tokens.matches(in: source, range: NSRange(location: 0, length: raw.length)) {
            let range = match.range
            let delimiter = raw.substring(with: range)
            if delimiter.first == "`" {
                if ticks == 0 || ticks == range.length {
                    ticks = ticks == 0 ? range.length : 0
                    opening = nil
                }
                continue
            }
            guard ticks == 0 else { continue }
            let end = NSMaxRange(range)
            let next = end < raw.length ? Unicode.Scalar(raw.character(at: end)) : nil
            if let pair = opening, pair.close == delimiter, range.location > NSMaxRange(pair.range) {
                let literal = raw.substring(with: NSRange(location: NSMaxRange(pair.range),
                                                          length: range.location - NSMaxRange(pair.range)))
                if delimiter != "$" || closesDollar(literal, followedBy: next) {
                    let fallback = raw.substring(with: NSRange(location: pair.range.location, length: end - pair.range.location))
                    let formula = render(literal, size: size + 2, theme: theme)
                    spans.append(formula ?? NSAttributedString(string: fallback, attributes: [
                        .font: theme.font(.code), .foregroundColor: theme.palette.ink
                    ]))
                    masked += raw.substring(with: NSRange(location: cursor, length: pair.range.location - cursor)) + "\u{fffc}"
                    cursor = end
                    opening = nil
                    continue
                }
            }
            switch delimiter {
            case "$", "$$": opening = (range, delimiter)
            case "\\(": opening = (range, "\\)")
            case "\\[": opening = (range, "\\]")
            default: break
            }
        }
        guard !spans.isEmpty else { return markdown(source) }
        masked += raw.substring(from: cursor)
        let result = NSMutableAttributedString(attributedString: markdown(masked))
        let positions = result.string.utf16.enumerated().compactMap { $1 == 0xfffc ? $0 : nil }
        guard positions.count == spans.count else { return markdown(source) }
        for (location, formula) in zip(positions, spans).reversed() {
            // Retain Markdown decorations while keeping each math glyph's face and script offset.
            let decorations = result.attributes(at: location, effectiveRange: nil).filter {
                $0.key == .link || $0.key == .strokeWidth || $0.key == .strikethroughStyle
            }
            result.replaceCharacters(in: NSRange(location: location, length: 1), with: formula)
            result.addAttributes(decorations, range: NSRange(location: location, length: formula.length))
        }
        return result
    }
}
