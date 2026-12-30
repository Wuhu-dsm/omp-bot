import AppKit

@MainActor
enum CodeStyle {
    private static let tokens = try! NSRegularExpression(
        pattern: #"(?m)(//[^\n]*|#[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\b(import|let|var|fn|func|function|const|class|struct|def|in|as|for|switch|case|if|else|return|yield|while|throw|async|await|try|catch|true|false|null|nil|static|type|from|with|and|or|not|export|public|private|enum)\b|(\b\d+(?:\.\d+)?\b)|(\b\w+)(?=\()"#)
    private static let diff = try! NSRegularExpression(pattern: #"(?m)^([+]|-|@@).*$"#)
    private static let sgr = try! NSRegularExpression(pattern: "\u{1b}\\[([;0-9]*)m")

    static func attributed(_ source: String, language: String, theme: DesktopAppearance) -> NSAttributedString {
        let p = theme.palette
        let attrs: [NSAttributedString.Key: Any] = [.font: theme.font(.code), .foregroundColor: p.ink]
        let result = NSMutableAttributedString(string: source, attributes: attrs)
        let range = NSRange(location: 0, length: result.length)
        if source.contains("\u{1b}[") {
            var offset = 0
            var current = attrs
            let colors = [p.ink, p.error, p.success, p.warning, p.alternate, p.accent, p.secondary, p.ink]
            let output = NSMutableAttributedString()
            let string = source as NSString
            for match in sgr.matches(in: source, range: range) {
                let literal = string.substring(with: NSRange(location: offset, length: match.range.location - offset))
                output.append(NSAttributedString(string: literal, attributes: current))
                for code in string.substring(with: match.range(at: 1)).components(separatedBy: ";") {
                    let n = Int(code) ?? 0
                    switch n {
                    case 0: current = attrs
                    case 1: current[.font] = NSFontManager.shared.convert(theme.font(.code), toHaveTrait: .boldFontMask)
                    case 30...37, 90...97: current[.foregroundColor] = colors[n % 10]
                    case 39: current[.foregroundColor] = p.ink
                    default: break
                    }
                }
                offset = NSMaxRange(match.range)
            }
            output.append(NSAttributedString(string: string.substring(from: offset), attributes: current))
            return output
        }
        if ["diff", "patch"].contains(language) {
            for token in diff.matches(in: source, range: range) {
                let mark = (source as NSString).substring(with: token.range(at: 1))
                let color = mark == "+" ? p.success : mark == "-" ? p.error : p.alternate
                result.addAttribute(.foregroundColor, value: color, range: token.range)
            }
        } else if !["text", "plain", "plaintext", ""].contains(language) {
            let colors = [p.secondary, p.success, p.accent, p.warning, p.alternate]
            for token in tokens.matches(in: source, range: range) {
                if let index = colors.indices.first(where: { token.range(at: $0 + 1).location != NSNotFound }) {
                    result.addAttribute(.foregroundColor, value: colors[index], range: token.range)
                }
            }
        }
        return result
    }
}
