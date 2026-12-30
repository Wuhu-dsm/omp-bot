import Foundation

public enum PreviewPolicy {
    public static func accept(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "local"].contains(scheme),
              url.host?.isEmpty == false, url.user == nil, url.password == nil else { return false }
        return true
    }

    public static func sameOrigin(_ target: URL, _ source: URL) -> Bool {
        guard accept(source), accept(target), let scheme = source.scheme?.lowercased(),
              scheme != "local", target.scheme?.lowercased() == scheme,
              target.host?.lowercased() == source.host?.lowercased() else { return false }
        let standard = scheme == "https" ? 443 : 80
        return (target.port ?? standard) == (source.port ?? standard)
    }

    public static func relative(_ name: String, to base: URL) -> Bool {
        guard base.scheme == "local", let decoded = name.removingPercentEncoding, !decoded.isEmpty,
              !decoded.contains("/"), !decoded.contains("\\"), !decoded.contains(":"),
              !decoded.contains("%"), !decoded.hasPrefix("."),
              let candidate = URL(string: name, relativeTo: base)?.absoluteURL else { return false }
        return sameDirectory(candidate, base)
    }

    public static func sameDirectory(_ url: URL, _ base: URL) -> Bool {
        accept(url) && url.scheme == "local" && base.scheme == "local" &&
            !url.pathComponents.contains("..") && !url.path.contains("\\") &&
            url.deletingLastPathComponent().standardized == base.deletingLastPathComponent().standardized
    }
}

public enum ReadingText {
    public static func matches(_ visible: NSAttributedString, query: String) -> [String] {
        visible.string.components(separatedBy: .newlines).compactMap { raw in
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty, line != "\u{200b}",
                  query.isEmpty || line.localizedCaseInsensitiveContains(query) else { return nil }
            return line
        }
    }
}
