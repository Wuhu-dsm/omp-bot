import Foundation

public enum SecretAction: String, Codable, Sendable { case add, remove, delegate }

public struct SecretAlias: Decodable, Sendable {
    public let title: String
    public let stored, available, manage, delegate: Bool
}

public struct SecretList: Decodable, Sendable {
    public let revision: String
    public let items: [SecretAlias]
}

public struct SecretTicket: Decodable, Sendable {
    public let title, token, revision, conversation: String
    public let action: SecretAction
    public let expires: Int
}

public struct SecretChange: Decodable, Sendable {
    public let applied: Bool
    public let revision: String
    public let reference: ProtectedEntry?
}

private struct AliasReply<T: Decodable>: Decodable {
    let result: T
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: WireKey.self)
        if T.self == SecretList.self {
            try only(decoder, ["revision", "items"])
            var entries = try fields.nestedUnkeyedContainer(forKey: WireKey(stringValue: "items")!)
            while !entries.isAtEnd {
                try only(entries.superDecoder(), ["title", "stored", "available", "manage", "delegate"])
            }
        } else if T.self == SecretTicket.self {
            try only(decoder, ["revision", "title", "token", "conversation", "expires", "action"])
        } else {
            try only(decoder, ["applied", "revision", "reference"])
            let key = WireKey(stringValue: "reference")!
            if fields.contains(key) { try only(fields.superDecoder(forKey: key), ["title", "grant"]) }
        }
        result = try T(from: decoder)
    }
}

extension Connection {
    public func namedSecrets(_ conversation: String) async throws -> SecretList {
        guard supportsNamedSecrets else { throw ClientError.incompatible }
        let reply: AliasReply<SecretList> = try await call("secrets.list", ["conversation": conversation])
        let list = reply.result
        guard list.revision.utf8.count == 64, list.items.count <= 32,
              Set(list.items.map(\.title)).count == list.items.count,
              list.items.allSatisfy({ $0.title.range(of: "^[a-z][a-z0-9_-]{0,47}$", options: .regularExpression) != nil })
        else { throw ClientError.invalidFrame }
        return list
    }

    public func stageNamedSecret(_ item: SecretAlias, conversation: String, revision: String,
                                 action: SecretAction) async throws -> SecretTicket {
        guard supportsNamedSecrets else { throw ClientError.incompatible }
        switch action {
        case .delegate: guard item.stored && item.delegate && supportsEditor else { throw ClientError.readOnly }
        case .add: guard !item.stored && item.available && item.manage else { throw ClientError.readOnly }
        case .remove: guard item.stored && item.manage else { throw ClientError.readOnly }
        }
        struct Stage: Encodable { let conversation, revision, title: String; let action: SecretAction }
        let request = Stage(conversation: conversation, revision: revision, title: item.title, action: action)
        let frame: AliasReply<SecretTicket> = try await call("secrets.stage", request)
        let ticket = frame.result
        guard ticket.revision == revision, ticket.title == item.title, ticket.conversation == conversation,
              ticket.action == action, UUID(uuidString: ticket.token) != nil else { throw ClientError.invalidFrame }
        return ticket
    }

    public func finishNamedSecret(_ ticket: SecretTicket, confirm: Bool) async throws -> SecretChange {
        guard supportsNamedSecrets else { throw ClientError.incompatible }
        struct Decision: Encodable { let token: String; let confirm: Bool }
        let frame: AliasReply<SecretChange> = try await call("secrets.finish", Decision(token: ticket.token, confirm: confirm))
        let result = frame.result
        guard result.applied == confirm, result.revision.utf8.count == 64,
              (ticket.revision != result.revision) == (confirm && ticket.action != .delegate),
              (result.reference != nil) == (confirm && ticket.action == .delegate)
        else { throw ClientError.invalidFrame }
        if let reference = result.reference {
            guard reference.title == ticket.title && UUID(uuidString: reference.grant) != nil else { throw ClientError.invalidFrame }
        }
        return result
    }
}
