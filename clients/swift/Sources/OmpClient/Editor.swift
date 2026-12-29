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

extension Connection {
    public func references(scope: String, query: String) async throws -> [String] {
        guard supportsEditor else { throw ClientError.incompatible }
        struct Items: Decodable { let items: [String] }
        let reply: Items = try await call("editor.complete", ["scope": scope, "query": query])
        return reply.items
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
