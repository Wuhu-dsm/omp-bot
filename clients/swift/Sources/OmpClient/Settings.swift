import Foundation

private func validRevision(_ value: String) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}

private func validSettingID(_ value: String) -> Bool {
    !value.isEmpty && value.utf8.count <= 160 && value.utf8.allSatisfy {
        (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || [45, 46, 95].contains($0)
    }
}

private func validSettingCode(_ value: String) -> Bool {
    let parts = value.split(separator: "/", omittingEmptySubsequences: false)
    return parts.count <= 2 && parts.allSatisfy { part in
        !part.isEmpty && part.utf8.count <= 80 && part.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) ||
                [43, 45, 46, 58, 95].contains($0)
        }
    }
}

private func validToolName(_ value: String) -> Bool {
    guard let head = value.utf8.first, (97...122).contains(head), value.utf8.count <= 64 else { return false }
    return value.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 95 }
}

public enum PreferenceValue: Codable, Equatable, Sendable {
    case flag(Bool)
    case number(Double)
    case option(String)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let flag = try? c.decode(Bool.self) { self = .flag(flag) }
        else if let number = try? c.decode(Double.self), number.isFinite { self = .number(number) }
        else if let choice = try? c.decode(String.self), validSettingCode(choice) {
            self = .option(choice)
        } else { throw ClientError.invalidFrame }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .flag(let value): try c.encode(value)
        case .number(let value): try c.encode(value)
        case .option(let value): try c.encode(value)
        }
    }
}

public struct SettingRow: Decodable, Sendable, Identifiable, Equatable {
    public enum Source: String, Decodable, Sendable { case env, runtime, overlay, project, global, `default` }
    public enum Kind: String, Decodable, Sendable { case boolean, number, `enum`, array, record, string }
    public enum Access: String, Decodable, Sendable { case setting, file, policy, dedicated, readonly }
    public enum Consumer: String, Decodable, Sendable { case aside, session, policy, terminal, disabled }
    public enum Reload: String, Decodable, Sendable { case next, none }
    public let id, tab: String
    public let label, group, reason: String?
    public let kind: Kind
    public let access: Access
    public let source: Source
    public let consumer: Consumer
    public let reload: Reload
    public let visible, stored: Bool
    public let choices: [String]?
    public let initial, configured, effective: PreferenceValue?

    fileprivate var valid: Bool {
        guard validSettingID(id), choices?.count ?? 0 <= 128, choices?.allSatisfy(validSettingCode) != false,
              reason.map({ ["host-limit", "terminal-only", "not-authorized"].contains($0) }) != false,
              [label, group].compactMap({ $0 }).allSatisfy({
                  !$0.isEmpty && $0.count <= 96 && $0.rangeOfCharacter(from: .controlCharacters) == nil
              }) else { return false }
        return [initial, configured, effective].compactMap { $0 }.allSatisfy {
            switch ($0, kind) {
            case (.flag, .boolean), (.number, .number), (.option, .enum): true
            default: false
            }
        }
    }
}

public struct ToolRestriction: Decodable, Sendable, Equatable {
    public enum Rule: String, Decodable, Sendable { case prompt, deny, inherit }
    public let tool: String
    public let restriction: Rule?
    public let effective: Rule
}

public struct SettingsPage: Decodable, Sendable {
    public let revision: String
    public let writable: Bool
    public let tabs: [String]
    public let items: [SettingRow]
    public let restrictions: [ToolRestriction]
    public let total: Int
    public let preview: String?
    public let next: Int?
}

public struct SettingEdit: Codable, Sendable, Equatable {
    public let key: String
    public let tool: String?
    public let reset: Bool?
    public let value: PreferenceValue?

    public init(_ key: String, value: PreferenceValue?, tool: String? = nil) {
        self.key = key
        self.tool = tool
        self.value = value
        reset = value == nil ? true : nil
    }

    fileprivate var valid: Bool {
        guard validSettingID(key), (value == nil ? reset == true : reset == nil) else { return false }
        if let tool {
            return key == "tools.approval" && validToolName(tool) &&
                (value == nil || value == .option("prompt") || value == .option("deny"))
        }
        switch value {
        case .option(let raw): return validSettingCode(raw)
        case .number(let number): return number.isFinite
        default: return true
        }
    }
}

public struct SettingTicket: Decodable, Sendable {
    public let revision, token: String
    public let edits: [SettingEdit]
    public let expires: Int
}

public struct SettingsChange: Decodable, Sendable {
    public let revision: String
    public let applied: Bool
}

// Codable normally ignores unexpected keys. These replies must reject opaque
// provider state or a credential that was accidentally added to a public row.
struct CheckedSetting<Value: Decodable>: Decodable {
    let value: Value
    init(from decoder: Decoder) throws {
        if Value.self == SettingsPage.self {
            try only(decoder, ["revision", "writable", "tabs", "items", "restrictions", "next", "preview", "total"])
            let fields = try decoder.container(keyedBy: WireKey.self)
            var items = try fields.nestedUnkeyedContainer(forKey: WireKey(stringValue: "items")!)
            while !items.isAtEnd {
                try only(items.superDecoder(), ["id", "tab", "label", "group", "kind", "access", "source",
                    "consumer", "reason", "reload", "visible", "stored", "choices", "initial", "configured", "effective"])
            }
            var rules = try fields.nestedUnkeyedContainer(forKey: WireKey(stringValue: "restrictions")!)
            while !rules.isAtEnd { try only(rules.superDecoder(), ["tool", "restriction", "effective"]) }
        } else if Value.self == SettingTicket.self {
            try only(decoder, ["revision", "token", "edits", "expires"])
            let fields = try decoder.container(keyedBy: WireKey.self)
            var edits = try fields.nestedUnkeyedContainer(forKey: WireKey(stringValue: "edits")!)
            while !edits.isAtEnd { try only(edits.superDecoder(), ["key", "tool", "reset", "value"]) }
        } else {
            try only(decoder, ["revision", "applied"])
        }
        value = try Value(from: decoder)
    }
}

extension Connection {
    public func settings(tab: String? = nil, query: String? = nil, after: SettingsPage? = nil,
                         revision: String? = nil, preview: SettingTicket? = nil) async throws -> SettingsPage {
        guard supportsPreferences else { throw ClientError.incompatible }
        struct Query: Encodable { let tab, query, revision, preview: String?; let offset: Int? }
        let expected = preview?.revision ?? after?.revision ?? revision
        guard after == nil || after?.next != nil && after?.preview == preview?.token && after?.revision == expected,
              revision == nil || revision == expected,
              expected.map(validRevision) != false else { throw ClientError.invalidFrame }
        let params = Query(tab: tab, query: query, revision: expected, preview: preview?.token, offset: after?.next)
        let frame: CheckedSetting<SettingsPage> = try await call("settings.view", params)
        let result = frame.value, offset = after?.next ?? 0
        guard validRevision(result.revision), expected == nil || expected == result.revision,
              result.preview == preview?.token, preview == nil || result.writable,
              (0...2048).contains(result.total), offset <= result.total,
              result.items.count == min(64, result.total - offset),
              result.next == (result.total > offset + 64 ? offset + 64 : nil),
              (1...32).contains(result.tabs.count), result.tabs.count == Set(result.tabs).count,
              result.tabs.allSatisfy({ validSettingID($0) && $0.utf8.count <= 32 && $0 != "internal" }),
              after == nil || after?.total == result.total && after?.tabs == result.tabs &&
                 after?.restrictions == result.restrictions && after?.writable == result.writable,
              result.restrictions.count <= 32, result.restrictions.allSatisfy({
                  validToolName($0.tool) && $0.restriction != .inherit
              }), Set(result.restrictions.map(\.tool)).count == result.restrictions.count,
              Set(result.items.map(\.id)).count == result.items.count,
              result.items.allSatisfy({ $0.valid && (tab == nil || $0.tab == tab) &&
                  ($0.tab == "internal" || result.tabs.contains($0.tab)) })
        else { throw ClientError.invalidFrame }
        return result
    }

    public func stageSettings(_ edits: [SettingEdit], revision: String) async throws -> SettingTicket {
        guard supportsPreferences else { throw ClientError.incompatible }
        guard validRevision(revision), (1...64).contains(edits.count), edits.allSatisfy(\.valid),
              Set(edits.map { $0.key + ":" + ($0.tool ?? "") }).count == edits.count
        else { throw ClientError.invalidFrame }
        struct Batch: Encodable { let revision: String; let edits: [SettingEdit] }
        let frame: CheckedSetting<SettingTicket> = try await call("settings.stage", Batch(revision: revision, edits: edits))
        let ticket = frame.value
        guard UUID(uuidString: ticket.token) != nil, ticket.revision == revision,
              ticket.edits == edits, ticket.expires > 0 else { throw ClientError.invalidFrame }
        return ticket
    }

    public func finishSetting(_ ticket: SettingTicket, confirm: Bool) async throws -> SettingsChange {
        guard supportsPreferences else { throw ClientError.incompatible }
        struct Decision: Encodable { let token: String; let confirm: Bool }
        let frame: CheckedSetting<SettingsChange> = try await call("settings.finish", Decision(token: ticket.token, confirm: confirm))
        let result = frame.value
        guard result.applied == confirm, validRevision(result.revision),
              (ticket.revision != result.revision) == confirm else { throw ClientError.invalidFrame }
        return result
    }
}
