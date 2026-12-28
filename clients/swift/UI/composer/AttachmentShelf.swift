import SwiftUI
import ImageIO
import UniformTypeIdentifiers
import OmpClient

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

    static func matches(_ text: String) -> Bool {
        let pattern = #"(?i)(?:\b(?:sk-|gh[pou]_|github_pat_|xox[baprs]-|AKIA|Bearer\s+)[a-z0-9_./+=-]{12,}|(?:api[_-]?key|password|secret|token|密钥|密码)\s*[:=]\s*\S{4,}|-----BEGIN [^\r\n]*PRIVATE KEY-----)"#
        return text.range(of: pattern, options: .regularExpression) != nil
    }

    static func mask(_ text: String) -> String { "••••••••（共 \(text.count) 个字符）" }

    static func safeName(_ value: String) -> Bool {
        value.range(of: #"^[\p{L}\d_-]{1,48}$"#, options: .regularExpression) != nil && !matches(value)
    }
}

struct DraftAttachment: Identifiable, Sendable {
    let id: Int
    let name: String
    var image: SelectedImage?
    var text: String?
    var token = ""
    var failure: String?

    var caption: String {
        if let text { return "\(PasteStyle.lines(text)) 行文本" }
        return name
    }
}

@MainActor
final class AttachmentShelf: ObservableObject {
    static let budget = 20 * 1024 * 1024
    @Published var items: [DraftAttachment] = [] { didSet { changed?() } }
    @Published var vision = false { didSet { if oldValue != vision { changed?() } } }
    var changed: (() -> Void)?
    var open: ((DraftAttachment) -> Void)?
    var remove: ((DraftAttachment) -> Void)?
    private var next = 1
    var images: [SelectedImage] { items.compactMap(\.image) }
    var blocked: Bool { !vision && items.contains { $0.image != nil } }
    var failed: Bool { items.contains { $0.failure != nil } }
    var height: CGFloat { items.isEmpty ? 0 : (failed || blocked ? 59 : 37) }

    func add(_ display: String, bytes: Data?, error: String? = nil) {
        let name = ProtectedPaste.matches(display) ? "本地图片" : (display as NSString).lastPathComponent
        var item = DraftAttachment(id: next, name: name)
        next += 1
        defer { items.append(item) }
        guard let bytes else { item.failure = error ?? "读取失败"; return }
        guard bytes.count <= Self.budget else { item.failure = "超过 20 MiB"; return }
        guard vision else { item.failure = "需要视觉模型"; return }
        guard images.count < 16 && images.reduce(bytes.count, { $0 + $1.data.count }) <= Self.budget
        else { item.failure = "超出发送上限"; return }
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let type = CGImageSourceGetType(source) as String?,
              let mime = UTType(type)?.preferredMIMEType,
              ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(mime)
        else { item.failure = "图片损坏或格式不支持"; return }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 64]
        guard CGImageSourceGetStatus(source) == .statusComplete,
              CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) != nil,
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete
        else { item.failure = "图片解码失败"; return }
        item.image = SelectedImage(data: bytes, mimeType: mime)
    }

    func addText(_ text: String, local: Bool) -> String {
        let token = local ? "local://paste/\(UUID().uuidString)" : "〔粘贴 #\(next)〕"
        items.append(DraftAttachment(id: next, name: "文本", text: text, token: token))
        next += 1
        return token
    }

    func removeFailed() { items.removeAll { $0.failure != nil } }

    func composed(_ text: String) -> String {
        var result = text
        for item in items {
            if let source = item.text { result = result.replacingOccurrences(of: item.token, with: source) }
        }
        if result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !images.isEmpty { return "请查看图片" }
        return result
    }
}

struct AttachmentStrip: View {
    @ObservedObject var shelf: AttachmentShelf
    let motion: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if shelf.failed || shelf.blocked {
                HStack {
                    Label(shelf.blocked ? "请选择支持图片的模型" : "失败项不会发送", systemImage: "exclamationmark.triangle")
                    if shelf.failed {
                        Button("移除失败项") { shelf.removeFailed() }
                            .padding(.horizontal, 6).buttonStyle(GlassPress(motion: motion))
                    }
                }.font(.caption).foregroundStyle(.secondary).frame(height: 18)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(shelf.items) { item in
                        HStack(spacing: 0) {
                            Button { shelf.open?(item) } label: {
                                HStack(spacing: 5) {
                                    if let data = item.image?.data, let thumbnail = NSImage(data: data) {
                                        Image(nsImage: thumbnail).resizable().scaledToFill()
                                            .frame(width: 22, height: 22).clipShape(RoundedRectangle(cornerRadius: 6))
                                    } else {
                                        Image(systemName: item.failure == nil ? "doc.text" : "exclamationmark.circle")
                                    }
                                    Text("#\(item.id)  \(item.caption)").lineLimit(1).truncationMode(.middle).frame(maxWidth: 154)
                                    if let reason = item.failure { Text(reason).foregroundStyle(.secondary) }
                                }.padding(.leading, 6).padding(.trailing, 3).frame(height: 30)
                            }.disabled(item.failure != nil)
                            Button { shelf.remove?(item) } label: {
                                Image(systemName: "xmark").frame(width: 23, height: 27)
                            }.help("移除第 \(item.id) 项")
                        }
                        .font(.system(size: 12, weight: .medium))
                        .buttonStyle(GlassPress(motion: motion, radius: 10))
                        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 11))
                    }
                }
            }.frame(height: 32)
        }.frame(maxWidth: .infinity, alignment: .leading)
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

    func names(conversation: String, entry: String) -> [String] {
        records.last { $0.conversation == conversation && $0.entry == entry }?.names ?? []
    }

    func record(_ names: [String], conversation: String, entry: String) {
        guard !names.isEmpty, self.names(conversation: conversation, entry: entry).isEmpty else { return }
        records.append(Record(conversation: conversation, entry: entry, names: names))
        while records.count > 64 { records.removeFirst() }
        if let bytes = try? JSONEncoder().encode(records) { defaults?.set(bytes, forKey: Self.key) }
    }
}
