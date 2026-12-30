import Foundation

public struct PredictionUsage: Decodable, Equatable, Sendable {
    public let input, output, cacheRead, cacheWrite, total: Int
    public let cost: Double?

    public func adding(_ other: PredictionUsage) -> PredictionUsage {
        PredictionUsage(input: input + other.input, output: output + other.output,
                        cacheRead: cacheRead + other.cacheRead, cacheWrite: cacheWrite + other.cacheWrite,
                        total: total + other.total, cost: cost.flatMap { subtotal in other.cost.map { subtotal + $0 } })
    }
}

public struct MentionPage: Decodable, Sendable {
    public struct Facts: Decodable, Sendable {
        public let context, price: String
    }
    public struct Protection: Decodable, Sendable {
        public let input, id: String
    }
    public struct Item: Decodable, Sendable {
        public let kind, title, detail, value, replacement: String
        public let directory: Bool
        public let facts: Facts?
    }
    public let scope: String
    public let typed: String?
    public let items: [Item]
    public let protection: Protection?
    public let generation: String?
}

extension Connection {
    public func mentions(token: String, scope: String?, aliases: [String], sessions: [String: String],
                         protectAlias: String? = nil, conversation: String? = nil) async throws -> MentionPage {
        guard supportsEditor else { throw ClientError.incompatible }
        struct Query: Encodable {
            let token: String
            let scope: String?
            let aliases: [String]
            let protectAlias, conversation: String?
            let sessions: [[String: String]]
        }
        return try await call("editor.mentions", Query(token: token, scope: scope, aliases: aliases, protectAlias: protectAlias,
            conversation: conversation, sessions: sessions.map { ["conversation": $0.key, "title": $0.value] }))
    }

    public func predict(before: String, prefix: String, after turn: String? = nil,
                        conversation: String? = nil,
                        onUsage: (@MainActor (PredictionUsage) -> Void)? = nil) async throws -> (String, String)? {
        guard supportsEditor else { return nil }
        struct Hint: Decodable { let suffix, ticket: String?; let usage: PredictionUsage? }
        struct Sentence: Encodable { let conversation, turn: String; let allowCharge = true }
        let hint: Hint
        if let turn, let conversation {
            hint = try await call("editor.sentence", Sentence(conversation: conversation, turn: turn))
            if let usage = hint.usage { onUsage?(usage) }
        } else {
            guard turn == nil, !prefix.isEmpty else { return nil }
            hint = try await call("editor.predict", ["before": before, "prefix": prefix])
        }
        guard let text = hint.suffix, !text.isEmpty, let ticket = hint.ticket else { return nil }
        return (text, ticket)
    }

    public func feedback(_ ticket: String, accepted: Bool) async throws {
        guard supportsEditor else { return }
        struct Feedback: Encodable { let ticket: String; let accepted: Bool }
        struct Result: Decodable { let saved: Bool }
        let result: Result = try await call("editor.feedback", Feedback(ticket: ticket, accepted: accepted))
        guard result.saved else { throw ClientError.staleSelection }
    }
}

public struct ProtectedEntry: Decodable, Sendable {
    public let title, grant: String
}

public struct ProtectedEntries: Decodable, Sendable {
    public let enabled: Bool
    public let items: [ProtectedEntry]
}

extension Connection {
    public func protect(_ value: String, title: String, conversation: String) async throws -> ProtectedEntry {
        guard supportsEditor, value.utf16.count <= 16384, title.utf16.count <= 48 else { throw ClientError.invalidFrame }
        return try await call("editor.protect", ["conversation": conversation, "title": title, "value": value])
    }

    public func protectedEntries(_ conversation: String?) async throws -> ProtectedEntries {
        guard supportsEditor else { throw ClientError.incompatible }
        return try await call("editor.protected", conversation.map { ["conversation": $0] } ?? [:])
    }
}
