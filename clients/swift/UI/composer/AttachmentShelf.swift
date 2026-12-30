import Foundation
import Combine
import ImageIO
import UniformTypeIdentifiers
import OmpClient

struct PromptComposition {
    let text: String
    var chips: [PromptChip] = []
}

enum PasteStyle: String {
    case inline, capsule, local

    static func lines(_ text: String) -> Int {
        text.reduce(text.last?.isNewline == true ? 0 : 1) { $0 + ($1.isNewline ? 1 : 0) }
    }

    static func classify(_ text: String) -> Self {
        let count = lines(text)
        if count >= 1000 { return .local }
        return count >= 100 || text.count > 1000 ? .capsule : .inline
    }
}

enum ProtectedPaste {
    case cancel, protect(String), original

    // Compiled once from the pinned public patterns. Only explicit protection may transfer a value to the local service.
    private static let credentials = try! NSRegularExpression(pattern: SDKEditor.credentials)
    private static let connections = try! NSRegularExpression(pattern: SDKEditor.connection)
    private static let conservative = try! NSRegularExpression(pattern: #"(?i)(?:\b(?:sk-|gh[pou]_|github_pat_|xox[baprs]-|AKIA|Bearer\s+)[a-z0-9_./+=-]{12,}|(?:api[_-]?key|password|secret|token|密钥|密码)\s*[:=]\s*\S{4,}|-----BEGIN [^\r\n]*PRIVATE KEY-----)"#)

    private static func passwords(_ text: String) -> [NSRange] {
        guard text.contains("://") else { return [] }
        return connections.matches(in: text, range: NSRange(location: 0, length: text.utf16.count))
            .map { $0.range(at: 1) }.filter { $0.length >= 8 }
    }

    static func matches(_ text: String) -> Bool {
        let range = NSRange(location: 0, length: text.utf16.count)
        return conservative.firstMatch(in: text, range: range) != nil ||
            credentials.firstMatch(in: text, range: range) != nil || !passwords(text).isEmpty
    }

    static func mask(_ text: String) -> String { "••••••••（共 \(text.count) 个字符）" }

    static func safeName(_ value: String, for secret: String? = nil) -> Bool {
        guard value.utf16.count <= 64, value.range(of: #"^[\p{L}\d_-]{1,48}$"#, options: .regularExpression) != nil,
              !matches(value) else { return false }
        guard let secret else { return true }
        guard !secret.contains(value) else { return false }
        // isUnsafeSecretName also rejects aliases that encode the detected value, in either direction.
        func normalized(_ text: String) -> String {
            text.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
        }
        let name = normalized(value)
        guard name.count >= 8 else { return true }
        func reveals(_ text: String) -> Bool {
            let folded = normalized(text)
            return !folded.isEmpty && (folded.contains(name) || name.contains(folded))
        }
        return !reveals(secret) && !passwords(secret).contains { reveals((secret as NSString).substring(with: $0)) }
    }
}

struct SelectedDocument: Sendable {
    let url: URL
    private let name: String

    init(_ file: URL, group: UUID) {
        name = file.lastPathComponent
        let ext = file.pathExtension.lowercased()
        let type = ["html", "htm", "css", "md"].contains(ext) ? ext : "txt"
        url = URL(string: "local://picked-\(group.uuidString.lowercased())/\(UUID().uuidString).\(type)")!
    }

    func matches(_ request: URL) -> Bool {
        if request == url { return true }
        guard request.lastPathComponent == name, PreviewPolicy.sameDirectory(request, url),
              let path = URLComponents(url: request, resolvingAgainstBaseURL: false)?.percentEncodedPath else { return false }
        return PreviewPolicy.relative(String(path.dropFirst()), to: url)
    }
}

struct DraftAttachment: Identifiable, Sendable {
    let id: Int
    let name: String
    var image: SelectedImage?
    var text: String?
    var token = ""
    var location = 0
    var priorCopies = 0
    var document: SelectedDocument?
    var pasteURL: URL?
    var failure: String?
    var queuedImage: Int?
    var imageKey: UUID?
    var verbatim = false
    var reference: PromptReference?
    var previewURL: URL? { document?.url ?? pasteURL }

    func marker(in text: String) -> NSRange? {
        let range = NSRange(location: location, length: token.utf16.count)
        guard !token.isEmpty, NSMaxRange(range) <= text.utf16.count,
              (text as NSString).substring(with: range) == token else { return nil }
        return range
    }

    mutating func countPriorCopies(in text: String) {
        priorCopies = (text as NSString).substring(to: location).ranges(of: token).count
    }

    var caption: String {
        if let text { return "\(PasteStyle.lines(text)) 行文本" }
        return name
    }
}

extension Array where Element == DraftAttachment {
    /// Names, upload slots and chips must agree even if a later insertion precedes an earlier one.
    var orderedImages: [DraftAttachment] {
        filter { $0.image != nil }.sorted { $0.location < $1.location }
    }
}

@MainActor
final class AttachmentShelf: ObservableObject {
    static let budget = 20 * 1024 * 1024
    @Published var items: [DraftAttachment] = [] {
        didSet {
            if let last = items.lazy.map(\.id).max() { next = max(next, last + 1) }
            changed?()
            guard let revoke else { return }
            for old in oldValue {
                if let url = old.previewURL, !items.contains(where: { $0.previewURL == url && $0.text == old.text }) {
                    revoke(url)
                }
            }
        }
    }
    var project = false
    @Published var visionUnknown = false
    var blockReason: String { visionUnknown ? "模型未报告图片能力，请切换模型" : "请选择支持图片的模型" }
    @Published var vision = false { didSet { if oldValue != vision { changed?() } } }
    var changed: (() -> Void)?
    var open: ((DraftAttachment) -> Void)?
    var edit, expand: ((DraftAttachment) -> Void)?
    var preview, revoke: ((URL) -> Void)?
    var remove: ((DraftAttachment) -> Void)?
    private var next = 1
    var images: [SelectedImage] { items.orderedImages.compactMap(\.image) }
    var blocked: Bool { !vision && items.contains { $0.image != nil || (project && $0.queuedImage != nil) } }
    var failed: Bool { items.contains { $0.failure != nil } }
    var visibleItems: [DraftAttachment] { items.filter { $0.reference == nil && !$0.verbatim } }
    var height: CGFloat { visibleItems.isEmpty ? 0 : (failed || blocked ? 59 : 37) }

    func add(_ display: String, bytes: Data?, error: String? = nil) {
        items.append(imageAttachment(display, bytes: bytes, error: error))
    }

    func imageAttachment(_ display: String, bytes: Data?, error: String? = nil) -> DraftAttachment {
        let name = ProtectedPaste.matches(display) ? "本地图片" : (display as NSString).lastPathComponent
        var item = DraftAttachment(id: next, name: name)
        guard let bytes else { item.failure = error ?? "读取失败"; return item }
        guard bytes.count <= Self.budget else { item.failure = "超过 20 MiB"; return item }
        guard vision || project else { item.failure = "需要视觉模型"; return item }
        guard images.count < 16 && images.reduce(bytes.count, { $0 + $1.data.count }) <= Self.budget
        else { item.failure = "超出发送上限"; return item }
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let type = CGImageSourceGetType(source) as String?,
              let mime = UTType(type)?.preferredMIMEType,
              ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(mime)
        else { item.failure = "图片损坏或格式不支持"; return item }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 64]
        guard CGImageSourceGetStatus(source) == .statusComplete,
              CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) != nil,
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete
        else { item.failure = "图片解码失败"; return item }
        item.image = SelectedImage(data: bytes, mimeType: mime)
        return item
    }

    func mention(_ reference: PromptReference, value: String) -> DraftAttachment {
        DraftAttachment(id: next, name: reference.title, text: value, token: value, reference: reference)
    }

    // Keep pasted command prefixes editable. A character removed or replaced
    // by the user loses its paste origin, just like a discarded attachment.
    func protectPrefix(_ value: String, at start: Int, in text: String) {
        guard let index = value.firstIndex(where: { !$0.isWhitespace }), "!$?/.@^c".contains(value[index]) else { return }
        let offset = start + value[..<index].utf16.count
        let prefix = String(value[index])
        var item = DraftAttachment(id: next, name: "", text: prefix, token: prefix, location: offset, verbatim: true)
        guard item.marker(in: text) != nil else { return }
        item.countPriorCopies(in: text)
        items.append(item)
    }

    func capsule(_ text: String, local: Bool, document: SelectedDocument?, at location: Int) -> DraftAttachment {
        let token = document != nil ? "〔文档 #\(next)〕" : "〔粘贴 #\(next)〕"
        let url = local && document == nil ? URL(string: "local://paste/\(UUID().uuidString)") : nil
        return DraftAttachment(id: next, name: "文本", text: text, token: token, location: location,
                               document: document, pasteURL: url)
    }

    var pendingEdit: (NSRange, Int)?
    private var removed = [(edit: UUID, item: DraftAttachment)]()

    func rememberDeletion(_ range: NSRange, in text: String) -> UUID? {
        guard range.length > 0 else { return nil }
        let deleted = items.filter { item in
            guard let marker = item.marker(in: text) else { return false }
            return NSIntersectionRange(range, marker).length > 0
        }
        guard !deleted.isEmpty else { return nil }
        let edit = UUID()
        removed.append(contentsOf: deleted.map { (edit, $0) })
        while removed.count > 64 || removed.reduce(0, { $0 + ($1.item.image?.data.count ?? 0) }) > Self.budget {
            removed.removeFirst()
        }
        return edit
    }

    func restoreDeletion(_ edit: UUID, in text: String) {
        let restored = removed.compactMap { entry -> DraftAttachment? in
            guard entry.edit == edit, entry.item.marker(in: text) != nil,
                  !items.contains(where: { $0.id == entry.item.id }) else { return nil }
            return entry.item
        }
        removed.removeAll { $0.edit == edit }
        if !restored.isEmpty { items = (items + restored).sorted { $0.id < $1.id } }
    }

    func edited(_ text: String) {
        guard let (range, delta) = pendingEdit else { return }
        pendingEdit = nil
        let oldEnd = NSMaxRange(range) - delta
        var changed = false
        let updated = items.compactMap { item -> DraftAttachment? in
            guard !item.token.isEmpty else { return item }
            var current = item
            if range.location < item.location + item.token.utf16.count {
                changed = true
                if oldEnd > item.location { return nil }
                current.location += delta
                guard current.marker(in: text) != nil else { return nil }
                current.countPriorCopies(in: text)
            }
            return current
        }
        if changed { items = updated }
    }

    func restore(in text: String) {
        pendingEdit = nil
        removed.removeAll()
        guard items.contains(where: { !$0.token.isEmpty }) else { return }
        items = items.compactMap { item in
            guard !item.token.isEmpty else { return item }
            guard let match = text.ranges(of: item.token).dropFirst(item.priorCopies).first else { return nil }
            var restored = item
            restored.location = NSRange(match, in: text).location
            return restored
        }
    }

    func selectedDocument(_ url: URL) -> DraftAttachment? {
        items.first { $0.document?.matches(url) == true }
    }

    func current(_ item: DraftAttachment) -> DraftAttachment? {
        items.first { $0.id == item.id && $0.previewURL == item.previewURL }
    }

    func removeFailed() { items.removeAll { $0.failure != nil } }

    func reserveNumbers(through number: Int) { next = max(next, number + 1) }

    func composed(_ text: String) -> String { composition(text).text }

    func composition(_ text: String, kept: [Int] = []) -> PromptComposition {
        let source = text as NSString
        let body = NSMutableString(string: "")
        let indices = Dictionary(uniqueKeysWithValues: items.orderedImages.enumerated().map { ($1.id, kept.count + $0) })
        var chips = [PromptChip]()
        var offset = 0
        for item in items.sorted(by: { $0.location < $1.location }) {
            guard let range = item.marker(in: text), range.location >= offset else { continue }
            body.append(source.substring(with: NSRange(location: offset, length: range.location - offset)))
            let content = item.text ?? ""
            let label = item.verbatim ? "〔粘贴 #\(item.id)〕" : item.token
            chips.append(.init(range: NSRange(location: body.length, length: content.utf16.count),
                               label: item.reference == nil ? label : "〔引用 #\(item.id)〕",
                               imageIndex: item.queuedImage.flatMap { kept.firstIndex(of: $0) } ?? indices[item.id],
                               imageKey: item.image == nil ? item.imageKey : UUID(),
                               verbatim: item.verbatim ? true : nil, reference: item.reference))
            body.append(content)
            offset = NSMaxRange(range)
        }
        body.append(source.substring(from: offset))
        return PromptComposition(text: body as String, chips: chips)
    }
}

/// Titles belong to one local conversation entry, never to a digest shared by other conversations.
@MainActor
final class ImageTitles {
    private static let key = "desktop.imageTitles"
    private struct Record: Codable {
        let conversation: String
        let entry: String
        let names: [String]
    }
    private var records = [Record]()
    private weak var defaults: DesktopDefaults?

    func restore(_ preferences: DesktopDefaults) {
        defaults = preferences
        if let bytes = preferences.data(forKey: Self.key), let rows = try? JSONDecoder().decode([Record].self, from: bytes) {
            records = rows
        }
    }

    private func legacy(conversation: String, entry: String) -> [String] {
        records.last { $0.conversation == conversation && $0.entry == entry }?.names ?? []
    }

    // The name never leaves this desktop. Each new upload gets a fresh key,
    // including re-sending the same bytes with the same visible file name.
    func record(_ names: [String], conversation: String, chips: [PromptChip], offset: Int = 0) {
        guard let defaults else { return }
        for chip in chips {
            guard let index = chip.imageIndex, let imageKey = chip.imageKey,
                  names.indices.contains(index - offset) else { continue }
            let key = label(conversation, imageKey)
            let name = names[index - offset]
            guard defaults.string(forKey: key) == nil, safe(name) else { continue }
            defaults.set(name, forKey: key)
        }
    }

    func names(conversation: String, entry: String, chips: [PromptChip]) -> [String] {
        let tagged = chips.filter { $0.imageKey != nil }
        if tagged.isEmpty {
            let old = legacy(conversation: conversation, entry: entry)
            return old.map { safe($0) ? $0 : "" }
        }
        var names = [String]()
        for chip in tagged {
            guard let index = chip.imageIndex, (0..<16).contains(index), let imageKey = chip.imageKey,
                  let name = defaults?.string(forKey: label(conversation, imageKey)), safe(name) else { continue }
            while names.count <= index { names.append("") }
            names[index] = name
        }
        return names
    }

    private func label(_ conversation: String, _ id: UUID) -> String {
        "image.\(conversation).\(id.uuidString)"
    }
    private func safe(_ name: String) -> Bool {
        !name.isEmpty && name.utf16.count <= 255 && !name.contains("/") && !name.contains("\\") &&
            name.rangeOfCharacter(from: .controlCharacters) == nil && !ProtectedPaste.matches(name)
    }
}
