import Foundation

/// Public progress is deliberately separate from model arguments and tool output.
public struct ToolProgress: Decodable, Sendable, Equatable {
    public enum State: String, Decodable, Sendable {
        case arguments, running, progress, completed, failed, blocked
    }
    public let id, conversation, toolCallId, tool, summary: String
    public let seq: Int
    public let state: State
}

public struct ToolSnapshot: Decodable, Sendable {
    public struct Inventory: Decodable, Sendable {
        public let registered, enabled, active, mounted: [String]
    }
    public let items: [ToolProgress]
    public let inventory: Inventory?
    public let paused, retrying: Bool?
    public let pauses: Int?
}

struct LiveTools {
    private(set) var items: [ToolProgress] = []

    @discardableResult
    mutating func merge(_ event: ToolProgress, run: Run?) -> Bool {
        guard let run, run.state.inFlight, event.id == run.id, event.conversation == run.conversation,
              event.seq > 0, !event.toolCallId.isEmpty else { return false }
        if let index = items.firstIndex(where: { $0.toolCallId == event.toolCallId }) {
            guard items[index].seq < event.seq else { return false }
            items[index] = event
        } else {
            if items.count == 64 { items.removeFirst() }
            items.append(event)
        }
        return true
    }

    mutating func reconcile(_ list: ToolSnapshot, run: Run) {
        // A newer push can precede the reply to a snapshot. Preserve the newer
        // contents, but take the call order from the authoritative snapshot.
        let newer = items
        let checkpoint = list.items.map(\.seq).max() ?? 0
        items.removeAll(keepingCapacity: true)
        for event in list.items { merge(event, run: run) }
        for event in newer where event.seq > checkpoint { merge(event, run: run) }
    }
}

extension Connection {
    public func tools(_ conversation: String) async throws -> ToolSnapshot {
        guard supportsTools else { throw ClientError.incompatible }
        return try await call("tools.list", ["conversation": conversation])
    }
}

extension DesktopSession {
    public func revokeToolGrants() async throws {
        guard let selection, let connection, access == .edit, connection.supportsTools
        else { throw ClientError.readOnly }
        struct Receipt: Decodable { let revoked: Bool }
        let receipt: Receipt = try await connection.call("tools.revoke", ["conversation": selection])
        guard receipt.revoked else { throw ClientError.invalidFrame }
    }
}
