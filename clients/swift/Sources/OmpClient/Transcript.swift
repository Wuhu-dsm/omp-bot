import CryptoKit
import Foundation

/// Deltas belong to a run on this connection, independent of the selected conversation.
struct LiveReplies {
    private struct Reply {
        var sequence: Int? = 0
        var text = "", summary = ""
        var bytes = 0
        var boundary: Boundary?
        var pendingSummaryBreak = false
    }
    private enum Boundary { case start, after(String) }
    private var replies = [String: Reply]()

    subscript(_ run: Run?) -> String {
        guard let run, run.state.inFlight else { return "" }
        return replies[run.id]?.text ?? ""
    }

    func summary(_ run: Run?) -> String? {
        guard let run, run.state.inFlight, let value = replies[run.id]?.summary, !value.isEmpty else { return nil }
        return value
    }

    func position(_ run: Run?) -> Int {
        guard let run else { return 0 }
        return replies[run.id]?.sequence ?? 0
    }

    mutating func observe(_ run: Run, selected: Bool = true, before: Snapshot? = nil) {
        if !run.state.inFlight || run.state == .queued || run.state == .preparing {
            replies[run.id] = nil
        } else if selected && replies[run.id] == nil && replies.count < 4 {
            // One entry per Runner slot. Only a new attempt can restart a broken sequence.
            let boundary = before.map { page in page.items.last.map { Boundary.after($0.id) } ?? .start }
            replies[run.id] = Reply(boundary: boundary)
        }
    }

    // One run can stream multiple answers. Consume only complete turns after the known
    // pre-dispatch boundary. Advancing by message ID makes repeated snapshots idempotent.
    mutating func reconcile(_ page: Snapshot, for run: Run?, history: [Entry] = []) {
        guard let run, var reply = replies[run.id], let boundary = reply.boundary else { return }
        var rows = page.items[...]
        switch boundary {
        case .start: guard page.hasEarlier != true else { return }
        case .after(let id):
            guard let index = rows.firstIndex(where: { $0.id == id }) else { return }
            rows = rows.suffix(from: index + 1)
        }
        let completed = Set(history.compactMap { $0.tool?.call })
        while let first = rows.first {
            let answers = rows.dropFirst(first.role == "user" ? 1 : 0)
            guard let answer = answers.first, answer.role == "assistant" else { break }
            // A tool call marks even a short snapshot preview as truncated. Only the
            // matching full entry and a result for that call prove this prefix settled.
            let mixed = history.first { row in
                row.id == answer.id && row.role == "assistant" && row.truncated != true &&
                row.parts?.contains { $0.type == "toolCall" && completed.contains($0.id ?? "") } == true
            }
            let joined = first.role == "user" && answers.dropFirst().first?.role == "user" &&
                answer.truncated != true && !answer.text.isEmpty
            guard mixed != nil || joined else { break }
            let text = mixed?.text ?? answer.text
            let summary = mixed?.thinking ?? answer.thinking ?? ""
            guard reply.text.utf8.starts(with: text.utf8), reply.summary.utf8.starts(with: summary.utf8) else { break }
            reply.text = String(decoding: reply.text.utf8.dropFirst(text.utf8.count), as: UTF8.self)
            if !summary.isEmpty {
                reply.summary = String(decoding: reply.summary.utf8.dropFirst(summary.utf8.count), as: UTF8.self)
                reply.pendingSummaryBreak = reply.summary.isEmpty
                if reply.summary.first == "\n" { reply.summary.removeFirst() }
            }
            reply.bytes = reply.text.utf8.count + reply.summary.utf8.count
            reply.boundary = .after(answer.id)
            rows = answers.dropFirst()
        }
        replies[run.id] = reply
    }

    enum Update { case ignored, appended, interrupted }

    mutating func append(_ text: String, to id: String, number: Int, revision: ReplyRevision? = nil) -> Update {
        guard let sequence = replies[id]?.sequence else { return .ignored }
        if case .replace(let count) = revision, count != 0 {
            let bytes = (replies[id]?.text ?? "").utf8
            guard count > 0, count <= bytes.count,
                  let first = bytes.suffix(count).first, first & 0xc0 != 0x80 else {
                replies[id] = Reply(sequence: nil)
                return .interrupted
            }
            replies[id]?.text = String(decoding: bytes.dropLast(count), as: UTF8.self)
            replies[id]?.bytes -= count
        }
        guard number == sequence + 1, (replies[id]?.bytes ?? 0) + text.utf8.count <= 1024 * 1024 else {
            replies[id] = Reply(sequence: nil)
            return .interrupted
        }
        replies[id]?.sequence = number
        replies[id]?.bytes += text.utf8.count
        if case .summary = revision {
            // The adapter joins public summaries with one LF, including across tool calls.
            if replies[id]?.pendingSummaryBreak == true, text.first == "\n" {
                replies[id]?.summary += text.dropFirst()
                replies[id]?.bytes -= 1
            } else { replies[id]?.summary += text }
            replies[id]?.pendingSummaryBreak = false
        } else { replies[id]?.text += text }
        return .appended
    }
}

public struct HistoryPage: Decodable, Sendable {
    public let items: [Entry]
    public let next: String?
    public let version: String
}

public struct Entry: Decodable, Sendable {
    public let conversation: String
    public let version: String
    public let id: String
    public let role: String
    public let category: BlockCategory?
    public let thinking: String?
    public let text: String
    public let canSelect: Bool
    public let active: Bool?
    public let truncated: Bool?
    public let sha256: String?
    public let parts: [Part]?
    public let chips: [PromptChip]?

    public let tool: Tool?
    public let execution: Execution?
    public struct Tool: Decodable, Sendable {
        public let name, call: String?
        public let isError: Bool
        public let unavailable: Bool?
    }

    public struct Execution: Decodable, Sendable {
        public let exitCode: Int?
        public let cancelled: Bool?
    }

    public struct Part: Decodable, Sendable {
        public let type: String
        public let category: BlockCategory?
        public let text: String?
        public let id: String?
        public let name: String?
        public let index: Int?
        public let media: String?
        public let mimeType: String?
    }
}

public struct Resource: Sendable {
    public let data: Data
    public let sha256: String
    public let mimeType: String
}

extension Connection {
    private struct PageQuery: Encodable {
        let conversation: String?
        var leaf: String?
        var cursor: String?
        var query: String?
        var limit: Int?
    }

    public func history(_ conversation: String, leaf: String? = nil, cursor: String? = nil,
                        limit: Int? = nil) async throws -> HistoryPage {
        try await call("sessions.history", PageQuery(conversation: conversation, leaf: leaf, cursor: cursor, limit: limit))
    }

    public func search(_ query: String, in conversation: String? = nil, leaf: String? = nil,
                       cursor: String? = nil, limit: Int? = nil) async throws -> HistoryPage {
        try await call("sessions.search", PageQuery(conversation: conversation, leaf: leaf,
                                                    cursor: cursor, query: query, limit: limit))
    }

    public func branches(_ conversation: String, cursor: String? = nil, limit: Int? = nil) async throws -> HistoryPage {
        try await call("sessions.branches", PageQuery(conversation: conversation, cursor: cursor, limit: limit))
    }

    public func resource(_ entry: Entry, attachment: Int? = nil, leaf: String? = nil) async throws -> Resource {
        struct Part: Encodable {
            let conversation: String
            let version: String
            let id: String
            let index: Int?
            let leaf: String?
            var offset = 0
        }
        struct Chunk: Decodable {
            let offset: Int
            let total: Int
            let next: Int?
            let sha256: String
            let mimeType: String
            let data: Data
        }
        let method = attachment == nil ? "sessions.detail" : "attachments.read"
        var part = Part(conversation: entry.conversation, version: entry.version,
                        id: entry.id, index: attachment, leaf: leaf)
        var body = Data()
        var signature: (Int, String, String)?
        while true {
            try Task.checkCancellation()
            let chunk: Chunk = try await call(method, part)
            let actual = (chunk.total, chunk.sha256, chunk.mimeType)
            guard chunk.offset == body.count, (1...32 * 1024 * 1024).contains(chunk.total),
                  (1...128 * 1024).contains(chunk.data.count), (signature ?? actual) == actual,
                  attachment != nil || entry.sha256 == nil || entry.sha256 == chunk.sha256
            else { throw ClientError.invalidFrame }
            signature = actual
            body.append(chunk.data)
            if let next = chunk.next {
                guard next == body.count, next < chunk.total else { throw ClientError.invalidFrame }
                part.offset = next
            } else {
                guard body.count == chunk.total else { throw ClientError.invalidFrame }
                let hash = SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined()
                guard hash == chunk.sha256 else { throw ClientError.invalidFrame }
                return Resource(data: body, sha256: hash, mimeType: chunk.mimeType)
            }
        }
    }
}

extension DesktopSession {
    private func page(_ load: @MainActor (Connection, String) async throws -> HistoryPage) async throws -> HistoryPage {
        try await readSelection { client, name, version in
            let page = try await load(client, name)
            guard (version == nil && page.items.isEmpty || page.version == version),
                  page.items.allSatisfy({ $0.conversation == name && $0.version == version })
            else { throw ClientError.service("stale_version") }
            return page
        }
    }

    public func history(leaf: String? = nil, cursor: String? = nil, limit: Int? = nil) async throws -> HistoryPage {
        let result = try await page { try await $0.history($1, leaf: leaf, cursor: cursor, limit: limit) }
        if leaf == nil, cursor == nil { reconcileToolReplies(result) }
        return result
    }

    public func search(_ query: String, leaf: String? = nil, cursor: String? = nil,
                       limit: Int? = nil) async throws -> HistoryPage {
        try await page { try await $0.search(query, in: $1, leaf: leaf, cursor: cursor, limit: limit) }
    }

    public func branches(cursor: String? = nil, limit: Int? = nil) async throws -> HistoryPage {
        try await page { try await $0.branches($1, cursor: cursor, limit: limit) }
    }

    public func resource(_ entry: Entry, attachment: Int? = nil, leaf: String? = nil) async throws -> Resource {
        try await readSelection { client, name, version in
            guard entry.conversation == name, entry.version == version else { throw ClientError.staleSelection }
            return try await client.resource(entry, attachment: attachment, leaf: leaf)
        }
    }
}
