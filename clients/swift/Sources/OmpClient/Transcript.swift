import CryptoKit
import Foundation

/// Deltas belong to a run on this connection, independent of the selected conversation.
struct LiveReplies {
    private var replies = [String: (sequence: Int?, text: String)]()

    subscript(_ run: Run?) -> String {
        guard let run, run.state.inFlight else { return "" }
        return replies[run.id]?.text ?? ""
    }

    mutating func observe(_ run: Run, selected: Bool = true) {
        if !run.state.inFlight || run.state == .queued || run.state == .preparing {
            replies[run.id] = nil
        } else if selected && replies[run.id] == nil && replies.count < 4 {
            // One entry per Runner slot. Only a new attempt can restart a broken sequence.
            replies[run.id] = (0, "")
        }
    }

    enum Update { case ignored, appended, interrupted }

    mutating func append(_ text: String, to id: String, number: Int) -> Update {
        guard let sequence = replies[id]?.sequence else { return .ignored }
        guard number == sequence + 1, (replies[id]?.text.utf8.count ?? 0) + text.utf8.count <= 1024 * 1024 else {
            replies[id] = (nil, "")
            return .interrupted
        }
        replies[id]?.sequence = number
        replies[id]?.text += text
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
        try await page { try await $0.history($1, leaf: leaf, cursor: cursor, limit: limit) }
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
